"""Composition root: builds the use cases from settings and puts them on app.state."""

from dataclasses import dataclass

from fastapi import Request

from app.application.ports import Clock, EventRepository, IdGenerator
from app.application.use_cases import (
    CreateEvent,
    DeleteEvent,
    GetEvent,
    ListEvents,
    UpdateEventStatus,
)
from app.config import Settings
from app.infrastructure.memory_repository import InMemoryEventRepository
from app.infrastructure.sample_data import sample_events
from app.infrastructure.system import SystemClock, UuidGenerator


@dataclass(frozen=True)
class Container:
    create_event: CreateEvent
    list_events: ListEvents
    get_event: GetEvent
    update_event_status: UpdateEventStatus
    delete_event: DeleteEvent

    @classmethod
    def build(cls, repository: EventRepository, clock: Clock, ids: IdGenerator) -> "Container":
        return cls(
            create_event=CreateEvent(repository, clock, ids),
            list_events=ListEvents(repository),
            get_event=GetEvent(repository),
            update_event_status=UpdateEventStatus(repository),
            delete_event=DeleteEvent(repository),
        )


def build_repository(settings: Settings, clock: Clock) -> EventRepository:
    if settings.repository_backend == "memory":
        return InMemoryEventRepository(
            sample_events(clock.now()) if settings.seed_sample_data else []
        )

    from app.infrastructure.dynamodb import dynamodb_resource, ensure_table
    from app.infrastructure.dynamodb_repository import DynamoDbEventRepository

    resource = dynamodb_resource(settings)
    if settings.auto_create_table:
        ensure_table(resource, settings.events_table_name)
    return DynamoDbEventRepository(resource.Table(settings.events_table_name))


def build_container(settings: Settings) -> Container:
    clock = SystemClock()
    return Container.build(build_repository(settings, clock), clock, UuidGenerator())


def get_container(request: Request) -> Container:
    return request.app.state.container
