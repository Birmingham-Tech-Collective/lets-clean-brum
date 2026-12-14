"""Use cases for littered-area reports and their photos, and the link between a report and the
clean-up organised for it."""

import re
from dataclasses import dataclass
from datetime import UTC, datetime

from app.application.contributions import Credits
from app.application.permissions import (
    can_delete_report,
    can_edit_report,
    can_moderate_report,
    can_unresolve_report,
    can_view_report,
    is_reporter,
)
from app.application.ports import (
    Clock,
    DailyQuota,
    EventRepository,
    IdGenerator,
    ImageProcessor,
    PhotoStorage,
    ReportRepository,
)
from app.application.validation import check_optional_text, check_place_id, check_text
from app.domain import (
    REPORT_ID_SHAPE,
    Event,
    EventStatus,
    FieldError,
    InvalidEvent,
    NotAllowed,
    Photo,
    PhotoInUse,
    PhotoNotFound,
    PhotoTooLarge,
    Principal,
    Report,
    ReportConflict,
    ReportNotFound,
    ReportStatus,
    TooManyRequests,
    photo_key,
)

MAX_PHOTOS_PER_REPORT = 4
MAX_PHOTO_BYTES = 4 * 1024 * 1024
"""The most we accept for one upload. Lambda's request limit is 6 MB and a binary upload reaches it
base64-encoded (a third bigger), so 4 MB of picture is about 5.4 MB on the wire. The web app
shrinks pictures before uploading, so real uploads are a few hundred KB."""
MAX_PHOTO_REQUEST_BYTES = MAX_PHOTO_BYTES + 64 * 1024
"""What the whole upload request may be: the picture plus multipart framing."""
PHOTO_UPLOADS_PER_DAY = 20
"""Per account, per UTC day."""
REPORTS_PER_DAY = 10
"""Per account, per UTC day. Deleting a report doesn't give one back."""
REPORT_TITLE_MAX = 100

PHOTO_ID_SHAPE = re.compile(r"[A-Za-z0-9_-]{1,64}")
PUBLIC_PHOTO_KEY = re.compile(r"photos/[A-Za-z0-9_-]{1,64}/[A-Za-z0-9_-]{1,64}\.jpg")


def _stamp(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="seconds")


@dataclass(frozen=True, slots=True)
class ReportView:
    """A report with the clean-up organised for it (if any), ready to show."""

    report: Report
    event: Event | None


class ReportLinks:
    """Keeps a report and the clean-up organised for it in step:

    - organising a clean-up from an open report makes the report `planned`;
    - the clean-up being completed makes it `cleaned`;
    - the clean-up being cancelled or deleted makes it `open` again (and unlinks it), and
      reopening a cancelled clean-up plans the report again if it is still free;
    - a moderator forcing a report `open` unlinks its clean-up (the clean-up forgets the report).

    Every step is conditional on the report still pointing at this clean-up, so repeating one
    (or running it after a moderator has changed the report) does no harm."""

    def __init__(self, reports: ReportRepository, events: EventRepository) -> None:
        self._reports = reports
        self._events = events

    def forget_event(self, report: Report) -> None:
        """A moderator is reopening `report` by hand: its clean-up (if any) stops pointing at it.
        Done first, so if anything fails the moderator can just repeat the change."""
        if report.event_id:
            self._events.clear_report(report.event_id)

    def claim(self, report_id: str, event_id: str) -> bool:
        return self._reports.claim_for_event(report_id, event_id)

    def release(self, report_id: str, event_id: str) -> None:
        self._reports.update_link(report_id, event_id, ReportStatus.OPEN)

    def event_status_is(self, event: Event, status: EventStatus) -> None:
        """Bring the event's report in line with the status the event has (or is getting)."""
        if event.report_id is None:
            return
        if status is EventStatus.CANCELLED:
            self.release(event.report_id, event.event_id)
        elif status is EventStatus.COMPLETED:
            self._reports.update_link(event.report_id, event.event_id, ReportStatus.CLEANED)
        elif (
            self._reports.update_link(event.report_id, event.event_id, ReportStatus.PLANNED) is None
        ):
            self._reports.claim_for_event(event.report_id, event.event_id)  # reopened


