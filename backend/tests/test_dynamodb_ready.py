from unittest.mock import MagicMock, patch

import pytest
from botocore.exceptions import EndpointConnectionError

from app.infrastructure.dynamodb import ensure_table


def test_ensure_table_waits_for_dynamodb_to_start_listening():
    resource = MagicMock()
    resource.meta.client.list_tables.side_effect = [
        EndpointConnectionError(endpoint_url="http://localhost:8000"),
        {"TableNames": ["Events"]},
    ]
    with patch("app.infrastructure.dynamodb.time.sleep") as sleep:
        ensure_table(resource, "Events")
    sleep.assert_called_once()
    resource.create_table.assert_not_called()


def test_ensure_table_gives_up_eventually():
    resource = MagicMock()
    resource.meta.client.list_tables.side_effect = EndpointConnectionError(endpoint_url="x")
    with patch("app.infrastructure.dynamodb.time.sleep"), pytest.raises(EndpointConnectionError):
        ensure_table(resource, "Events")
