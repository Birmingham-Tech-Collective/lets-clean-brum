"""ReportRepository backed by a DynamoDB table (real AWS or DynamoDB Local).

Table `Reports`: partition key `report_id`. A global secondary index, `by_reporter` (partition key
`reporter_id`, sort key `created_at`), answers "my reports" and "how many has this person posted
today". Anonymising a report removes `reporter_id`, which drops it from the index.

The same table also holds the daily photo-upload counters (`quota#<user>#<day>` items, see
DynamoDbDailyQuota). They carry `expires_at`, so they vanish if the table's TTL is on, and the
listing scan skips them.
"""

from typing import Any

from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

from app.domain import Photo, Report, ReportStatus

BY_REPORTER = "by_reporter"
QUOTA_PREFIX = "quota#"


def to_item(report: Report) -> dict[str, Any]:
    item: dict[str, Any] = {
        "report_id": report.report_id,
        "title": report.title,
        "description": report.description,
        "location": report.location,
        "status": report.status.value,
        "created_at": report.created_at,
        "hidden": report.hidden,
        "photos": [{"photo_id": p.photo_id, "key": p.key} for p in report.photos],
    }
    if report.reporter_id is not None:
        item["reporter_id"] = report.reporter_id
    if report.reporter_name is not None:
        item["reporter_name"] = report.reporter_name
    if report.event_id is not None:
        item["event_id"] = report.event_id
    if report.place_id is not None:
        item["place_id"] = report.place_id
    if report.after_photos:
        item["after_photos"] = [{"photo_id": p.photo_id, "key": p.key} for p in report.after_photos]
    if report.resolved_at is not None:
        item["resolved_at"] = report.resolved_at
    if report.resolution_note is not None:
        item["resolution_note"] = report.resolution_note
    return item


def from_item(item: dict[str, Any]) -> Report:
    return Report(
        report_id=item["report_id"],
        title=item["title"],
        description=item["description"],
        location=item["location"],
        status=ReportStatus(item.get("status", ReportStatus.OPEN)),
        created_at=item.get("created_at", ""),
        photos=tuple(Photo(p["photo_id"], p["key"]) for p in item.get("photos", [])),
        hidden=bool(item.get("hidden", False)),
        reporter_id=item.get("reporter_id"),
        reporter_name=item.get("reporter_name"),
        event_id=item.get("event_id"),
        place_id=item.get("place_id"),
        after_photos=tuple(Photo(p["photo_id"], p["key"]) for p in item.get("after_photos", [])),
        resolved_at=item.get("resolved_at"),
        resolution_note=item.get("resolution_note"),
    )


def _is_counter(report_id: str) -> bool:
    """The table also holds upload counters; they are never reports."""
    return report_id.startswith(QUOTA_PREFIX)


def _conditional(update: Any) -> Report | None:
    """Run an update_item call that must only touch an existing item (or one in a given state);
    None if the condition fails."""
    try:
        response = update()
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return None
        raise
    return from_item(response["Attributes"])


