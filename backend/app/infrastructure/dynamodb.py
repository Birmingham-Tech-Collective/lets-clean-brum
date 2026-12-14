"""boto3 wiring for DynamoDB, plus a helper that creates the table for local development."""

import time
from typing import Any

import boto3
from botocore.exceptions import EndpointConnectionError

from app.config import Settings


def dynamodb_resource(settings: Settings) -> Any:
    kwargs: dict[str, Any] = {"region_name": settings.aws_region}
    if settings.dynamodb_endpoint:
        # DynamoDB Local accepts any credentials; real AWS uses the normal credential chain.
        kwargs.update(
            endpoint_url=settings.dynamodb_endpoint,
            aws_access_key_id="local",
            aws_secret_access_key="local",
        )
    return boto3.resource("dynamodb", **kwargs)


def ensure_table(
    resource: Any,
    table_name: str,
    signups_table_name: str | None = None,
    reports_table_name: str | None = None,
    contributions_table_name: str | None = None,
) -> None:
    """Create the events table (and the signups, reports and contributions tables, if names are
    given) when they don't exist. Local development only: Terraform owns them in AWS."""
    existing = _list_tables_when_ready(resource)
    if table_name not in existing:
        table = resource.create_table(
            TableName=table_name,
            KeySchema=[{"AttributeName": "event_id", "KeyType": "HASH"}],
            AttributeDefinitions=[{"AttributeName": "event_id", "AttributeType": "S"}],
            BillingMode="PAY_PER_REQUEST",
        )
        table.wait_until_exists()
    if signups_table_name is not None and signups_table_name not in existing:
        signups = resource.create_table(
            TableName=signups_table_name,
            KeySchema=[
                {"AttributeName": "event_id", "KeyType": "HASH"},
                {"AttributeName": "signup_id", "KeyType": "RANGE"},
            ],
            AttributeDefinitions=[
                {"AttributeName": "event_id", "AttributeType": "S"},
                {"AttributeName": "signup_id", "AttributeType": "S"},
                {"AttributeName": "email", "AttributeType": "S"},
                {"AttributeName": "unsubscribe_token", "AttributeType": "S"},
            ],
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "by_email",
                    "KeySchema": [{"AttributeName": "email", "KeyType": "HASH"}],
                    "Projection": {"ProjectionType": "ALL"},
                },
                {
                    "IndexName": "by_token",
                    "KeySchema": [{"AttributeName": "unsubscribe_token", "KeyType": "HASH"}],
                    "Projection": {"ProjectionType": "ALL"},
                },
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        signups.wait_until_exists()
        # Unconfirmed sign-ups carry an expires_at time and DynamoDB deletes them after it.
        resource.meta.client.update_time_to_live(
            TableName=signups_table_name,
            TimeToLiveSpecification={"Enabled": True, "AttributeName": "expires_at"},
        )
    if reports_table_name is not None and reports_table_name not in existing:
        reports = resource.create_table(
            TableName=reports_table_name,
            KeySchema=[{"AttributeName": "report_id", "KeyType": "HASH"}],
            AttributeDefinitions=[
                {"AttributeName": "report_id", "AttributeType": "S"},
                {"AttributeName": "reporter_id", "AttributeType": "S"},
                {"AttributeName": "created_at", "AttributeType": "S"},
            ],
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "by_reporter",
                    "KeySchema": [
                        {"AttributeName": "reporter_id", "KeyType": "HASH"},
                        {"AttributeName": "created_at", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                }
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        reports.wait_until_exists()
        # Only the daily photo-upload counters carry expires_at; DynamoDB sweeps them up.
        resource.meta.client.update_time_to_live(
            TableName=reports_table_name,
            TimeToLiveSpecification={"Enabled": True, "AttributeName": "expires_at"},
        )

    if contributions_table_name is not None and contributions_table_name not in existing:
        contributions = resource.create_table(
            TableName=contributions_table_name,
            KeySchema=[
                {"AttributeName": "user_id", "KeyType": "HASH"},
                {"AttributeName": "item", "KeyType": "RANGE"},
            ],
            AttributeDefinitions=[
                {"AttributeName": "user_id", "AttributeType": "S"},
                {"AttributeName": "item", "AttributeType": "S"},
            ],
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "by_item",
                    "KeySchema": [{"AttributeName": "item", "KeyType": "HASH"}],
                    "Projection": {"ProjectionType": "KEYS_ONLY"},
                }
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        contributions.wait_until_exists()


def _list_tables_when_ready(resource: Any, attempts: int = 10, delay: float = 1.0) -> list[str]:
    """DynamoDB Local can take a moment to start listening after its container starts."""
    for attempt in range(1, attempts + 1):
        try:
            return resource.meta.client.list_tables()["TableNames"]
        except EndpointConnectionError:
            if attempt == attempts:
                raise
            time.sleep(delay)
    raise AssertionError("unreachable")
