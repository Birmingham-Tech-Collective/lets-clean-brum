"""SignupRepository backed by a DynamoDB table (real AWS or DynamoDB Local).

Table `Signups`: partition key `event_id`, sort key `signup_id`, so one query lists an event's
sign-ups. Two global secondary indexes answer the other questions: `by_email` (a user's sign-ups,
and the duplicate check) and `by_token` (unsubscribe links).
"""

from typing import Any

from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

from app.domain import Signup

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
    )


class DynamoDbSignupRepository:
    def __init__(self, table: Any) -> None:
        """`table` is a boto3 DynamoDB Table resource."""
        self._table = table

    def add(self, signup: Signup) -> None:
        self._table.put_item(Item=to_item(signup))

    def list_for_event(self, event_id: str) -> list[Signup]:
        items = self._query(KeyConditionExpression=Key("event_id").eq(event_id))
        return sorted((from_item(i) for i in items), key=lambda s: (s.created_at, s.signup_id))

    def find(self, event_id: str, email: str) -> Signup | None:
        items = self._query(
            IndexName=BY_EMAIL,
            KeyConditionExpression=Key("email").eq(email),
            FilterExpression=Attr("event_id").eq(event_id),
        )
        return from_item(items[0]) if items else None

    def get_by_token(self, token: str) -> Signup | None:
        items = self._query(
            IndexName=BY_TOKEN, KeyConditionExpression=Key("unsubscribe_token").eq(token)
        )
        return from_item(items[0]) if items else None

    def list_for_email(self, email: str) -> list[Signup]:
        items = self._query(IndexName=BY_EMAIL, KeyConditionExpression=Key("email").eq(email))
        return [from_item(i) for i in items]

    def mark_reminded(self, event_id: str, signup_id: str, day: str) -> None:
        # The condition stops this re-creating a sign-up that was just unsubscribed.
        try:
            self._table.update_item(
                Key={"event_id": event_id, "signup_id": signup_id},
                UpdateExpression="SET reminded_on = :day",
                ConditionExpression="attribute_exists(event_id)",
                ExpressionAttributeValues={":day": day},
            )
        except ClientError as error:
            if error.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise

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