class UploadPhoto:
    """Check, clean and stage one picture. It isn't public until a report is created with it."""

    def __init__(
        self,
        storage: PhotoStorage,
        processor: ImageProcessor,
        quota: DailyQuota,
        clock: Clock,
        ids: IdGenerator,
    ) -> None:
        self._storage = storage
        self._processor = processor
        self._quota = quota
        self._clock = clock
        self._ids = ids

    def execute(self, data: bytes, principal: Principal) -> str:
        """Returns the new photo's id."""
        if len(data) > MAX_PHOTO_BYTES:
            raise PhotoTooLarge(f"Pictures can be at most {MAX_PHOTO_BYTES // (1024 * 1024)} MB")
        if not data:
            raise InvalidEvent([FieldError("file", "This field is required")])
        day = self._clock.now().astimezone(UTC).date().isoformat()
        # Counted before the (comparatively expensive) processing, so bad files count too.
        if not self._quota.try_consume(principal.user_id, f"photos#{day}", PHOTO_UPLOADS_PER_DAY):
            raise TooManyRequests(
                f"You can upload {PHOTO_UPLOADS_PER_DAY} pictures a day. Try again tomorrow."
            )
        clean = self._processor.process(data)
        photo_id = self._ids.new_id()
        self._storage.stage(photo_id, clean, principal.user_id)
        return photo_id


@dataclass(frozen=True, slots=True)
class NewReport:
    title: str
    description: str
    location: str
    photo_ids: tuple[str, ...] = ()
    place_id: str | None = None
    """The place picked from the location search, if the location came from there."""


class CreateReport:
    def __init__(
        self,
        reports: ReportRepository,
        storage: PhotoStorage,
        quota: DailyQuota,
        clock: Clock,
        ids: IdGenerator,
    ) -> None:
        self._reports = reports
        self._storage = storage
        self._quota = quota
        self._clock = clock
        self._ids = ids

    def execute(self, new: NewReport, principal: Principal) -> Report:
        errors: list[FieldError] = []
        title = check_text("title", new.title, errors, REPORT_TITLE_MAX)
        description = check_text("description", new.description, errors)
        location = check_text("location", new.location, errors)
        place_id = check_place_id(new.place_id, errors)
        photo_ids = list(dict.fromkeys(new.photo_ids))  # a repeated id is one picture
        if len(photo_ids) > MAX_PHOTOS_PER_REPORT:
            errors.append(
                FieldError("photo_ids", f"At most {MAX_PHOTOS_PER_REPORT} pictures per report")
            )
        elif any(
            not PHOTO_ID_SHAPE.fullmatch(p) or self._storage.staged_owner(p) != principal.user_id
            for p in photo_ids
        ):
            # Someone else's picture reads exactly like one that doesn't exist.
            errors.append(FieldError("photo_ids", "A picture wasn't found: upload it again"))
        if errors:
            raise InvalidEvent(errors)

        now = self._clock.now()
        day = now.astimezone(UTC).date().isoformat()
        # An atomic counter, like the photo one: deleting a report doesn't free a slot.
        if not self._quota.try_consume(principal.user_id, f"reports#{day}", REPORTS_PER_DAY):
            raise TooManyRequests(
                f"You can post {REPORTS_PER_DAY} reports a day. Try again tomorrow."
            )

        report_id = self._ids.new_id()
        photos: list[Photo] = []
        try:
            for photo_id in photo_ids:
                key = photo_key(report_id, photo_id)
                if not self._storage.publish(photo_id, key):
                    # Used by another request a moment ago (or cleared away).
                    raise PhotoInUse(photo_id)
                photos.append(Photo(photo_id, key))
            report = Report(
                report_id=report_id,
                title=title,
                description=description,
                location=location,
                status=ReportStatus.OPEN,
                created_at=_stamp(now),
                photos=tuple(photos),
                reporter_id=principal.user_id,
                reporter_name=principal.name,
                place_id=place_id,
            )
            self._reports.add(report)
        except Exception:
            for photo in photos:  # don't leave public pictures that belong to no report
                self._storage.delete(photo.key)
            raise
        return report


