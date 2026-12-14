"""ContributionRepository backed by a DynamoDB table (real AWS or DynamoDB Local).

Table `Contributions`: partition key `user_id`, sort key `item` (`event#<id>` or `report#<id>`),
so one query lists a person's credits. The `by_item` index (partition key `item`, keys only)
finds everyone credited for a clean-up or report, to take the credits back.
"""

from typing import Any

from boto3.dynamodb.conditions import Key

from app.domain import Contribution, ContributionKind

BY_ITEM = "by_item"


def to_item(contribution: Contribution) -> dict[str, Any]:
    return {
        "user_id": contribution.user_id,
        "item": contribution.item,
        "kind": contribution.kind.value,
        "credited_at": contribution.credited_at,
    }


def from_item(item: dict[str, Any]) -> Contribution:
    return Contribution(
        user_id=item["user_id"],
        item=item["item"],
        kind=ContributionKind(item["kind"]),
        credited_at=item.get("credited_at", ""),
    )


class DynamoDbContributionRepository:
    def __init__(self, table: Any) -> None:
        """`table` is a boto3 DynamoDB Table resource."""
        self._table = table

    def credit(self, contribution: Contribution) -> None:
        self._table.put_item(Item=to_item(contribution))

    def withdraw(self, item: str) -> None:
        # The index is eventually consistent: a credit written a moment ago might not be in it
        # yet. Withdrawing follows a person undoing something they did a while before, so that
        # window is not a practical worry.
        keys = self._query(IndexName=BY_ITEM, KeyConditionExpression=Key("item").eq(item))
        self._delete(keys)

    def for_user(self, user_id: str) -> list[Contribution]:
        items = self._query(KeyConditionExpression=Key("user_id").eq(user_id))
        return [from_item(i) for i in items]

    def delete_user(self, user_id: str) -> None:
        keys = self._query(
            KeyConditionExpression=Key("user_id").eq(user_id),
            ProjectionExpression="user_id, #item",
            ExpressionAttributeNames={"#item": "item"},
        )
        self._delete(keys)

    def _delete(self, keys: list[dict[str, Any]]) -> None:
        with self._table.batch_writer() as batch:  # retries unprocessed items itself
            for key in keys:
                batch.delete_item(Key={"user_id": key["user_id"], "item": key["item"]})

    def _query(self, **kwargs: Any) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        while True:
            page = self._table.query(**kwargs)
            items.extend(page.get("Items", []))
            if "LastEvaluatedKey" not in page:
                return items
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
