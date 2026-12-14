"""Request and response bodies. The JSON contract stays snake_case."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.application.permissions import (
    can_delete_report,
    can_edit_details,
    can_edit_report,
    can_moderate_report,
    can_resolve_report,
    can_unresolve_report,
    can_view_attendees,
)
from app.application.ports import PlaceSuggestion
from app.application.report_use_cases import ReportView
from app.domain import Event, EventStatus, Principal, ReportStatus, Signup


class EventCreate(BaseModel):
    title: str
    description: str = ""
    """What to bring and so on. Optional."""
    location: str
    date_time: str
    report_id: str | None = Field(default=None, max_length=100)
    """Organise this clean-up for a littered-area report (it must be open and not hidden)."""
    whatsapp_url: str | None = Field(default=None, max_length=300)
    """Optional invite link to a WhatsApp group (https://chat.whatsapp.com/...)."""
    place_id: str | None = Field(default=None, max_length=300)
    """The place picked from the location search, if `location` came from there."""


class EventUpdate(BaseModel):
    """Either a new status, or any of the editable details. Anything else is a 422."""

    model_config = ConfigDict(extra="forbid")

    status: EventStatus | None = None
    title: str | None = None
    description: str | None = None
    location: str | None = None
    date_time: str | None = None
    whatsapp_url: str | None = Field(default=None, max_length=300)
    """A new invite link, or "" to take it off."""
    place_id: str | None = Field(default=None, max_length=300)
    """The place picked for the new location, or "" to forget the old one."""

    @model_validator(mode="after")
    def status_or_details(self) -> "EventUpdate":
        details = [
            self.title,
            self.description,
            self.location,
            self.date_time,
            self.whatsapp_url,
            self.place_id,
        ]
        has_details = any(value is not None for value in details)
        if self.status is not None and has_details:
            raise ValueError("Send either a status or details to change, not both")
        if self.status is None and not has_details:
            raise ValueError("Send a status or at least one detail to change")
        return self


class EventOut(BaseModel):
    event_id: str
    title: str
    description: str
    location: str
    date_time: str
    status: EventStatus
    created_at: str
    organiser_name: str | None
    report_id: str | None
    """The littered-area report this clean-up was organised for, if any."""
    place_id: str | None
    """Google's id for the place the location was picked from, if it was. The page uses it to link
    to the exact place on Google Maps."""
    whatsapp_url: str | None
    """The organiser's WhatsApp group invite link, if they added one. Public."""
    can_edit: bool
    """Whether the caller may edit this event's details."""
    can_view_attendees: bool
    """Whether the caller may see who's coming: the organiser (any status) or a moderator."""

    @classmethod
    def from_domain(cls, event: Event, principal: Principal | None = None) -> "EventOut":
        return cls(
            event_id=event.event_id,
            title=event.title,
            description=event.description,
            location=event.location,
            date_time=event.date_time,
            status=event.status,
            created_at=event.created_at,
            organiser_name=event.organiser_name,
            report_id=event.report_id,
            place_id=event.place_id,
            whatsapp_url=event.whatsapp_url,
            can_edit=can_edit_details(event, principal),
            can_view_attendees=can_view_attendees(event, principal),
        )


class SignupCreate(BaseModel):
    """Guests give a name and email. Signed-in users can send nothing."""

    name: str | None = None
    email: str | None = None


class SignupOut(BaseModel):
    """Deliberately has no unsubscribe token: that only ever goes out by email."""

    signup_id: str
    event_id: str
    name: str
    email: str
    created_at: str

    @classmethod
    def from_domain(cls, signup: Signup) -> "SignupOut":
        return cls(
            signup_id=signup.signup_id,
            event_id=signup.event_id,
            name=signup.name,
            email=signup.email,
            created_at=signup.created_at,
        )


class SignupPending(BaseModel):
    """What every guest gets back, whether the sign-up is new, repeated or already confirmed,
    so the API never reveals who has signed up. The details go to their inbox."""

    status: Literal["check_your_email"] = "check_your_email"


class SignupAccepted(BaseModel):
    """What every guest gets back while `REQUIRE_GUEST_CONFIRMATION` is off: they count at once and
    no email is sent. Like SignupPending, it is the same whether or not they'd signed up before."""

    status: Literal["signed_up"] = "signed_up"


class PlaceSuggestionOut(BaseModel):
    """One suggestion while typing a location."""

    place_id: str
    text: str
    """The whole place on one line: what goes into the location box when it is picked."""
    main_text: str
    secondary_text: str

    @classmethod
    def from_domain(cls, suggestion: PlaceSuggestion) -> "PlaceSuggestionOut":
        return cls(
            place_id=suggestion.place_id,
            text=suggestion.text,
            main_text=suggestion.main_text,
            secondary_text=suggestion.secondary_text,
        )


class AttendeeOut(BaseModel):
    """One person who's coming. Names only: the organiser never sees email addresses."""

    name: str
    signed_up_at: str
    guest: bool

    @classmethod
    def from_domain(cls, signup: Signup) -> "AttendeeOut":
        return cls(name=signup.name, signed_up_at=signup.created_at, guest=signup.user_id is None)


class MySignupOut(SignupOut):
    event: EventOut


class SignupCount(BaseModel):
    count: int


class MeOut(BaseModel):
    user_id: str
    email: str
    name: str
    is_moderator: bool


class ProfileOut(BaseModel):
    cleanups: int
    """Everything below added up: what badges are earned by."""
    joined: int
    organised: int
    spots_cleaned: int


class TokenRequest(BaseModel):
    token: str = Field(max_length=200)


class UnsubscribeOut(BaseModel):
    event_id: str
    event_title: str | None


class PhotoUploaded(BaseModel):
    photo_id: str
    """Send this in `photo_ids` when posting a report. Until then the picture is private."""


class ReportCreate(BaseModel):
    title: str
    description: str
    location: str
    photo_ids: list[str] = Field(default_factory=list, max_length=20)
    place_id: str | None = Field(default=None, max_length=300)
    """The place picked from the location search, if `location` came from there."""


class ReportUpdate(BaseModel):
    """Details (the reporter, while it's open, or a moderator) and/or `hidden` and `status`
    (moderators). Anything else is a 422."""

    model_config = ConfigDict(extra="forbid")

    title: str | None = None
    description: str | None = None
    location: str | None = None
    place_id: str | None = Field(default=None, max_length=300)
    """The place picked for the new location, or "" to forget the old one."""
    hidden: bool | None = None
    status: ReportStatus | None = None

    @model_validator(mode="after")
    def something_to_change(self) -> "ReportUpdate":
        if all(v is None for v in self.model_dump().values()):
            raise ValueError("Send at least one thing to change")
        return self


class ReportResolve(BaseModel):
    """Mark a report cleaned: pictures of the spot as it is now (uploaded first with
    `POST /photos`, at least one, up to 4) and an optional note."""

    photo_ids: list[str] = Field(default_factory=list, max_length=20)
    note: str | None = Field(default=None, max_length=1000)


class PhotoOut(BaseModel):
    photo_id: str
    url: str


class LinkedEventOut(BaseModel):
    event_id: str
    title: str
    date_time: str
    status: EventStatus


class ReportOut(BaseModel):
    report_id: str
    title: str
    description: str
    location: str
    place_id: str | None
    """Google's id for the place `location` was picked from, if it was. Used for the Maps link."""
    status: ReportStatus
    hidden: bool
    created_at: str
    reporter_name: str | None
    """None once the person has deleted their account: show "a former member"."""
    photos: list[PhotoOut]
    after_photos: list[PhotoOut]
    """Pictures of the spot after it was cleaned, when it was marked cleaned with a new photo."""
    resolved_at: str | None
    resolution_note: str | None
    event_id: str | None
    event: LinkedEventOut | None
    """The clean-up organised for this report, while there is one."""
    can_edit: bool
    can_resolve: bool
    """Whether the caller may mark it cleaned (the reporter or a moderator, while it isn't)."""
    can_unresolve: bool
    """Whether the caller may take "cleaned" back."""
    can_delete: bool
    """Whether the caller may delete the report or any of its photos."""
    can_moderate: bool
    """Whether the caller may hide it or set its status."""

    @classmethod
    def from_view(
        cls, view: ReportView, principal: Principal | None, photo_base_url: str
    ) -> "ReportOut":
        report, event = view.report, view.event
        return cls(
            report_id=report.report_id,
            title=report.title,
            description=report.description,
            location=report.location,
            place_id=report.place_id,
            status=report.status,
            hidden=report.hidden,
            created_at=report.created_at,
            reporter_name=report.reporter_name,
            photos=[
                PhotoOut(photo_id=p.photo_id, url=photo_base_url + p.key) for p in report.photos
            ],
            after_photos=[
                PhotoOut(photo_id=p.photo_id, url=photo_base_url + p.key)
                for p in report.after_photos
            ],
            resolved_at=report.resolved_at,
            resolution_note=report.resolution_note,
            event_id=report.event_id,
            event=LinkedEventOut(
                event_id=event.event_id,
                title=event.title,
                date_time=event.date_time,
                status=event.status,
            )
            if event
            else None,
            can_edit=can_edit_report(report, principal),
            can_resolve=can_resolve_report(report, principal),
            can_unresolve=can_unresolve_report(report, principal),
            can_delete=can_delete_report(report, principal),
            can_moderate=can_moderate_report(principal),
        )