class _ReportReader:
    def __init__(self, reports: ReportRepository, events: EventRepository) -> None:
        self._reports = reports
        self._events = events

    def view(self, report: Report) -> ReportView:
        event = self._events.get(report.event_id) if report.event_id else None
        return ReportView(report, event)

    def visible(self, report_id: str, principal: Principal | None) -> Report:
        """The report, or ReportNotFound: a hidden one looks exactly like one that isn't there."""
        if not REPORT_ID_SHAPE.fullmatch(report_id):
            raise ReportNotFound(report_id)
        report = self._reports.get(report_id)
        if report is None or not can_view_report(report, principal):
            raise ReportNotFound(report_id)
        return report


class GetReport(_ReportReader):
    def execute(self, report_id: str, principal: Principal | None) -> ReportView:
        return self.view(self.visible(report_id, principal))


class ListReports(_ReportReader):
    def execute(
        self, principal: Principal | None, include_hidden: bool = False
    ) -> list[ReportView]:
        """Newest first. Hidden reports are left out unless a moderator asks for them."""
        if include_hidden and not can_moderate_report(principal):
            raise NotAllowed("Only moderators can see hidden reports")
        reports = [r for r in self._reports.list_all() if include_hidden or not r.hidden]
        reports.sort(key=lambda r: (r.created_at, r.report_id), reverse=True)
        return [self.view(r) for r in reports]


class ListMyReports(_ReportReader):
    def execute(self, principal: Principal) -> list[ReportView]:
        return [self.view(r) for r in self._reports.list_for_reporter(principal.user_id)]


@dataclass(frozen=True, slots=True)
class ReportChanges:
    """What to change. None means leave it as it is."""

    title: str | None = None
    description: str | None = None
    location: str | None = None
    place_id: str | None = None
    """The place picked for the new location; "" forgets it. Changing the location without one
    also forgets the old one, since it would no longer match."""
    hidden: bool | None = None
    status: ReportStatus | None = None


class UpdateReport(_ReportReader):
    """The reporter (while it needs a clean-up) or a moderator can fix the details; only a
    moderator can hide a report or set its status.

    A moderator may set the status to `open` or `cleaned` but not `planned`: a report is planned
    because a clean-up was organised for it (which also records which one), so "planned" with no
    clean-up would be a report nobody could take again (422). Forcing `open` unlinks the
    clean-up. Only what was sent is written, and only if the report is still as it was read:
    if someone changed it in between (an organiser claiming it as it is hidden, say) the change
    is retried against the new state, and after a few attempts the answer is 409."""

    ATTEMPTS = 3
    SETTABLE_STATUSES = (ReportStatus.OPEN, ReportStatus.CLEANED)

    def __init__(
        self,
        reports: ReportRepository,
        events: EventRepository,
        links: ReportLinks,
        credits: Credits,
    ) -> None:
        super().__init__(reports, events)
        self._links = links
        self._credits = credits

    def execute(self, report_id: str, changes: ReportChanges, principal: Principal) -> ReportView:
        report = self.visible(report_id, principal)
        wants_details = any(
            c is not None
            for c in (changes.title, changes.description, changes.location, changes.place_id)
        )
        wants_moderation = changes.hidden is not None or changes.status is not None
        if wants_details and not can_edit_report(report, principal):
            raise NotAllowed("You can't edit this report")
        if wants_moderation and not can_moderate_report(principal):
            raise NotAllowed("Only moderators can hide a report or change its status")
        if changes.status is not None and changes.status not in self.SETTABLE_STATUSES:
            raise InvalidEvent(
                [FieldError("status", "Must be open or cleaned: planned is set by organising")]
            )

        errors: list[FieldError] = []
        title, description, location = report.title, report.description, report.location
        place_id = report.place_id
        if changes.title is not None:
            title = check_text("title", changes.title, errors, REPORT_TITLE_MAX)
        if changes.description is not None:
            description = check_text("description", changes.description, errors)
        if changes.location is not None:
            location = check_text("location", changes.location, errors)
        if changes.place_id is not None:
            place_id = check_place_id(changes.place_id, errors)
        elif location != report.location:
            place_id = None  # typed over: the old place no longer describes it
        if errors:
            raise InvalidEvent(errors)

        updated = report
        if (title, description, location, place_id) != (
            report.title,
            report.description,
            report.location,
            report.place_id,
        ):
            updated = self._reports.update_details(
                report_id, title, description, location, place_id
            )
            if updated is None:
                raise ReportNotFound(report_id)
        if wants_moderation:
            updated = self._moderate(updated, changes)
        return self.view(updated)

    def _moderate(self, report: Report, changes: ReportChanges) -> Report:
        for _ in range(self.ATTEMPTS):
            hidden = changes.hidden if changes.hidden != report.hidden else None
            status = changes.status if changes.status != report.status else None
            if hidden is None and status is None:
                return report
            if status is ReportStatus.OPEN:
                self._links.forget_event(report)
                self._credits.report_undone(report.report_id)  # no longer cleaned by anyone
            updated = self._reports.update_moderation(report, hidden, status)
            if updated is not None:
                return updated
            # Changed (or deleted) since we read it: look again and redo the decision.
            fresh = self._reports.get(report.report_id)
            if fresh is None:
                raise ReportNotFound(report.report_id)
            report = fresh
        raise ReportConflict(report.report_id)


