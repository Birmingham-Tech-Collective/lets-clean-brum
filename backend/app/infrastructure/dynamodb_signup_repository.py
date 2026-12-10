"""SignupRepository backed by a DynamoDB table (real AWS or DynamoDB Local).

Table `Signups`: partition key `event_id`, sort key `signup_id`, so one query lists an event's
sign-ups. Two global secondary indexes answer the other questions: `by_email` (a user's sign-ups,
and the duplicate check) and `by_token` (unsubscribe links).
"""

from typing import Any

from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

from app.domain import Signup, signup_id_for

BY_EMAIL = "by_email"
BY_TOKEN = "by_token"


def to_item(signup: Signup) -> dict[str, Any]:
    item: dict[str, Any] = {
        "event_id": signup.event_id,
        "signup_id": signup.signup_id,
        "name": signup.name,
        "email": signup.email,
        "created_at": signup.created_at,
        "unsubscribe_token": signup.unsubscribe_token,
    }
    if signup.user_id is not None:
        item["user_id"] = signup.user_id
    if signup.reminded_on is not None:
        item["reminded_on"] = signup.reminded_on
    item["confirmed"] = signup.confirmed
    if signup.expires_at is not None:
        item["expires_at"] = signup.expires_at
    if signup.confirmation_sent_at is not None:
        item["confirmation_sent_at"] = signup.confirmation_sent_at
    return item


def from_item(item: dict[str, Any]) -> Signup:
    return Signup(
        signup_id=item["signup_id"],
        event_id=item["event_id"],
        name=item["name"],
        email=item["email"],
        user_id=item.get("user_id"),
        created_at=item.get("created_at", ""),
        unsubscribe_token=item["unsubscribe_token"],
        reminded_on=item.get("reminded_on"),
        confirmed=bool(item.get("confirmed", True)),
        expires_at=int(item["expires_at"]) if "expires_at" in item else None,
        confirmation_sent_at=item.get("confirmation_sent_at"),
    )


class DynamoDbSignupRepository:
    def __init__(self, table: Any) -> None:
        """`table` is a boto3 DynamoDB Table resource."""
        self._table = table

    def add(self, signup: Signup) -> None:
        self._table.put_item(Item=to_item(signup))

    def create(self, signup: Signup) -> bool:
        try:
            self._table.put_item(
                Item=to_item(signup), ConditionExpression="attribute_not_exists(signup_id)"
            )
        except ClientError as error:
            if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise
        return True

    def list_for_event(self, event_id: str) -> list[Signup]:
        items = self._query(KeyConditionExpression=Key("event_id").eq(event_id))
        return sorted((from_item(i) for i in items), key=lambda s: (s.created_at, s.signup_id))

    def find(self, event_id: str, email: str) -> Signup | None:
        key = {"event_id": event_id, "signup_id": signup_id_for(event_id, email)}
        item = self._table.get_item(Key=key).get("Item")
        return from_item(item) if item else None

    def get_by_token(self, token: str) -> Signup | None:
        items = self._query(
            IndexName=BY_TOKEN, KeyConditionExpression=Key("unsubscribe_token").eq(token)
        )
        return from_item(items[0]) if items else None

    def list_for_email(self, email: str) -> list[Signup]:
        items = self._query(IndexName=BY_EMAIL, KeyConditionExpression=Key("email").eq(email))
        return [from_item(i) for i in items]

    def list_for_user(self, user_id: str) -> list[Signup]:
        # A filtered scan: there's no index on user_id because only account deletion asks, which
        # is rare and fine at community scale (see Docs/spec.md § 4). It finds sign-ups made under
        # an email address the account has since changed, which by_email can't.
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {"FilterExpression": Attr("user_id").eq(user_id)}
        while True:
            page = self._table.scan(**kwargs)
            items.extend(page.get("Items", []))
            if "LastEvaluatedKey" not in page:
                break
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
        return [from_item(i) for i in items]

    def confirm(
        self, event_id: str, signup_id: str, expires_at: int | None = None
    ) -> Signup | None:
        values: dict[str, Any] = {":yes": True}
        expression = "SET confirmed = :yes REMOVE expires_at"
        if expires_at is not None:
            expression = "SET confirmed = :yes, expires_at = :expires"
            values[":expires"] = expires_at
        try:
            response = self._table.update_item(
                Key={"event_id": event_id, "signup_id": signup_id},
                UpdateExpression=expression,
                ConditionExpression="attribute_exists(event_id)",
                ExpressionAttributeValues=values,
                ReturnValues="ALL_NEW",
            )
        except ClientError as error:
            if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return None
            raise
        return from_item(response["Attributes"])

    def set_expiry(self, event_id: str, signup_id: str, expires_at: int) -> None:
        self._conditional_update(
            event_id, signup_id, "SET expires_at = :expires", {":expires": expires_at}
        )

    def mark_confirmation_sent(self, event_id: str, signup_id: str, at: str) -> None:
        self._conditional_update(event_id, signup_id, "SET confirmation_sent_at = :at", {":at": at})

    def claim_reminder(self, event_id: str, signup_id: str, day: str) -> bool:
        # One conditional write decides the winner, even between overlapping runs. The
        # attribute_exists part stops it re-creating a sign-up that was just unsubscribed.
        return self._conditional_update(
            event_id,
            signup_id,
            "SET reminded_on = :day",
            {":day": day},
            "attribute_exists(event_id) AND "
            "(attribute_not_exists(reminded_on) OR reminded_on <> :day)",
        )

    def release_reminder(self, event_id: str, signup_id: str, day: str) -> None:
        self._conditional_update(
            event_id, signup_id, "REMOVE reminded_on", {":day": day}, "reminded_on = :day"
        )

    def delete_for_event(self, event_id: str) -> None:
        keys = self._query(
            KeyConditionExpression=Key("event_id").eq(event_id),
            ProjectionExpression="event_id, signup_id",
        )
        with self._table.batch_writer() as batch:  # retries unprocessed items itself
            for key in keys:
                batch.delete_item(Key={"event_id": key["event_id"], "signup_id": key["signup_id"]})

    def _conditional_update(
        self,
        event_id: str,
        signup_id: str,
        expression: str,
        values: dict[str, Any],
        condition: str = "attribute_exists(event_id)",
    ) -> bool:
        """Returns False when the condition fails (e.g. the sign-up was just deleted)."""
        try:
            self._table.update_item(
                Key={"event_id": event_id, "signup_id": signup_id},
                UpdateExpression=expression,
                ConditionExpression=condition,
                ExpressionAttributeValues=values,
            )
        except ClientError as error:
            if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise
        return True

    def delete(self, event_id: str, signup_id: str) -> bool:
        response = self._table.delete_item(
            Key={"event_id": event_id, "signup_id": signup_id}, ReturnValues="ALL_OLD"
        )
        return "Attributes" in response

    def _query(self, **kwargs: Any) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        while True:
            page = self._table.query(**kwargs)
            items.extend(page.get("Items", []))
            if "LastEvaluatedKey" not in page:
                return items
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
