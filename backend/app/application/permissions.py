"""Who may do what to an event. The one place these rules live."""

from datetime import datetime

from app.domain import Event, EventStatus, NotAllowed, Principal, Report, ReportStatus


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


def can_set_status(
    event: Event, principal: Principal | None, status: EventStatus, now: datetime
) -> bool:
    """Moderators can set any status. An organiser can cancel their own upcoming event, and mark
    it completed once it has started (Birmingham time); only a moderator can reopen one."""
    if principal is None:
        return False
    if principal.is_moderator:
        return True
    if not is_organiser(event, principal) or event.status is not EventStatus.UPCOMING:
        return False
    if status is EventStatus.CANCELLED:
        return True
    return status is EventStatus.COMPLETED and event.has_started(now)


def can_view_attendees(event: Event, principal: Principal | None) -> bool:
    """Who's coming (the names) is for the clean-up's organiser only, whatever its status.
    Everyone else, moderators included, can see how many are going."""
    return principal is not None and is_organiser(event, principal)


def require_moderator(principal: Principal) -> None:
    if not principal.is_moderator:
        raise NotAllowed("Only moderators can do this")


def is_reporter(report: Report, principal: Principal | None) -> bool:
    return (
        principal is not None
        and report.reporter_id is not None
        and report.reporter_id == principal.user_id
    )


def can_view_report(report: Report, principal: Principal | None) -> bool:
    """Everyone can see a report, unless a moderator has hidden it: then only moderators and the
    person who posted it can."""
    if not report.hidden:
        return True
    return principal is not None and (principal.is_moderator or is_reporter(report, principal))


def can_edit_report(report: Report, principal: Principal | None) -> bool:
    """A moderator, or the reporter while it still needs a clean-up (once a clean-up is planned
    the details are what people agreed to turn up for)."""
    if principal is None:
        return False
    if principal.is_moderator:
        return True
    return is_reporter(report, principal) and report.status is ReportStatus.OPEN


def can_delete_report(report: Report, principal: Principal | None) -> bool:
    """The reporter or a moderator; the same people can remove a single photo."""
    return principal is not None and (principal.is_moderator or is_reporter(report, principal))


def can_resolve_report(report: Report, principal: Principal | None) -> bool:
    """Marking a report cleaned, with a new photo: the person who reported it, or a moderator,
    while it still needs cleaning (open, or planned because a clean-up was organised)."""
    return (
        principal is not None
        and report.status is not ReportStatus.CLEANED
        and (principal.is_moderator or is_reporter(report, principal))
    )


def can_unresolve_report(report: Report, principal: Principal | None) -> bool:
    """Taking it back (a mistake, or the litter returned): the same people, once it is cleaned."""
    return (
        principal is not None
        and report.status is ReportStatus.CLEANED
        and (principal.is_moderator or is_reporter(report, principal))
    )


def can_moderate_report(principal: Principal | None) -> bool:
    return principal is not None and principal.is_moderator