@dataclass(frozen=True, slots=True)
class NewResolution:
    photo_ids: tuple[str, ...]
    note: str | None = None


class ResolveReport(_ReportReader):
    """The person who reported litter (or a moderator) marks it cleaned, with a new photo of the
    spot (up to 4, uploaded first like a report's) and an optional note. It goes live at once; a
    moderator can hide it. Any clean-up organised for the report is let go (it carries on as its
    own clean-up), so cancelling it later can't reopen a report that has been cleaned."""

    def __init__(
        self,
        reports: ReportRepository,
        events: EventRepository,
        storage: PhotoStorage,
        clock: Clock,
        credits: Credits,
    ) -> None:
        super().__init__(reports, events)
        self._storage = storage
        self._clock = clock
        self._credits = credits

    def execute(self, report_id: str, new: NewResolution, principal: Principal) -> ReportView:
        report = self.visible(report_id, principal)
        if not (principal.is_moderator or is_reporter(report, principal)):
            raise NotAllowed(
                "Only the person who reported this, or a moderator, can mark it cleaned"
            )
        if report.status is ReportStatus.CLEANED:
            raise InvalidEvent([FieldError("status", "This report is already marked as cleaned")])

        errors: list[FieldError] = []
        note = check_optional_text("note", new.note or "", errors) or None
        photo_ids = list(dict.fromkeys(new.photo_ids))
        if not photo_ids:
            errors.append(FieldError("photo_ids", "Add a photo of the spot as it is now"))
        elif len(photo_ids) > MAX_PHOTOS_PER_REPORT:
            errors.append(
                FieldError("photo_ids", f"At most {MAX_PHOTOS_PER_REPORT} pictures per report")
            )
        elif any(
            not PHOTO_ID_SHAPE.fullmatch(p) or self._storage.staged_owner(p) != principal.user_id
            for p in photo_ids
        ):
            errors.append(FieldError("photo_ids", "A picture wasn't found: upload it again"))
        if errors:
            raise InvalidEvent(errors)

        # The badge credit goes first: once the report is cleaned a repeat is refused (422), so a
        # credit written afterwards could never be retried. If what follows fails, it's taken back.
        self._credits.report_cleaned(report_id, principal)
        photos: list[Photo] = []
        try:
            for photo_id in photo_ids:
                key = photo_key(report_id, photo_id)
                if not self._storage.publish(photo_id, key):
                    raise PhotoInUse(photo_id)
                photos.append(Photo(photo_id, key))
            updated = self._reports.set_resolution(
                report,
                ReportStatus.CLEANED,
                tuple(photos),
                note,
                _stamp(self._clock.now()),
            )
            if updated is None:  # changed, or deleted, while we were working
                raise ReportConflict(report_id)
        except Exception:
            for photo in photos:  # don't leave public pictures that belong to nothing
                self._storage.delete(photo.key)
            self._credits.report_undone(report_id)  # it isn't cleaned, so nobody has the credit
            raise
        if report.event_id:
            self._events.clear_report(report.event_id)
        return self.view(updated)


