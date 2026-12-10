"""A report and the clean-up organised for it stay in step."""

import pytest

from app.application.use_cases import NewEvent
from app.domain import ReportStatus
from tests.fakes import MODERATOR, ORGANISER, OTHER_USER, auth
from tests.test_reports_api import BODY, make_report


def organise(client, valid_body, headers, report_id, **overrides):
    return client.post(
        "/events", json={**valid_body, "report_id": report_id, **overrides}, headers=headers
    )


@pytest.fixture
def report(client, other_user) -> dict:
    return make_report(client, other_user, photos=1)


def state(client, report_id: str) -> dict:
    return client.get(f"/reports/{report_id}").json()


def test_organising_from_a_report_plans_it(client, valid_body, organiser, report):
    response = organise(client, valid_body, organiser, report["report_id"])

    assert response.status_code == 200
    event = response.json()
    assert event["report_id"] == report["report_id"]
    now = state(client, report["report_id"])
    assert now["status"] == "planned"
    assert now["event_id"] == event["event_id"]
    assert now["event"] == {
        "event_id": event["event_id"],
        "title": valid_body["title"],
        "date_time": valid_body["date_time"],
        "status": "upcoming",
    }
    assert client.get(f"/events/{event['event_id']}").json()["report_id"] == report["report_id"]
    assert client.get("/events").json()[0]["report_id"] == report["report_id"]


def test_events_without_a_report_have_no_report_id(client, valid_body, organiser):
    created = client.post("/events", json=valid_body, headers=organiser).json()
    assert created["report_id"] is None


def test_the_report_must_exist_and_be_open_and_visible(
    client, valid_body, organiser, moderator, report
):
    missing = organise(client, valid_body, organiser, "nope")
    assert missing.status_code == 422
    assert missing.json()["detail"][0]["loc"] == ["body", "report_id"]

    client.patch(f"/reports/{report['report_id']}", json={"hidden": True}, headers=moderator)
    hidden = organise(client, valid_body, organiser, report["report_id"])
    assert hidden.status_code == 422
    assert hidden.json() == missing.json()  # same answer as for one that doesn't exist

    client.patch(f"/reports/{report['report_id']}", json={"hidden": False}, headers=moderator)
    assert organise(client, valid_body, organiser, report["report_id"]).status_code == 200
    taken = organise(client, valid_body, auth(OTHER_USER), report["report_id"])
    assert taken.status_code == 422
    assert client.get("/events").json().__len__() == 1  # the refused ones weren't created


def test_a_report_that_is_cleaned_cant_be_used_again(client, valid_body, organiser, moderator):
    done = make_report(client, organiser)
    client.patch(f"/reports/{done['report_id']}", json={"status": "cleaned"}, headers=moderator)
    assert organise(client, valid_body, organiser, done["report_id"]).status_code == 422


def test_a_report_id_must_be_a_string_of_sensible_length(client, valid_body, organiser):
    assert organise(client, valid_body, organiser, "x" * 101).status_code == 422


def test_a_failed_event_save_gives_the_report_back(
    client, container, valid_body, organiser, report, repository, reports, monkeypatch
):
    def boom(event):
        raise RuntimeError("DynamoDB is down")

    monkeypatch.setattr(repository, "add", boom)
    with pytest.raises(RuntimeError):
        container.create_event.execute(
            NewEvent(**valid_body, report_id=report["report_id"]), ORGANISER
        )

    assert reports.get(report["report_id"]).status is ReportStatus.OPEN
    assert reports.get(report["report_id"]).event_id is None


def test_completing_the_clean_up_marks_the_report_cleaned(
    client, valid_body, organiser, moderator, report
):
    event = organise(client, valid_body, organiser, report["report_id"]).json()

    client.patch(f"/events/{event['event_id']}", json={"status": "completed"}, headers=moderator)

    now = state(client, report["report_id"])
    assert now["status"] == "cleaned"
    assert now["event_id"] == event["event_id"]  # the record of who cleaned it stays

    client.patch(f"/events/{event['event_id']}", json={"status": "upcoming"}, headers=moderator)
    assert state(client, report["report_id"])["status"] == "planned"


@pytest.mark.parametrize("who", ["organiser", "moderator"])
def test_cancelling_the_clean_up_reopens_the_report(
    request, client, valid_body, organiser, report, who
):
    headers = request.getfixturevalue(who)
    event = organise(client, valid_body, organiser, report["report_id"]).json()

    client.patch(f"/events/{event['event_id']}", json={"status": "cancelled"}, headers=headers)

    now = state(client, report["report_id"])
    assert now["status"] == "open"
    assert now["event_id"] is None
    assert now["event"] is None


