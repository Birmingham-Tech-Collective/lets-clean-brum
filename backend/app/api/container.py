"""Composition root: builds the use cases from settings and puts them on app.state."""

import logging
import os
from dataclasses import dataclass

from fastapi import Request

from app.application.contributions import Credits, GetProfile
from app.application.notifications import AttendeeNotifications
from app.application.ports import (
    AccountDirectory,
    Clock,
    ContributionRepository,
    DailyQuota,
    EventRepository,
    IdGenerator,
    ImageProcessor,
    Notifier,
    PhotoStorage,
    PlaceSearch,
    ReportRepository,
    SignupRepository,
    TokenVerifier,
)
from app.application.report_use_cases import (
    CreateReport,
    DeletePhoto,
    DeleteReport,
    GetPhoto,
    GetReport,
    ListMyReports,
    ListReports,
    ReportLinks,
    ResolveReport,
    UnresolveReport,
    UpdateReport,
    UploadPhoto,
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
    SearchPlaces,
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
from app.infrastructure.images import PillowImageProcessor
from app.infrastructure.memory_repository import (
    InMemoryContributionRepository,
    InMemoryDailyQuota,
    InMemoryEventRepository,
    InMemoryReportRepository,
    InMemorySignupRepository,
)
from app.infrastructure.notifiers import LoggingNotifier, SesNotifier, SmtpNotifier
from app.infrastructure.photo_storage import InMemoryPhotoStorage
from app.infrastructure.place_search import (
    GooglePlaceSearch,
    MockPlaceSearch,
    UnavailablePlaceSearch,
)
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
    search_places: SearchPlaces
    confirm_signup: ConfirmSignup
    count_signups: CountSignups
    unsubscribe: Unsubscribe
    leave_signup: LeaveSignup
    delete_account: DeleteAccount
    list_attendees: ListAttendees
    list_my_events: ListMyEvents
    list_my_signups: ListMySignups
    send_today_reminders: SendTodayReminders
    upload_photo: UploadPhoto
    create_report: CreateReport
    list_reports: ListReports
    list_my_reports: ListMyReports
    get_report: GetReport
    update_report: UpdateReport
    resolve_report: ResolveReport
    unresolve_report: UnresolveReport
    delete_report: DeleteReport
    delete_photo: DeletePhoto
    get_profile: GetProfile
    get_photo: GetPhoto | None
    """Serves pictures through the API: only for local and in-memory storage. In AWS the CDN
    serves them, and this is None."""
    photo_base_url: str
    require_guest_confirmation: bool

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
        reports: ReportRepository | None = None,
        photos: PhotoStorage | None = None,
        photo_processor: ImageProcessor | None = None,
        quota: DailyQuota | None = None,
        place_search: PlaceSearch | None = None,
        photo_base_url: str = "/",
        serve_photos: bool = True,
        require_guest_confirmation: bool = True,
        contributions: ContributionRepository | None = None,
    ) -> "Container":
        notifications = AttendeeNotifications(signups, notifier, site_url)
        reports = reports or InMemoryReportRepository()
        photos = photos or InMemoryPhotoStorage()
        quota = quota or InMemoryDailyQuota()
        links = ReportLinks(reports, repository)
        contributions = contributions or InMemoryContributionRepository()
        credits = Credits(contributions, signups, clock)
        return cls(
            token_verifier=token_verifier,
            create_event=CreateEvent(repository, clock, ids, links),
            list_events=ListEvents(repository),
            get_event=GetEvent(repository),
            update_event_details=UpdateEventDetails(repository, signups, notifications, clock),
            update_event_status=UpdateEventStatus(repository, notifications, links, clock, credits),
            delete_event=DeleteEvent(repository, signups, notifications, links, credits),
            search_places=SearchPlaces(place_search or UnavailablePlaceSearch(), quota, clock),
            sign_up=SignUp(
                repository,
                signups,
                notifications,
                clock,
                ids,
                require_guest_confirmation,
            ),
            confirm_signup=ConfirmSignup(repository, signups, clock),
            count_signups=CountSignups(repository, signups),
            unsubscribe=Unsubscribe(repository, signups),
            leave_signup=LeaveSignup(repository, signups),
            delete_account=DeleteAccount(
                repository,
                signups,
                notifications,
                accounts or InMemoryAccountDirectory(),
                reports,
                links,
                credits,
            ),
            list_attendees=ListAttendees(repository, signups, clock),
            list_my_events=ListMyEvents(repository),
            list_my_signups=ListMySignups(repository, signups),
            send_today_reminders=SendTodayReminders(repository, signups, notifications, clock),
            upload_photo=UploadPhoto(
                photos,
                photo_processor or PillowImageProcessor(),
                quota,
                clock,
                ids,
            ),
            create_report=CreateReport(reports, photos, quota, clock, ids),
            list_reports=ListReports(reports, repository),
            list_my_reports=ListMyReports(reports, repository),
            get_report=GetReport(reports, repository),
            update_report=UpdateReport(reports, repository, links, credits),
            resolve_report=ResolveReport(reports, repository, photos, clock, credits),
            unresolve_report=UnresolveReport(reports, repository, photos, credits),
            delete_report=DeleteReport(reports, repository, photos, credits),
            delete_photo=DeletePhoto(reports, repository, photos),
            get_profile=GetProfile(contributions),
            get_photo=GetPhoto(photos) if serve_photos else None,
            photo_base_url=photo_base_url,
            require_guest_confirmation=require_guest_confirmation,
        )