class UnresolveReport(_ReportReader):
    """Take it back: the reporter or a moderator marks a cleaned report as not cleaned. The after
    photos are deleted, the badge credit for cleaning it is taken back, and it goes back to
    needing a clean-up. (The pictures and credit go first: if something fails part-way it can
    simply be repeated.)"""

    def __init__(
        self,
        reports: ReportRepository,
        events: EventRepository,
        storage: PhotoStorage,
        credits: Credits,
    ) -> None:
        super().__init__(reports, events)
        self._storage = storage
        self._credits = credits

    def execute(self, report_id: str, principal: Principal) -> ReportView:
        report = self.visible(report_id, principal)
        if not can_unresolve_report(report, principal):
            if report.status is not ReportStatus.CLEANED:
                raise InvalidEvent([FieldError("status", "This report isn't marked as cleaned")])
            raise NotAllowed("Only the person who reported this, or a moderator, can undo it")
        for photo in report.after_photos:
            self._storage.delete(photo.key)
        self._credits.report_undone(report_id)
        updated = self._reports.set_resolution(report, ReportStatus.OPEN, (), None, None)
        if updated is None:
            raise ReportConflict(report_id)
        if report.event_id:
            self._events.clear_report(report.event_id)
        return self.view(updated)


class DeleteReport(_ReportReader):
    """Remove a report and its pictures. The pictures go first: if something fails part-way the
    report is still there to try again, whereas pictures left behind would be lost track of. Any
    badge credit for cleaning it goes too, also before the report."""

    def __init__(
        self,
        reports: ReportRepository,
        events: EventRepository,
        storage: PhotoStorage,
        credits: Credits,
    ) -> None:
        super().__init__(reports, events)
        self._storage = storage
        self._credits = credits

    def execute(self, report_id: str, principal: Principal) -> None:
        report = self.visible(report_id, principal)
        if not can_delete_report(report, principal):
            raise NotAllowed("You can't delete this report")
        for photo in (*report.photos, *report.after_photos):
            self._storage.delete(photo.key)
        self._credits.report_undone(report_id)
        self._reports.delete(report_id)
        if report.event_id:
            self._events.clear_report(report.event_id)


class DeletePhoto(_ReportReader):
    def __init__(
        self, reports: ReportRepository, events: EventRepository, storage: PhotoStorage
    ) -> None:
        super().__init__(reports, events)
        self._storage = storage

    def execute(self, report_id: str, photo_id: str, principal: Principal) -> ReportView:
        report = self.visible(report_id, principal)
        if not can_delete_report(report, principal):
            raise NotAllowed("You can't remove this picture")
        photo = next(
            (p for p in (*report.photos, *report.after_photos) if p.photo_id == photo_id), None
        )
        if photo is None:
            raise PhotoNotFound(photo_id)
        self._storage.delete(photo.key)  # first, so a failure can simply be repeated
        if any(p.photo_id == photo_id for p in report.after_photos):
            kept_after = tuple(p for p in report.after_photos if p.photo_id != photo_id)
            updated = self._reports.set_after_photos(report_id, kept_after)
        else:
            remaining = tuple(p for p in report.photos if p.photo_id != photo_id)
            updated = self._reports.set_photos(report_id, remaining)
        if updated is None:
            raise ReportNotFound(report_id)
        return self.view(updated)


class GetPhoto:
    """Serves a stored picture through the API. Local development only: in AWS the CDN does
    this. Only attached pictures are served, never staged uploads."""

    def __init__(self, storage: PhotoStorage) -> None:
        self._storage = storage

    def execute(self, key: str) -> bytes | None:
        if not PUBLIC_PHOTO_KEY.fullmatch(key):
            return None
        return self._storage.read(key)