def test_a_reopened_report_can_be_taken_by_a_new_clean_up(client, valid_body, organiser, report):
    first = organise(client, valid_body, organiser, report["report_id"]).json()
    client.patch(f"/events/{first['event_id']}", json={"status": "cancelled"}, headers=organiser)

    second = organise(client, valid_body, organiser, report["report_id"]).json()

    assert state(client, report["report_id"])["event_id"] == second["event_id"]
    # The cancelled one no longer has a say over it.
    client.patch(
        f"/events/{first['event_id']}", json={"status": "completed"}, headers=auth(MODERATOR)
    )
    assert state(client, report["report_id"])["status"] == "planned"


def test_reopening_a_cancelled_clean_up_plans_its_report_again_if_still_free(
    client, valid_body, organiser, moderator, report
):
    event = organise(client, valid_body, organiser, report["report_id"]).json()
    client.patch(f"/events/{event['event_id']}", json={"status": "cancelled"}, headers=organiser)

    client.patch(f"/events/{event['event_id']}", json={"status": "upcoming"}, headers=moderator)

    assert state(client, report["report_id"])["status"] == "planned"
    assert state(client, report["report_id"])["event_id"] == event["event_id"]


def test_reopening_doesnt_steal_a_report_that_has_since_been_taken(
    client, valid_body, organiser, moderator, report
):
    old = organise(client, valid_body, organiser, report["report_id"]).json()
    client.patch(f"/events/{old['event_id']}", json={"status": "cancelled"}, headers=organiser)
    new = organise(client, valid_body, organiser, report["report_id"]).json()

    client.patch(f"/events/{old['event_id']}", json={"status": "upcoming"}, headers=moderator)

    assert state(client, report["report_id"])["event_id"] == new["event_id"]


def test_deleting_the_clean_up_reopens_the_report(client, valid_body, organiser, moderator, report):
    event = organise(client, valid_body, organiser, report["report_id"]).json()

    assert client.delete(f"/events/{event['event_id']}", headers=moderator).status_code == 204

    now = state(client, report["report_id"])
    assert now["status"] == "open"
    assert now["event"] is None


def test_deleting_the_report_unlinks_the_clean_up(client, valid_body, organiser, report):
    event = organise(client, valid_body, organiser, report["report_id"]).json()

    client.delete(f"/reports/{report['report_id']}", headers=auth(OTHER_USER))

    assert client.get(f"/events/{event['event_id']}").json()["report_id"] is None


def test_editing_the_clean_up_leaves_the_link_alone(client, valid_body, organiser, report):
    event = organise(client, valid_body, organiser, report["report_id"]).json()

    client.patch(f"/events/{event['event_id']}", json={"title": "Better title"}, headers=organiser)

    assert state(client, report["report_id"])["status"] == "planned"


def test_repeating_a_status_change_finishes_one_that_stopped_half_way(
    client, valid_body, organiser, moderator, report, reports
):
    event = organise(client, valid_body, organiser, report["report_id"]).json()
    client.patch(f"/events/{event['event_id']}", json={"status": "cancelled"}, headers=organiser)
    # Pretend the report update never happened (the request died after the event changed).
    reports.claim_for_event(report["report_id"], event["event_id"])
    assert state(client, report["report_id"])["status"] == "planned"

    client.patch(f"/events/{event['event_id']}", json={"status": "cancelled"}, headers=moderator)

    assert state(client, report["report_id"])["status"] == "open"


def test_a_moderator_setting_the_report_open_unlinks_it(
    client, valid_body, organiser, moderator, report
):
    event = organise(client, valid_body, organiser, report["report_id"]).json()

    changed = client.patch(
        f"/reports/{report['report_id']}", json={"status": "open"}, headers=moderator
    ).json()

    assert changed["status"] == "open"
    assert changed["event_id"] is None
    # Cancelling the old clean-up later doesn't disturb whatever happens to the report next.
    client.patch(f"/events/{event['event_id']}", json={"status": "cancelled"}, headers=organiser)
    assert state(client, report["report_id"])["status"] == "open"


def test_the_summary_shows_the_clean_ups_current_state(client, valid_body, organiser, report):
    event = organise(client, valid_body, organiser, report["report_id"]).json()
    listed = client.get("/reports").json()
    assert listed[0]["event"]["event_id"] == event["event_id"]
    assert listed[0]["status"] == "planned"
    assert BODY["title"] == listed[0]["title"]
