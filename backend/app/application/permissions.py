"""Who may do what to an event. The one place these rules live."""

from app.domain import Event, EventStatus, NotAllowed, Principal


def is_organiser(event: Event, principal: Principal | None) -> bool:
    return (
        principal is not None
        and event.organiser_id is not None
        and event.organiser_id == principal.user_id
    )


def can_edit_details(event: Event, principal: Principal | None) -> bool:
    """The organiser, or any moderator. Events from before accounts have no organiser."""
    return principal is not None and (principal.is_moderator or is_organiser(event, principal))


def can_set_status(event: Event, principal: Principal | None, status: EventStatus) -> bool:
    """Moderators can set any status; an organiser can only cancel their own event."""
    if principal is None:
        return False
    if principal.is_moderator:
        return True
    return is_organiser(event, principal) and status is EventStatus.CANCELLED


def require_moderator(principal: Principal) -> None:
    if not principal.is_moderator:
        raise NotAllowed("Only moderators can do this")
