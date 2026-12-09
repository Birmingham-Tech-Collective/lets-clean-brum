"""HTTP routes. Thin: parse the request, call a use case, shape the response."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Response, status

from app.api.container import Container, get_container
from app.api.schemas import EventCreate, EventOut, EventStatusUpdate
from app.application.use_cases import NewEvent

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
def create_event(body: EventCreate, container: ContainerDep) -> EventOut:
    event = container.create_event.execute(NewEvent(**body.model_dump()))
    return EventOut.from_domain(event)


@router.get("/events", response_model=list[EventOut], tags=["events"])
def list_events(container: ContainerDep) -> list[EventOut]:
    return [EventOut.from_domain(e) for e in container.list_events.execute()]


@router.get("/events/{event_id}", response_model=EventOut, tags=["events"])
def get_event(event_id: EventId, container: ContainerDep) -> EventOut:
    return EventOut.from_domain(container.get_event.execute(event_id))


@router.patch("/events/{event_id}", response_model=EventOut, tags=["events"])
def update_event_status(
    event_id: EventId, body: EventStatusUpdate, container: ContainerDep
) -> EventOut:
    """Change an event's status (upcoming, cancelled or completed). Nothing else is editable."""
    return EventOut.from_domain(container.update_event_status.execute(event_id, body.status))


@router.delete("/events/{event_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["events"])
def delete_event(event_id: EventId, container: ContainerDep) -> Response:
    """Permanently remove an event, e.g. spam or a duplicate."""
    container.delete_event.execute(event_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
