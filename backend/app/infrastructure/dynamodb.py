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


def ensure_table(resource: Any, table_name: str) -> None:
    """Create the table if it doesn't exist. Local development only: Terraform owns it in AWS."""
    existing = _list_tables_when_ready(resource)
    if table_name in existing:
        return
    table = resource.create_table(
        TableName=table_name,
        KeySchema=[{"AttributeName": "event_id", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "event_id", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )
    table.wait_until_exists()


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
