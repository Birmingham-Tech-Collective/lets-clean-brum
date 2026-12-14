"""Domain errors. The API layer maps these to HTTP responses."""

from dataclasses import dataclass


class DomainError(Exception):
    """Base class for errors the application expects and handles."""


class EventNotFound(DomainError):
    def __init__(self, event_id: str) -> None:
        super().__init__(f"Event {event_id} not found")
        self.event_id = event_id


@dataclass(frozen=True, slots=True)
class FieldError:
    field: str
    message: str


class InvalidEvent(DomainError):
    def __init__(self, errors: list[FieldError]) -> None:
        super().__init__("; ".join(f"{e.field}: {e.message}" for e in errors))
        self.errors = errors


class NotAuthenticated(DomainError):
    """No valid sign-in. The API answers 401."""


class NotAllowed(DomainError):
    """Signed in, but not permitted to do this. The API answers 403."""


class AuthUnavailable(DomainError):
    """Sign-in can't be checked right now (e.g. Cognito's keys are unreachable). The API
    answers 503, so clients don't sign people out for a server problem."""


class SignupNotFound(DomainError):
    pass


class EventNotUpcoming(DomainError):
    """The action only makes sense for an upcoming clean-up. The API answers 409."""


class ReportNotFound(DomainError):
    pass


class PhotoNotFound(DomainError):
    pass


class PhotoTooLarge(DomainError):
    """The upload is bigger than we accept. The API answers 413."""


class ReportConflict(DomainError):
    """Someone changed the report at the same moment. The API answers 409: try again."""


class PhotoInUse(DomainError):
    """The staged photo was already used (or is gone). The API answers 409."""


class PlaceSearchUnavailable(DomainError):
    """Place search isn't set up, or Google didn't answer. The API answers 503: the form still
    works, because a location can always be typed in."""


class TooManyRequests(DomainError):
    """A per-person limit has been reached. The API answers 429."""
