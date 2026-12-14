"""EventRepository backed by a DynamoDB table (real AWS or DynamoDB Local)."""

from typing import Any

from botocore.exceptions import ClientError

from app.domain import Event, EventStatus


def to_item(event: Event) -> dict[str, str]:
    item = {
        "event_id": event.event_id,
        "title": event.title,
        "description": event.description,
        "location": event.location,
        "date_time": event.date_time,
        "status": event.status.value,
        "created_at": event.created_at,
    }
    # Left out when unknown: events from before accounts never had these attributes.
    if event.organiser_id is not None:
        item["organiser_id"] = event.organiser_id
    if event.organiser_name is not None:
        item["organiser_name"] = event.organiser_name
    if event.report_id is not None:
        item["report_id"] = event.report_id
    if event.whatsapp_url is not None:
        item["whatsapp_url"] = event.whatsapp_url
    if event.place_id is not None:
        item["place_id"] = event.place_id
    return item


def from_item(item: dict[str, Any]) -> Event:
    return Event(
        event_id=item["event_id"],
        title=item["title"],
        description=item["description"],
        location=item["location"],
        date_time=item["date_time"],
        status=EventStatus(item.get("status", EventStatus.UPCOMING)),
        created_at=item.get("created_at", ""),
        organiser_id=item.get("organiser_id"),
        organiser_name=item.get("organiser_name"),
        report_id=item.get("report_id"),
        whatsapp_url=item.get("whatsapp_url"),
        place_id=item.get("place_id"),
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

    def list_for_organiser(self, organiser_id: str) -> list[Event]:
        # A filtered scan, like list_all: fine at this scale (see Docs/spec.md § 4).
        return [e for e in self.list_all() if e.organiser_id == organiser_id]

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

    def update_details(
        self,
        event_id: str,
        title: str,
        description: str,
        location: str,
        date_time: str,
        whatsapp_url: str | None,
        place_id: str | None,
    ) -> Event | None:
        sets = (
            "#title = :title, #description = :description,"
            " #location = :location, #date_time = :date_time"
        )
        names = {
            "#title": "title",
            "#description": "description",
            "#location": "location",
            "#date_time": "date_time",
        }
        values: dict[str, str] = {
            ":title": title,
            ":description": description,
            ":location": location,
            ":date_time": date_time,
        }
        removes: list[str] = []
        for attribute, value in (("whatsapp_url", whatsapp_url), ("place_id", place_id)):
            names[f"#{attribute}"] = attribute
            if value is not None:
                sets += f", #{attribute} = :{attribute}"
                values[f":{attribute}"] = value
            else:
                removes.append(f"#{attribute}")
        expression = f"SET {sets}"
        if removes:
            expression += " REMOVE " + ", ".join(removes)
        try:
            response = self._table.update_item(
                Key={"event_id": event_id},
                UpdateExpression=expression,
                ConditionExpression="attribute_exists(event_id)",
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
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

    def anonymise_organiser(self, event_id: str) -> Event | None:
        try:
            response = self._table.update_item(
                Key={"event_id": event_id},
                UpdateExpression="REMOVE organiser_id, organiser_name",
                ConditionExpression="attribute_exists(event_id)",
                ReturnValues="ALL_NEW",
            )
        except ClientError as error:
            if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return None
            raise
        return from_item(response["Attributes"])

    def clear_report(self, event_id: str) -> None:
        try:
            self._table.update_item(
                Key={"event_id": event_id},
                UpdateExpression="REMOVE report_id",
                ConditionExpression="attribute_exists(event_id)",
            )
        except ClientError as error:
            if error.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
