"""Composition root: builds the use cases from settings and puts them on app.state."""

import logging
import os
from dataclasses import dataclass

from fastapi import Request

from app.application.notifications import AttendeeNotifications
from app.application.ports import (
    AccountDirectory,
    Clock,
    EventRepository,
    IdGenerator,
    Notifier,
    SignupRepository,
    TokenVerifier,
)
from app.application.use_cases import (
    ConfirmSignup,
    CountSignups,
    CreateEvent,
    DeleteAccount,
    DeleteEvent,
    GetEvent,
    LeaveSignup,
    ListAttendees,
    ListEvents,
    ListMyEvents,
    ListMySignups,
    SendTodayReminders,
    SignUp,
    Unsubscribe,
    UpdateEventDetails,
    UpdateEventStatus,
)
from app.config import Settings
from app.infrastructure.auth import (
    CognitoAccountDirectory,
    CognitoTokenVerifier,
    DevTokenVerifier,
    InMemoryAccountDirectory,
    RejectingTokenVerifier,
)
from app.infrastructure.memory_repository import InMemoryEventRepository, InMemorySignupRepository
from app.infrastructure.notifiers import LoggingNotifier, SesNotifier, SmtpNotifier
from app.infrastructure.sample_data import sample_events
from app.infrastructure.system import SystemClock, UuidGenerator

logger = logging.getLogger(__name__)


class UnsafeConfiguration(RuntimeError):
    """The settings would leave the app open to abuse, so it refuses to start."""


@dataclass(frozen=True)
class Container:
    token_verifier: TokenVerifier
    create_event: CreateEvent
    list_events: ListEvents
    get_event: GetEvent
    update_event_details: UpdateEventDetails
    update_event_status: UpdateEventStatus
    delete_event: DeleteEvent
    sign_up: SignUp
    confirm_signup: ConfirmSignup
    count_signups: CountSignups
    unsubscribe: Unsubscribe
    leave_signup: LeaveSignup
    delete_account: DeleteAccount
    list_attendees: ListAttendees
    list_my_events: ListMyEvents
    list_my_signups: ListMySignups
    send_today_reminders: SendTodayReminders

    @classmethod
    def build(
        cls,
        repository: EventRepository,
        signups: SignupRepository,
        notifier: Notifier,
        token_verifier: TokenVerifier,
        clock: Clock,
        ids: IdGenerator,
        site_url: str = "http://localhost:5173",
        accounts: AccountDirectory | None = None,
    ) -> "Container":
        notifications = AttendeeNotifications(signups, notifier, site_url)
        return cls(
            token_verifier=token_verifier,
            create_event=CreateEvent(repository, clock, ids),
            list_events=ListEvents(repository),
            get_event=GetEvent(repository),
            update_event_details=UpdateEventDetails(repository, signups, notifications, clock),
            update_event_status=UpdateEventStatus(repository, notifications),
            delete_event=DeleteEvent(repository, signups, notifications),
            sign_up=SignUp(repository, signups, notifications, clock, ids),
            confirm_signup=ConfirmSignup(repository, signups, clock),
            count_signups=CountSignups(repository, signups),
            unsubscribe=Unsubscribe(repository, signups),
            leave_signup=LeaveSignup(repository, signups),
            delete_account=DeleteAccount(
                repository, signups, notifications, accounts or InMemoryAccountDirectory()
            ),
            list_attendees=ListAttendees(repository, signups, clock),
            list_my_events=ListMyEvents(repository),
            list_my_signups=ListMySignups(repository, signups),
            send_today_reminders=SendTodayReminders(repository, signups, notifications, clock),
        )


def build_repositories(
    settings: Settings, clock: Clock
) -> tuple[EventRepository, SignupRepository]:
    if settings.repository_backend == "memory":
        events = sample_events(clock.now()) if settings.seed_sample_data else []
        return InMemoryEventRepository(events), InMemorySignupRepository()

    from app.infrastructure.dynamodb import dynamodb_resource, ensure_table
    from app.infrastructure.dynamodb_repository import DynamoDbEventRepository
    from app.infrastructure.dynamodb_signup_repository import DynamoDbSignupRepository

    resource = dynamodb_resource(settings)
    if settings.auto_create_table:
        ensure_table(resource, settings.events_table_name, settings.signups_table_name)
    return (
        DynamoDbEventRepository(resource.Table(settings.events_table_name)),
        DynamoDbSignupRepository(resource.Table(settings.signups_table_name)),
    )


def build_token_verifier(settings: Settings) -> TokenVerifier:
    if settings.auth_mode == "dev":
        # Dev tokens aren't signed, so anyone could pose as a moderator. That's fine on a laptop
        # (memory, or DynamoDB Local via DYNAMODB_ENDPOINT) and a disaster in AWS.
        if os.getenv("AWS_LAMBDA_FUNCTION_NAME") or os.getenv("AWS_EXECUTION_ENV"):
            raise UnsafeConfiguration(
                "AUTH_MODE=dev would let anyone sign in as anyone, and this looks like AWS Lambda."
                " Use AUTH_MODE=cognito."
            )
        if settings.repository_backend == "dynamodb" and not settings.dynamodb_endpoint:
            raise UnsafeConfiguration(
                "AUTH_MODE=dev would let anyone sign in as anyone. Refusing to start with real "
                "DynamoDB: use AUTH_MODE=cognito, or point DYNAMODB_ENDPOINT at DynamoDB Local."
            )
        return DevTokenVerifier()
    if not (settings.cognito_user_pool_id and settings.cognito_app_client_id):
        logger.warning(
            "COGNITO_USER_POOL_ID and COGNITO_APP_CLIENT_ID aren't set: sign-in is switched off"
        )
        return RejectingTokenVerifier()
    return CognitoTokenVerifier(
        settings.aws_region, settings.cognito_user_pool_id, settings.cognito_app_client_id
    )


def build_account_directory(settings: Settings) -> AccountDirectory:
    if settings.auth_mode == "cognito" and settings.cognito_user_pool_id:
        return CognitoAccountDirectory(settings.aws_region, settings.cognito_user_pool_id)
    return InMemoryAccountDirectory()


def build_notifier(settings: Settings) -> Notifier:
    if settings.notifier == "ses":
        return SesNotifier(settings.notify_from_email, settings.aws_region)
    if settings.notifier == "smtp":
        if not settings.smtp_host:
            raise ValueError("NOTIFIER=smtp needs SMTP_HOST")
        return SmtpNotifier(settings.smtp_host, settings.smtp_port, settings.notify_from_email)
    return LoggingNotifier()


def build_container(settings: Settings) -> Container:
    clock = SystemClock()
    events, signups = build_repositories(settings, clock)
    return Container.build(
        events,
        signups,
        build_notifier(settings),
        build_token_verifier(settings),
        clock,
        UuidGenerator(),
        settings.site_url,
        build_account_directory(settings),
    )


def get_container(request: Request) -> Container:
    return request.app.state.container