def build_repositories(
    settings: Settings, clock: Clock
) -> tuple[EventRepository, SignupRepository, ReportRepository, DailyQuota, ContributionRepository]:
    if settings.repository_backend == "memory":
        events = sample_events(clock.now()) if settings.seed_sample_data else []
        return (
            InMemoryEventRepository(events),
            InMemorySignupRepository(),
            InMemoryReportRepository(),
            InMemoryDailyQuota(),
            InMemoryContributionRepository(),
        )

    from app.infrastructure.dynamodb import dynamodb_resource, ensure_table
    from app.infrastructure.dynamodb_contribution_repository import (
        DynamoDbContributionRepository,
    )
    from app.infrastructure.dynamodb_report_repository import (
        DynamoDbDailyQuota,
        DynamoDbReportRepository,
    )
    from app.infrastructure.dynamodb_repository import DynamoDbEventRepository
    from app.infrastructure.dynamodb_signup_repository import DynamoDbSignupRepository

    resource = dynamodb_resource(settings)
    if settings.auto_create_table:
        ensure_table(
            resource,
            settings.events_table_name,
            settings.signups_table_name,
            settings.reports_table_name,
            settings.contributions_table_name,
        )
    reports_table = resource.Table(settings.reports_table_name)
    return (
        DynamoDbEventRepository(resource.Table(settings.events_table_name)),
        DynamoDbSignupRepository(resource.Table(settings.signups_table_name)),
        DynamoDbReportRepository(reports_table),
        DynamoDbDailyQuota(reports_table, lambda: clock.now().timestamp()),
        DynamoDbContributionRepository(resource.Table(settings.contributions_table_name)),
    )


def build_photo_storage(settings: Settings) -> PhotoStorage:
    if settings.photo_storage == "s3":
        if not settings.photos_bucket:
            raise ValueError("PHOTO_STORAGE=s3 needs PHOTOS_BUCKET")
        import boto3

        from app.infrastructure.photo_storage import S3PhotoStorage

        return S3PhotoStorage(
            settings.photos_bucket, boto3.client("s3", region_name=settings.aws_region)
        )
    if settings.photo_storage == "local":
        from app.infrastructure.photo_storage import LocalPhotoStorage

        return LocalPhotoStorage(settings.photos_dir)
    return InMemoryPhotoStorage()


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


def build_place_search(settings: Settings) -> PlaceSearch:
    if settings.place_search == "mock":
        return MockPlaceSearch()
    if settings.place_search == "google":
        if not settings.google_places_api_key:
            logger.warning("PLACE_SEARCH=google needs GOOGLE_PLACES_API_KEY: place search is off")
            return UnavailablePlaceSearch()
        return GooglePlaceSearch(settings.google_places_api_key, settings.google_places_base_url)
    return UnavailablePlaceSearch()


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
    events, signups, reports, quota, contributions = build_repositories(settings, clock)
    return Container.build(
        events,
        signups,
        build_notifier(settings),
        build_token_verifier(settings),
        clock,
        UuidGenerator(),
        settings.site_url,
        build_account_directory(settings),
        reports=reports,
        photos=build_photo_storage(settings),
        photo_processor=PillowImageProcessor(),
        quota=quota,
        place_search=build_place_search(settings),
        photo_base_url=settings.photo_base_url.rstrip("/") + "/",
        serve_photos=settings.photo_storage != "s3",
        require_guest_confirmation=settings.require_guest_confirmation,
        contributions=contributions,
    )


def get_container(request: Request) -> Container:
    return request.app.state.container
