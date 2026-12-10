"""Deleting your account: sign-ups, organised clean-ups, and the sign-in itself."""

import boto3
import pytest
from botocore.exceptions import ClientError
from botocore.stub import Stubber

from app.domain import EventStatus, Principal
from app.infrastructure.auth import CognitoAccountDirectory
from tests.fakes import MODERATOR, ORGANISER, OTHER_USER, auth

GUEST = {"name": "Gail Guest", "email": "gail@example.org"}


def post_event(client, valid_body, headers, **overrides):
    return client.post("/events", json={**valid_body, **overrides}, headers=headers).json()


def join(client, headers, event_id):
    return client.post(f"/events/{event_id}/signups", json={}, headers=headers)


def join_guest(client, signups, event_id):
    client.post(f"/events/{event_id}/signups", json=GUEST)
    token = signups.find(event_id, GUEST["email"]).unsubscribe_token
    client.post("/signups/confirm", json={"token": token})


def delete_me(client, headers):
    return client.delete("/me", headers=headers)


def test_it_needs_a_sign_in(client):
    assert delete_me(client, {}).status_code == 401


def test_it_removes_the_users_signups_and_their_sign_in(client, valid_body, organiser, accounts):
    event = post_event(client, valid_body, organiser)
    other = auth(OTHER_USER)
    join(client, other, event["event_id"])
    join(client, auth(MODERATOR), event["event_id"])

    assert delete_me(client, other).status_code == 204

    assert accounts.deleted == [OTHER_USER.user_id]
    names = [
        a["name"]
        for a in client.get(f"/events/{event['event_id']}/signups", headers=organiser).json()
    ]
    assert names == [MODERATOR.name]
    assert client.get("/me/signups", headers=other).json() == []


def test_it_finds_signups_made_under_an_older_email_by_account_id(
    client, valid_body, organiser, signups, repository
):
    event = post_event(client, valid_body, organiser)
    join(client, auth(OTHER_USER), event["event_id"])
    changed = Principal(OTHER_USER.user_id, "new-address@example.org", OTHER_USER.name)

    assert delete_me(client, auth(changed)).status_code == 204

    assert signups.list_for_event(event["event_id"]) == []


def test_upcoming_events_are_cancelled_with_the_normal_email_and_anonymised(
    client, valid_body, organiser, notifier, accounts, repository, signups
):
    event = post_event(client, valid_body, organiser)
    event_id = event["event_id"]
    join(client, auth(OTHER_USER), event_id)
    join_guest(client, signups, event_id)
    notifier.sent.clear()

    assert delete_me(client, organiser).status_code == 204

    stored = repository.get(event_id)
    assert stored.status is EventStatus.CANCELLED
    assert stored.organiser_id is None
    assert stored.organiser_name is None
    assert sorted(e.to for e in notifier.sent) == sorted([OTHER_USER.email, GUEST["email"]])
    assert all(e.subject.startswith("Cancelled:") for e in notifier.sent)
    assert all("the organiser closed their account" in e.text for e in notifier.sent)
    assert all("Olivia" not in e.text for e in notifier.sent)
    assert accounts.deleted == [ORGANISER.user_id]
    public = client.get(f"/events/{event_id}").json()
    assert public["organiser_name"] is None
    assert public["status"] == "cancelled"


def test_the_organiser_isnt_emailed_about_their_own_cancellation(
    client, valid_body, organiser, notifier
):
    event = post_event(client, valid_body, organiser)
    join(client, organiser, event["event_id"])
    notifier.sent.clear()

    delete_me(client, organiser)

    assert notifier.sent == []


def test_past_and_cancelled_events_are_anonymised_but_not_emailed_about(
    client, valid_body, organiser, moderator, notifier, repository, signups
):
    done = post_event(client, valid_body, organiser)
    cancelled = post_event(client, valid_body, organiser)
    client.patch(f"/events/{done['event_id']}", json={"status": "completed"}, headers=moderator)
    client.patch(
        f"/events/{cancelled['event_id']}", json={"status": "cancelled"}, headers=organiser
    )
    notifier.sent.clear()

    delete_me(client, organiser)

    assert repository.get(done["event_id"]).status is EventStatus.COMPLETED
    assert repository.get(done["event_id"]).organiser_id is None
    assert repository.get(cancelled["event_id"]).organiser_name is None
    assert notifier.sent == []


def test_other_peoples_events_are_left_alone(client, valid_body, organiser, repository):
    mine = post_event(client, valid_body, auth(OTHER_USER))
    theirs = post_event(client, valid_body, organiser)

    delete_me(client, auth(OTHER_USER))

    assert repository.get(mine["event_id"]).organiser_id is None
    assert repository.get(theirs["event_id"]).organiser_id == ORGANISER.user_id
    assert repository.get(theirs["event_id"]).status is EventStatus.UPCOMING


def test_it_can_be_repeated(client, valid_body, organiser, notifier, accounts):
    event = post_event(client, valid_body, organiser)
    join(client, auth(OTHER_USER), event["event_id"])
    notifier.sent.clear()

    assert delete_me(client, organiser).status_code == 204
    assert delete_me(client, organiser).status_code == 204

    assert len(notifier.sent) == 1  # attendees are told once
    assert accounts.deleted == [ORGANISER.user_id]


def test_a_failed_account_deletion_can_be_retried(
    client, container, valid_body, organiser, repository, accounts, monkeypatch
):
    """The sign-in is removed last, so the person can still sign in to try again."""
    event = post_event(client, valid_body, organiser)
    real = accounts.delete_user
    calls = []

    def flaky(username):
        calls.append(username)
        if len(calls) == 1:
            raise RuntimeError("Cognito is down")
        real(username)

    monkeypatch.setattr(accounts, "delete_user", flaky)
    with pytest.raises(RuntimeError):
        container.delete_account.execute(ORGANISER)
    assert repository.get(event["event_id"]).organiser_id is None  # data was already handled

    assert delete_me(client, organiser).status_code == 204
    assert accounts.deleted == [ORGANISER.user_id]


def test_the_cognito_username_is_what_gets_deleted(container, accounts):
    container.delete_account.execute(
        Principal("sub-1", "a@example.org", "Ann", username="google_9")
    )
    assert accounts.deleted == ["google_9"]


# --- the Cognito adapter ------------------------------------------------------------------


POOL = "eu-west-2_pool"


@pytest.fixture
def cognito():
    client = boto3.client(
        "cognito-idp",
        region_name="eu-west-2",
        aws_access_key_id="testing",
        aws_secret_access_key="testing",
    )
    with Stubber(client) as stubber:
        yield client, stubber


def test_cognito_directory_deletes_the_user(cognito):
    client, stubber = cognito
    stubber.add_response("admin_delete_user", {}, {"UserPoolId": POOL, "Username": "olivia"})

    CognitoAccountDirectory("eu-west-2", POOL, client).delete_user("olivia")

    stubber.assert_no_pending_responses()


def test_cognito_directory_treats_a_missing_user_as_success(cognito):
    client, stubber = cognito
    stubber.add_client_error("admin_delete_user", service_error_code="UserNotFoundException")

    CognitoAccountDirectory("eu-west-2", POOL, client).delete_user("olivia")

    stubber.assert_no_pending_responses()


def test_cognito_directory_passes_other_errors_on(cognito):
    client, stubber = cognito
    stubber.add_client_error("admin_delete_user", service_error_code="NotAuthorizedException")

    with pytest.raises(ClientError):
        CognitoAccountDirectory("eu-west-2", POOL, client).delete_user("olivia")
