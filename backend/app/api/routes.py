"""HTTP routes. Thin: parse the request, call a use case, shape the response."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Response, status

from app.api.auth import ModeratorPrincipal, OptionalPrincipal, RequiredPrincipal
from app.api.container import Container, get_container
from app.api.schemas import (
    AttendeeOut,
    EventCreate,
    EventOut,
    EventUpdate,
    MeOut,
    MySignupOut,
    SignupCount,
    SignupCreate,
    SignupOut,
    SignupPending,
    TokenRequest,
    UnsubscribeOut,
)
from app.application.use_cases import EventChanges, NewEvent, NewSignup

router = APIRouter()
ContainerDep = Annotated[Container, Depends(get_container)]
# UUIDs are 36 characters; the cap keeps oversized keys away from DynamoDB (2048-byte limit).
EventId = Annotated[str, Path(max_length=100)]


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
    "/events/{event_id}/signups", response_model=SignupOut | SignupPending, tags=["sign-ups"]
)
def sign_up(
    event_id: EventId,
    container: ContainerDep,
    principal: OptionalPrincipal,
    body: SignupCreate | None = None,
) -> SignupOut | SignupPending:
    """Say you're coming.

    Guests send a name and email and always get `{"status": "check_your_email"}`: they're sent a
    link to confirm, and the response never says whether that address had already signed up.
    Signed-in users can send nothing and get their own sign-up back, already confirmed."""
    new = NewSignup(**body.model_dump()) if body else NewSignup()
    signup = container.sign_up.execute(event_id, new, principal)
    return SignupOut.from_domain(signup) if principal else SignupPending()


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