class DynamoDbReportRepository:
    def __init__(self, table: Any) -> None:
        """`table` is a boto3 DynamoDB Table resource."""
        self._table = table

    def add(self, report: Report) -> None:
        self._table.put_item(Item=to_item(report))

    def get(self, report_id: str) -> Report | None:
        if _is_counter(report_id):
            return None
        item = self._table.get_item(Key={"report_id": report_id}).get("Item")
        return from_item(item) if item else None

    def list_all(self) -> list[Report]:
        # A scan, like the events table: fine at community scale (see Docs/spec.md § 4).
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {"FilterExpression": ~Attr("report_id").begins_with(QUOTA_PREFIX)}
        while True:
            page = self._table.scan(**kwargs)
            items.extend(page.get("Items", []))
            if "LastEvaluatedKey" not in page:
                break
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
        return [from_item(item) for item in items]

    def _query_reporter(self, condition: Any, **extra: Any) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {"IndexName": BY_REPORTER, "KeyConditionExpression": condition}
        kwargs.update(extra)
        while True:
            page = self._table.query(**kwargs)
            items.extend(page.get("Items", []))
            if "LastEvaluatedKey" not in page:
                return items
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    def list_for_reporter(self, reporter_id: str) -> list[Report]:
        items = self._query_reporter(Key("reporter_id").eq(reporter_id), ScanIndexForward=False)
        return [from_item(item) for item in items]

    def update_details(
        self, report_id: str, title: str, description: str, location: str, place_id: str | None
    ) -> Report | None:
        if _is_counter(report_id):
            return None
        sets = "#title = :title, #description = :description, #location = :location"
        names = {"#title": "title", "#description": "description", "#location": "location"}
        values: dict[str, str] = {
            ":title": title,
            ":description": description,
            ":location": location,
        }
        names["#place_id"] = "place_id"
        if place_id is not None:
            sets += ", #place_id = :place_id"
            values[":place_id"] = place_id
            expression = f"SET {sets}"
        else:
            expression = f"SET {sets} REMOVE #place_id"
        return _conditional(
            lambda: self._table.update_item(
                Key={"report_id": report_id},
                UpdateExpression=expression,
                ConditionExpression="attribute_exists(report_id)",
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
                ReturnValues="ALL_NEW",
            )
        )

    def update_moderation(
        self,
        before: Report,
        hidden: bool | None = None,
        status: ReportStatus | None = None,
    ) -> Report | None:
        if _is_counter(before.report_id):
            return None
        names = {"#status": "status", "#hidden": "hidden"}
        values: dict[str, Any] = {":was_status": before.status.value, ":was_hidden": before.hidden}
        # Only the attributes asked for are written, and only if nobody else got there first.
        condition = (
            "attribute_exists(report_id) AND #status = :was_status"
            " AND (attribute_not_exists(#hidden) OR #hidden = :was_hidden)"
        )
        if before.event_id is None:
            condition += " AND attribute_not_exists(event_id)"
        else:
            condition += " AND event_id = :was_event"
            values[":was_event"] = before.event_id
        sets: list[str] = []
        removes: list[str] = []
        if hidden is not None:
            sets.append("#hidden = :hidden")
            values[":hidden"] = hidden
        if status is not None:
            sets.append("#status = :status")
            values[":status"] = status.value
            if status is ReportStatus.OPEN:
                removes.append("event_id")
        expression = "SET " + ", ".join(sets) if sets else ""
        if removes:
            expression += " REMOVE " + ", ".join(removes)
        if not expression:
            return before
        return _conditional(
            lambda: self._table.update_item(
                Key={"report_id": before.report_id},
                UpdateExpression=expression.strip(),
                ConditionExpression=condition,
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
                ReturnValues="ALL_NEW",
            )
        )

    def set_photos(self, report_id: str, photos: tuple[Photo, ...]) -> Report | None:
        if _is_counter(report_id):
            return None
        return _conditional(
            lambda: self._table.update_item(
                Key={"report_id": report_id},
                UpdateExpression="SET photos = :photos",
                ConditionExpression="attribute_exists(report_id)",
                ExpressionAttributeValues={
                    ":photos": [{"photo_id": p.photo_id, "key": p.key} for p in photos]
                },
                ReturnValues="ALL_NEW",
            )
        )

    def set_after_photos(self, report_id: str, photos: tuple[Photo, ...]) -> Report | None:
        if _is_counter(report_id):
            return None
        if not photos:
            expression, values = "REMOVE after_photos", None
        else:
            expression = "SET after_photos = :photos"
            values = {":photos": [{"photo_id": p.photo_id, "key": p.key} for p in photos]}
        kwargs: dict[str, Any] = {
            "Key": {"report_id": report_id},
            "UpdateExpression": expression,
            "ConditionExpression": "attribute_exists(report_id)",
            "ReturnValues": "ALL_NEW",
        }
        if values is not None:
            kwargs["ExpressionAttributeValues"] = values
        return _conditional(lambda: self._table.update_item(**kwargs))

    def set_resolution(
        self,
        before: Report,
        status: ReportStatus,
        after_photos: tuple[Photo, ...],
        note: str | None,
        resolved_at: str | None,
    ) -> Report | None:
        if _is_counter(before.report_id):
            return None
        names = {"#status": "status"}
        values: dict[str, Any] = {":status": status.value, ":was_status": before.status.value}
        condition = "attribute_exists(report_id) AND #status = :was_status"
        if before.event_id is None:
            condition += " AND attribute_not_exists(event_id)"
        else:
            condition += " AND event_id = :was_event"
            values[":was_event"] = before.event_id
        sets = ["#status = :status"]
        removes = ["event_id"]
        if after_photos:
            sets.append("after_photos = :after")
            values[":after"] = [{"photo_id": p.photo_id, "key": p.key} for p in after_photos]
            sets.append("resolved_at = :at")
            values[":at"] = resolved_at
            if note:
                sets.append("resolution_note = :note")
                values[":note"] = note
            else:
                removes.append("resolution_note")
        else:
            removes += ["after_photos", "resolved_at", "resolution_note"]
        expression = "SET " + ", ".join(sets) + " REMOVE " + ", ".join(removes)
        return _conditional(
            lambda: self._table.update_item(
                Key={"report_id": before.report_id},
                UpdateExpression=expression,
                ConditionExpression=condition,
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
                ReturnValues="ALL_NEW",
            )
        )

    def delete(self, report_id: str) -> bool:
        if _is_counter(report_id):
            return False
        response = self._table.delete_item(Key={"report_id": report_id}, ReturnValues="ALL_OLD")
        return "Attributes" in response

    def claim_for_event(self, report_id: str, event_id: str) -> bool:
        if _is_counter(report_id):
            return False
        claimed = _conditional(
            lambda: self._table.update_item(
                Key={"report_id": report_id},
                UpdateExpression="SET #status = :planned, event_id = :event_id",
                ConditionExpression=(
                    "#status = :open AND (attribute_not_exists(#hidden) OR #hidden = :no)"
                ),
                ExpressionAttributeNames={"#status": "status", "#hidden": "hidden"},
                ExpressionAttributeValues={
                    ":planned": ReportStatus.PLANNED.value,
                    ":open": ReportStatus.OPEN.value,
                    ":no": False,
                    ":event_id": event_id,
                },
                ReturnValues="ALL_NEW",
            )
        )
        return claimed is not None

    def update_link(self, report_id: str, event_id: str, status: ReportStatus) -> Report | None:
        if _is_counter(report_id):
            return None
        expression = "SET #status = :status"
        if status is ReportStatus.OPEN:
            expression += " REMOVE event_id"
        return _conditional(
            lambda: self._table.update_item(
                Key={"report_id": report_id},
                UpdateExpression=expression,
                ConditionExpression="event_id = :event_id",
                ExpressionAttributeNames={"#status": "status"},
                ExpressionAttributeValues={":status": status.value, ":event_id": event_id},
                ReturnValues="ALL_NEW",
            )
        )

    def anonymise_reporter(self, report_id: str) -> Report | None:
        if _is_counter(report_id):
            return None
        return _conditional(
            lambda: self._table.update_item(
                Key={"report_id": report_id},
                UpdateExpression="REMOVE reporter_id, reporter_name",
                ConditionExpression="attribute_exists(report_id)",
                ReturnValues="ALL_NEW",
            )
        )


class DynamoDbDailyQuota:
    """A counter per person per kind of thing per UTC day (`day` is e.g. `photos#2027-01-04`),
    bumped with one conditional write so simultaneous requests can't squeeze past the limit. The
    day is part of the key, so a new day simply starts a new counter; `expires_at` lets
    DynamoDB's TTL (which Terraform must enable on the table) sweep the old ones up."""

    KEEP_SECONDS = 3 * 24 * 3600

    def __init__(self, table: Any, now: Any) -> None:
        """`now` returns the current time as a Unix timestamp."""
        self._table = table
        self._now = now

    def try_consume(self, user_id: str, day: str, limit: int) -> bool:
        try:
            self._table.update_item(
                Key={"report_id": f"{QUOTA_PREFIX}{user_id}#{day}"},
                UpdateExpression="ADD #uses :one SET expires_at = :expires",
                ConditionExpression="attribute_not_exists(#uses) OR #uses < :limit",
                ExpressionAttributeNames={"#uses": "uses"},
                ExpressionAttributeValues={
                    ":one": 1,
                    ":limit": limit,
                    ":expires": int(self._now()) + self.KEEP_SECONDS,
                },
            )
        except ClientError as error:
            if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise
        return True
