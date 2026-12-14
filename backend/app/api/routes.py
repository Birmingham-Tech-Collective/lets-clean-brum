"""HTTP routes. Thin: parse the request, call a use case, shape the response."""

from typing import Annotated

from fastapi import APIRouter, Depends, File, Path, Query, Response, UploadFile, status

from app.api.auth import ModeratorPrincipal, OptionalPrincipal, RequiredPrincipal, require_principal
from app.api.container import Container, get_container
from app.api.schemas import (
    AttendeeOut,
    EventCreate,
    EventOut,
    EventUpdate,
    MeOut,
    MySignupOut,
    PhotoUploaded,
    PlaceSuggestionOut,
    ProfileOut,
    ReportCreate,
    ReportOut,
    ReportResolve,
    ReportUpdate,
    SignupAccepted,
    SignupCount,
    SignupCreate,
    SignupOut,
    SignupPending,
    TokenRequest,
    UnsubscribeOut,
)
from app.application.report_use_cases import (
    MAX_PHOTO_BYTES,
    NewReport,
    NewResolution,
    ReportChanges,
)
from app.application.use_cases import EventChanges, NewEvent, NewSignup

router = APIRouter()
ContainerDep = Annotated[Container, Depends(get_container)]
# UUIDs are 36 characters; the cap keeps oversized keys away from DynamoDB (2048-byte limit).
EventId = Annotated[str, Path(max_length=100)]
ReportId = Annotated[str, Path(max_length=100)]
PhotoId = Annotated[str, Path(max_length=100)]


@router.get("/", include_in_schema=False)
def root() -> dict[str, str]:
    return {"message": "Let's Clean Brum API is running"}


@router.get("/health", tags=["health"])
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.post("/events", status_code=status.HTTP_200_OK, response_model=EventOut, tags=["events"])
def create_event(
    body: EventCreate, container: ContainerDep, principal: RequiredPrincipal
) -> EventOut:
    """Post a clean-up. Needs an account: you become its organiser."""
    event = container.create_event.execute(NewEvent(**body.model_dump()), principal)
    return EventOut.from_domain(event, principal)


@router.get("/events", response_model=list[EventOut], tags=["events"])
def list_events(container: ContainerDep, principal: OptionalPrincipal) -> list[EventOut]:
    return [EventOut.from_domain(e, principal) for e in container.list_events.execute()]


@router.get("/events/{event_id}", response_model=EventOut, tags=["events"])
def get_event(event_id: EventId, container: ContainerDep, principal: OptionalPrincipal) -> EventOut:
    return EventOut.from_domain(container.get_event.execute(event_id), principal)


@router.patch("/events/{event_id}", response_model=EventOut, tags=["events"])
def update_event(
    event_id: EventId, body: EventUpdate, container: ContainerDep, principal: RequiredPrincipal
) -> EventOut:
    """Send a `status`, or any of title, description, location and date_time (not both).

    The organiser or a moderator can edit the details. A moderator can set any status; the
    organiser can only cancel. People signed up are emailed about the change."""
    if body.status is not None:
        event = container.update_event_status.execute(event_id, body.status, principal)
    else:
        changes = EventChanges(**body.model_dump(exclude={"status"}))
        event = container.update_event_details.execute(event_id, changes, principal)
    return EventOut.from_domain(event, principal)


