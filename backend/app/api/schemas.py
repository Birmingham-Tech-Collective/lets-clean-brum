"""Request and response bodies. The JSON contract stays snake_case."""

from pydantic import BaseModel, ConfigDict

from app.domain import Event, EventStatus


class EventCreate(BaseModel):
    title: str
    description: str
    location: str
    date_time: str


class EventStatusUpdate(BaseModel):
    """Only the status can be changed; any other field is rejected with a 422."""

    model_config = ConfigDict(extra="forbid")

    status: EventStatus


class EventOut(BaseModel):
    event_id: str
    title: str
    description: str
    location: str
    date_time: str
    status: EventStatus
    created_at: str

    @classmethod
    def from_domain(cls, event: Event) -> "EventOut":
        return cls(
            event_id=event.event_id,
            title=event.title,
            description=event.description,
            location=event.location,
            date_time=event.date_time,
            status=event.status,
            created_at=event.created_at,
        )
