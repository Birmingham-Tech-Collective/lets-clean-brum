"""EventRepository backed by a DynamoDB table (real AWS or DynamoDB Local)."""

from typing import Any

from botocore.exceptions import ClientError

from app.domain import Event, EventStatus


def to_item(event: Event) -> dict[str, str]:
    return {
        "event_id": event.event_id,
        "title": event.title,
        "description": event.description,
        "location": event.location,
        "date_time": event.date_time,
        "status": event.status.value,
        "created_at": event.created_at,
    }


def from_item(item: dict[str, Any]) -> Event:
    return Event(
        event_id=item["event_id"],
        title=item["title"],
        description=item["description"],
        location=item["location"],
        date_time=item["date_time"],
        status=EventStatus(item.get("status", EventStatus.UPCOMING)),
        created_at=item.get("created_at", ""),
    )


class DynamoDbEventRepository:
    def __init__(self, table: Any) -> None:
        """`table` is a boto3 DynamoDB Table resource."""
        self._table = table

    def add(self, event: Event) -> None:
        self._table.put_item(Item=to_item(event))

    def get(self, event_id: str) -> Event | None:
        item = self._table.get_item(Key={"event_id": event_id}).get("Item")
        return from_item(item) if item else None

    def list_all(self) -> list[Event]:
        # A scan reads the whole table. Fine at community scale; see Docs/spec.md § 4.
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {}
        while True:
            page = self._table.scan(**kwargs)
            items.extend(page.get("Items", []))
            if "LastEvaluatedKey" not in page:
                break
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
        return [from_item(item) for item in items]

    def update_status(self, event_id: str, status: EventStatus) -> Event | None:
        # The condition stops an update from re-creating an event that was just deleted.
        try:
            response = self._table.update_item(
                Key={"event_id": event_id},
                UpdateExpression="SET #status = :status",
                ConditionExpression="attribute_exists(event_id)",
                ExpressionAttributeNames={"#status": "status"},
                ExpressionAttributeValues={":status": status.value},
                ReturnValues="ALL_NEW",
            )
        except ClientError as error:
            if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return None
            raise
        return from_item(response["Attributes"])

    def delete(self, event_id: str) -> bool:
        response = self._table.delete_item(Key={"event_id": event_id}, ReturnValues="ALL_OLD")
        return "Attributes" in response