@router.delete("/events/{event_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["events"])
def delete_event(
    event_id: EventId, container: ContainerDep, principal: ModeratorPrincipal
) -> Response:
    """Permanently remove an event, e.g. spam or a duplicate. Moderators only."""
    container.delete_event.execute(event_id, principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/events/{event_id}/signups",
    response_model=SignupOut | SignupPending | SignupAccepted,
    tags=["sign-ups"],
)
def sign_up(
    event_id: EventId,
    container: ContainerDep,
    principal: OptionalPrincipal,
    body: SignupCreate | None = None,
) -> SignupOut | SignupPending | SignupAccepted:
    """Say you're coming.

    Guests send a name and email and always get `{"status": "check_your_email"}`: they're sent a
    link to confirm, and the response never says whether that address had already signed up.
    (With `REQUIRE_GUEST_CONFIRMATION=false` they always get `{"status": "signed_up"}` instead:
    they count at once and nothing is emailed.)
    Signed-in users can send nothing and get their own sign-up back, already confirmed."""
    new = NewSignup(**body.model_dump()) if body else NewSignup()
    signup = container.sign_up.execute(event_id, new, principal)
    if principal:
        return SignupOut.from_domain(signup)
    return SignupPending() if container.require_guest_confirmation else SignupAccepted()


@router.get("/events/{event_id}/signups/count", response_model=SignupCount, tags=["sign-ups"])
def count_signups(event_id: EventId, container: ContainerDep) -> SignupCount:
    return SignupCount(count=container.count_signups.execute(event_id))


@router.get("/events/{event_id}/signups", response_model=list[AttendeeOut], tags=["sign-ups"])
def list_attendees(
    event_id: EventId, container: ContainerDep, principal: RequiredPrincipal
) -> list[AttendeeOut]:
    """Who's coming: names and when they signed up, never email addresses. The organiser of the
    event or a moderator only."""
    signups = container.list_attendees.execute(event_id, principal)
    return [AttendeeOut.from_domain(s) for s in signups]


@router.delete(
    "/events/{event_id}/signups/me", status_code=status.HTTP_204_NO_CONTENT, tags=["sign-ups"]
)
def leave_event(
    event_id: EventId, container: ContainerDep, principal: RequiredPrincipal
) -> Response:
    """Take yourself off a clean-up. 404 if you weren't signed up, 409 if it isn't upcoming."""
    container.leave_signup.execute(event_id, principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/signups/confirm", response_model=UnsubscribeOut, tags=["sign-ups"])
def confirm_signup(body: TokenRequest, container: ContainerDep) -> UnsubscribeOut:
    """Confirm a guest sign-up using the token from the link in the confirmation email."""
    signup, event = container.confirm_signup.execute(body.token)
    return UnsubscribeOut(event_id=signup.event_id, event_title=event.title if event else None)


@router.post("/unsubscribe", response_model=UnsubscribeOut, tags=["sign-ups"])
def unsubscribe(body: TokenRequest, container: ContainerDep) -> UnsubscribeOut:
    """Cancel one sign-up using the token from the link in an email."""
    signup, event = container.unsubscribe.execute(body.token)
    return UnsubscribeOut(event_id=signup.event_id, event_title=event.title if event else None)


@router.get("/locations/autocomplete", response_model=list[PlaceSuggestionOut], tags=["locations"])
def autocomplete_places(
    text: Annotated[str, Query(alias="input", max_length=200)],
    container: ContainerDep,
    principal: RequiredPrincipal,
) -> list[PlaceSuggestionOut]:
    """Places matching what has been typed so far, for the location box. Signed in, and limited
    per person per day. `503` if place search isn't set up: the box then just takes typed text."""
    found = container.search_places.execute(text, principal)
    return [PlaceSuggestionOut.from_domain(p) for p in found]


@router.get("/me", response_model=MeOut, tags=["me"])
def me(principal: RequiredPrincipal) -> MeOut:
    return MeOut(
        user_id=principal.user_id,
        email=principal.email,
        name=principal.name,
        is_moderator=principal.is_moderator,
    )


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT, tags=["me"])
def delete_me(container: ContainerDep, principal: RequiredPrincipal) -> Response:
    """Delete your account and data: your sign-ups go, clean-ups you organise are cancelled (if
    upcoming) and lose your name, and your sign-in is removed. Safe to repeat."""
    container.delete_account.execute(principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me/profile", response_model=ProfileOut, tags=["me"])
def my_profile(container: ContainerDep, principal: RequiredPrincipal) -> ProfileOut:
    """How many clean-ups you've done, for your badges: completed clean-ups you joined or
    organised, and spots you marked cleaned with a photo. Only you can see this."""
    profile = container.get_profile.execute(principal)
    return ProfileOut(
        cleanups=profile.cleanups,
        joined=profile.joined,
        organised=profile.organised,
        spots_cleaned=profile.spots_cleaned,
    )


@router.get("/me/events", response_model=list[EventOut], tags=["me"])
def my_events(container: ContainerDep, principal: RequiredPrincipal) -> list[EventOut]:
    """The clean-ups you organised, soonest first."""
    return [EventOut.from_domain(e, principal) for e in container.list_my_events.execute(principal)]


@router.get("/me/signups", response_model=list[MySignupOut], tags=["me"])
def my_signups(container: ContainerDep, principal: RequiredPrincipal) -> list[MySignupOut]:
    return [
        MySignupOut(
            **SignupOut.from_domain(signup).model_dump(),
            event=EventOut.from_domain(event, principal),
        )
        for signup, event in container.list_my_signups.execute(principal)
    ]


@router.post("/photos", response_model=PhotoUploaded, tags=["reports"])
def upload_photo(
    file: Annotated[UploadFile, File(description="A JPEG, PNG or WebP picture, at most 4 MB")],
    container: ContainerDep,
    principal: RequiredPrincipal,
) -> PhotoUploaded:
    """Upload one picture for a report. It is checked by looking at its contents (not its name),
    re-encoded as a JPEG at most 1600 pixels across and stripped of all metadata, including where
    it was taken. It stays private until a report is created with its `photo_id`. Limits: 4 MB
    (`413`), 20 uploads a day (`429`)."""
    data = file.file.read(MAX_PHOTO_BYTES + 1)
    return PhotoUploaded(photo_id=container.upload_photo.execute(data, principal))


@router.get("/photos/{path:path}", include_in_schema=False)
def get_photo(path: str, container: ContainerDep) -> Response:
    """Serves report pictures when they are stored locally or in memory. In AWS the pictures come
    straight from the CDN and this answers 404."""
    data = container.get_photo.execute(f"photos/{path}") if container.get_photo else None
    if data is None:
        return Response(status_code=status.HTTP_404_NOT_FOUND)
    return Response(
        content=data,
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@router.post("/reports", response_model=ReportOut, tags=["reports"])
def create_report(
    body: ReportCreate, container: ContainerDep, principal: RequiredPrincipal
) -> ReportOut:
    """Report a littered area. Needs an account. `photo_ids` (up to 4) come from `POST /photos`
    and must be your own uploads; they become public with the report. 10 reports a day (`429`)."""
    report = container.create_report.execute(
        NewReport(
            body.title,
            body.description,
            body.location,
            tuple(body.photo_ids),
            body.place_id,
        ),
        principal,
    )
    view = container.get_report.execute(report.report_id, principal)
    return ReportOut.from_view(view, principal, container.photo_base_url)


@router.get("/reports", response_model=list[ReportOut], tags=["reports"])
def list_reports(
    container: ContainerDep,
    principal: OptionalPrincipal,
    include_hidden: Annotated[bool, Query()] = False,
) -> list[ReportOut]:
    """Everyone's reports, newest first. `include_hidden=true` is for moderators only: `401` if
    you're not signed in, `403` if you're not a moderator."""
    if include_hidden:
        principal = require_principal(principal)
    views = container.list_reports.execute(principal, include_hidden)
    return [ReportOut.from_view(v, principal, container.photo_base_url) for v in views]


@router.get("/reports/{report_id}", response_model=ReportOut, tags=["reports"])
def get_report(
    report_id: ReportId, container: ContainerDep, principal: OptionalPrincipal
) -> ReportOut:
    """A hidden report is a 404 unless you're a moderator or the person who posted it."""
    view = container.get_report.execute(report_id, principal)
    return ReportOut.from_view(view, principal, container.photo_base_url)


@router.patch("/reports/{report_id}", response_model=ReportOut, tags=["reports"])
def update_report(
    report_id: ReportId, body: ReportUpdate, container: ContainerDep, principal: RequiredPrincipal
) -> ReportOut:
    """Change `title`, `description` or `location` (the reporter while it's open, or a moderator),
    and/or `hidden` or `status` (moderators only)."""
    view = container.update_report.execute(report_id, ReportChanges(**body.model_dump()), principal)
    return ReportOut.from_view(view, principal, container.photo_base_url)


@router.post("/reports/{report_id}/resolve", response_model=ReportOut, tags=["reports"])
def resolve_report(
    report_id: ReportId,
    body: ReportResolve,
    container: ContainerDep,
    principal: RequiredPrincipal,
) -> ReportOut:
    """Mark a report cleaned, with new pictures of the spot (`photo_ids` from `POST /photos`, 1 to
    4) and an optional `note`: the person who reported it, or a moderator. `422` without a photo
    or if it is already cleaned."""
    view = container.resolve_report.execute(
        report_id, NewResolution(tuple(body.photo_ids), body.note), principal
    )
    return ReportOut.from_view(view, principal, container.photo_base_url)


@router.post("/reports/{report_id}/unresolve", response_model=ReportOut, tags=["reports"])
def unresolve_report(
    report_id: ReportId, container: ContainerDep, principal: RequiredPrincipal
) -> ReportOut:
    """Take "cleaned" back: the after pictures are deleted and the report needs a clean-up again.
    The person who reported it, or a moderator."""
    view = container.unresolve_report.execute(report_id, principal)
    return ReportOut.from_view(view, principal, container.photo_base_url)


@router.delete("/reports/{report_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["reports"])
def delete_report(
    report_id: ReportId, container: ContainerDep, principal: RequiredPrincipal
) -> Response:
    """Delete a report and its pictures: the reporter or a moderator."""
    container.delete_report.execute(report_id, principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/reports/{report_id}/photos/{photo_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["reports"],
)
def delete_report_photo(
    report_id: ReportId, photo_id: PhotoId, container: ContainerDep, principal: RequiredPrincipal
) -> Response:
    """Remove one picture from a report: the reporter or a moderator."""
    container.delete_photo.execute(report_id, photo_id, principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me/reports", response_model=list[ReportOut], tags=["me"])
def my_reports(container: ContainerDep, principal: RequiredPrincipal) -> list[ReportOut]:
    """The reports you posted, newest first, including any a moderator has hidden."""
    views = container.list_my_reports.execute(principal)
    return [ReportOut.from_view(v, principal, container.photo_base_url) for v in views]
