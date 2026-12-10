"""Who may do what to an event. The one place these rules live."""

from app.domain import Event, EventStatus, NotAllowed, Principal


def is_organiser(event: Event, principal: Principal | None) -> bool:
    return (
        principal is not None
        and event.organiser_id is not None
        and event.organiser_id == principal.user_id
    )


def can_edit_details(event: Event, principal: Principal | None) -> bool:
    """A moderator, or the organiser while the event is still upcoming. Events from before
    accounts have no organiser."""
    if principal is None:
        return False
    if principal.is_moderator:
        return True
    return is_organiser(event, principal) and event.status is EventStatus.UPCOMING


def can_set_status(event: Event, principal: Principal | None, status: EventStatus) -> bool:
    """Moderators can set any status; an organiser can only cancel their own upcoming event."""
    if principal is None:
        return False
    if principal.is_moderator:
        return True
    return (
        is_organiser(event, principal)
        and event.status is EventStatus.UPCOMING
        and status is EventStatus.CANCELLED
    )


def require_moderator(principal: Principal) -> None:
    if not principal.is_moderator:
        raise NotAllowed("Only moderators can do this")
