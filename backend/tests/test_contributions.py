"""Badge credits (Docs/spec.md, Flow G): given when a clean-up is completed or a spot is marked
cleaned with a photo, taken back when that is undone, and read with GET /me/profile."""

from dataclasses import replace
from datetime import timedelta

import pytest

from app.domain import Principal, Report, ReportStatus
from tests.fakes import MODERATOR, NOW, ORGANISER, OTHER_USER, auth
from tests.test_reports_api import make_report, resolve

THIRD = Principal("user-3", "tia@example.org", "Tia Third")
STARTS = NOW.replace(day=9, hour=10)


def profile(client, principal: Principal) -> dict:
    response = client.get("/me/profile", headers=auth(principal))
    assert response.status_code == 200, response.text
    return response.json()


def counts(client, principal: Principal) -> tuple[int, int, int, int]:
    p = profile(client, principal)
    return (p["cleanups"], p["joined"], p["organised"], p["spots_cleaned"])


def set_status(client, event_id, status, who=MODERATOR):
    response = client.patch(f"/events/{event_id}", json={"status": status}, headers=auth(who))
    assert response.status_code == 200, response.text


@pytest.fixture
def event_id(client, valid_body, organiser) -> str:
    return client.post("/events", json=valid_body, headers=organiser).json()["event_id"]


def join(client, event_id, principal: Principal) -> None:
    response = client.post(f"/events/{event_id}/signups", json={}, headers=auth(principal))
    assert response.status_code == 200, response.text


# --- the profile ------------------------------------------------------------------------------


def test_the_profile_needs_a_sign_in(client):
    response = client.get("/me/profile")
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"


def test_a_new_account_has_done_nothing_yet(client):
    assert profile(client, OTHER_USER) == {
        "cleanups": 0,
        "joined": 0,
        "organised": 0,
        "spots_cleaned": 0,
    }


# --- clean-ups --------------------------------------------------------------------------------


def test_nothing_counts_until_the_clean_up_is_completed(client, event_id):
    join(client, event_id, OTHER_USER)
    assert counts(client, ORGANISER) == (0, 0, 0, 0)
    assert counts(client, OTHER_USER) == (0, 0, 0, 0)


def test_completing_credits_the_organiser_and_everyone_signed_in(client, event_id, clock):
    join(client, event_id, OTHER_USER)
    join(client, event_id, THIRD)
    clock.current = STARTS
    set_status(client, event_id, "completed", who=ORGANISER)

    assert counts(client, ORGANISER) == (1, 0, 1, 0)
    assert counts(client, OTHER_USER) == (1, 1, 0, 0)
    assert counts(client, THIRD) == (1, 1, 0, 0)


def test_an_organiser_who_also_signed_up_counts_once_as_organiser(client, event_id):
    join(client, event_id, ORGANISER)
    set_status(client, event_id, "completed")
    assert counts(client, ORGANISER) == (1, 0, 1, 0)


def test_guests_and_unconfirmed_sign_ups_get_no_credit(client, event_id, signups, contributions):
    # A guest who confirmed, signed up before they had an account: no account, no credit.
    client.post(
        f"/events/{event_id}/signups", json={"name": "Gus Guest", "email": "gus@example.com"}
    )
    for signup in signups.list_for_event(event_id):
        signups.confirm(event_id, signup.signup_id)
    set_status(client, event_id, "completed")

    users = {c.user_id for c in contributions._credits.values()}
    assert users == {ORGANISER.user_id}


def test_unconfirmed_sign_ups_get_no_credit_but_late_completions_still_count(
    client, event_id, signups, clock
):
    join(client, event_id, OTHER_USER)
    join(client, event_id, THIRD)
    [other, third] = sorted(signups.list_for_event(event_id), key=lambda s: s.email)
    signups.add(replace(third, confirmed=False))
    clock.current = NOW + timedelta(days=40)  # past the sign-ups' retention, not yet swept away
    set_status(client, event_id, "completed")

    assert counts(client, OTHER_USER) == (1, 1, 0, 0)
    assert counts(client, THIRD) == (0, 0, 0, 0)


def test_completing_again_never_counts_twice(client, event_id):
    join(client, event_id, OTHER_USER)
    set_status(client, event_id, "completed")
    set_status(client, event_id, "completed")  # the "finish a half-done change" path
    assert counts(client, ORGANISER) == (1, 0, 1, 0)
    assert counts(client, OTHER_USER) == (1, 1, 0, 0)


@pytest.mark.parametrize("status", ["upcoming", "cancelled"])
def test_un_completing_takes_the_credits_back(client, event_id, status):
    join(client, event_id, OTHER_USER)
    set_status(client, event_id, "completed")
    set_status(client, event_id, status)

    assert counts(client, ORGANISER) == (0, 0, 0, 0)
    assert counts(client, OTHER_USER) == (0, 0, 0, 0)


def test_completing_again_after_undoing_credits_again(client, event_id):
    join(client, event_id, OTHER_USER)
    set_status(client, event_id, "completed")
    set_status(client, event_id, "upcoming")
    set_status(client, event_id, "completed")
    assert counts(client, OTHER_USER) == (1, 1, 0, 0)


def test_deleting_a_completed_clean_up_takes_the_credits_back(client, event_id, moderator):
    join(client, event_id, OTHER_USER)
    set_status(client, event_id, "completed")
    assert client.delete(f"/events/{event_id}", headers=moderator).status_code == 204

    assert counts(client, ORGANISER) == (0, 0, 0, 0)
    assert counts(client, OTHER_USER) == (0, 0, 0, 0)


def test_credits_are_per_clean_up(client, valid_body, organiser):
    ids = [client.post("/events", json=valid_body, headers=organiser).json()["event_id"]]
    ids.append(client.post("/events", json=valid_body, headers=organiser).json()["event_id"])
    for event_id in ids:
        join(client, event_id, OTHER_USER)
        set_status(client, event_id, "completed")
    set_status(client, ids[0], "upcoming")

    assert counts(client, ORGANISER) == (1, 0, 1, 0)
    assert counts(client, OTHER_USER) == (1, 1, 0, 0)


# --- reports ----------------------------------------------------------------------------------


def test_marking_a_spot_cleaned_with_a_photo_credits_whoever_did_it(client, organiser):
    rid = make_report(client, organiser)["report_id"]
    assert resolve(client, organiser, rid).status_code == 200
    assert counts(client, ORGANISER) == (1, 0, 0, 1)


def test_a_moderator_who_marks_it_cleaned_with_a_photo_gets_the_credit(client, organiser):
    rid = make_report(client, organiser)["report_id"]
    assert resolve(client, auth(MODERATOR), rid).status_code == 200
    assert counts(client, MODERATOR) == (1, 0, 0, 1)
    assert counts(client, ORGANISER) == (0, 0, 0, 0)


def test_marking_it_not_cleaned_takes_the_credit_back(client, organiser):
    rid = make_report(client, organiser)["report_id"]
    resolve(client, organiser, rid)
    assert client.post(f"/reports/{rid}/unresolve", headers=organiser).status_code == 200
    assert counts(client, ORGANISER) == (0, 0, 0, 0)
    resolve(client, organiser, rid)  # and doing it again counts again
    assert counts(client, ORGANISER) == (1, 0, 0, 1)


def test_deleting_a_cleaned_report_takes_the_credit_back(client, organiser):
    rid = make_report(client, organiser)["report_id"]
    resolve(client, organiser, rid)
    assert client.delete(f"/reports/{rid}", headers=organiser).status_code == 204
    assert counts(client, ORGANISER) == (0, 0, 0, 0)


def test_a_moderator_reopening_it_takes_the_credit_back(client, organiser, moderator):
    rid = make_report(client, organiser)["report_id"]
    resolve(client, organiser, rid)
    response = client.patch(f"/reports/{rid}", json={"status": "open"}, headers=moderator)
    assert response.status_code == 200
    assert counts(client, ORGANISER) == (0, 0, 0, 0)


def test_a_moderator_setting_it_cleaned_without_photos_credits_nobody(
    client, organiser, moderator, contributions
):
    rid = make_report(client, organiser)["report_id"]
    response = client.patch(f"/reports/{rid}", json={"status": "cleaned"}, headers=moderator)
    assert response.status_code == 200
    assert contributions._credits == {}


def test_a_report_cleaned_by_its_clean_up_counts_only_the_clean_up(
    client, reports, valid_body, organiser, contributions
):
    reports.add(
        Report(
            report_id="r1",
            title="Litter",
            description="Lots",
            location="Park",
            status=ReportStatus.OPEN,
            created_at="2027-01-01T09:00:00+00:00",
            reporter_id=OTHER_USER.user_id,
        )
    )
    event = client.post("/events", json={**valid_body, "report_id": "r1"}, headers=organiser)
    set_status(client, event.json()["event_id"], "completed")

    assert reports.get("r1").status is ReportStatus.CLEANED
    assert {c.item for c in contributions._credits.values()} == {
        f"event#{event.json()['event_id']}"
    }
    assert counts(client, OTHER_USER) == (0, 0, 0, 0)


# --- account deletion -------------------------------------------------------------------------


def test_deleting_an_account_deletes_its_credits_and_no_one_elses(client, event_id, organiser):
    join(client, event_id, OTHER_USER)
    set_status(client, event_id, "completed")
    rid = make_report(client, auth(OTHER_USER))["report_id"]
    resolve(client, auth(OTHER_USER), rid)
    assert counts(client, OTHER_USER) == (2, 1, 0, 1)

    assert client.delete("/me", headers=auth(OTHER_USER)).status_code == 204

    assert counts(client, OTHER_USER) == (0, 0, 0, 0)
    assert counts(client, ORGANISER) == (1, 0, 1, 0)


# --- failures part-way: repeating the request puts it right ----------------------------------


class Boom(RuntimeError):
    pass


def fail_once(monkeypatch, target, name):
    """Make `target.name` raise the first time it is called, then behave."""
    original = getattr(target, name)
    calls = {"n": 0}

    def flaky(*args, **kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            raise Boom(name)
        return original(*args, **kwargs)

    monkeypatch.setattr(target, name, flaky)


def test_a_completion_whose_credits_fail_is_finished_by_repeating_it(
    client, event_id, contributions, monkeypatch
):
    join(client, event_id, OTHER_USER)
    fail_once(monkeypatch, contributions, "credit")
    with pytest.raises(Boom):
        client.patch(f"/events/{event_id}", json={"status": "completed"}, headers=auth(MODERATOR))
    assert client.get(f"/events/{event_id}").json()["status"] == "completed"

    set_status(client, event_id, "completed")
    assert counts(client, ORGANISER) == (1, 0, 1, 0)
    assert counts(client, OTHER_USER) == (1, 1, 0, 0)


def test_an_undo_whose_withdrawal_fails_is_finished_by_repeating_it(
    client, event_id, contributions, monkeypatch
):
    set_status(client, event_id, "completed")
    fail_once(monkeypatch, contributions, "withdraw")
    with pytest.raises(Boom):
        client.patch(f"/events/{event_id}", json={"status": "upcoming"}, headers=auth(MODERATOR))

    set_status(client, event_id, "upcoming")
    assert counts(client, ORGANISER) == (0, 0, 0, 0)


def test_marking_cleaned_when_the_credit_fails_changes_nothing_and_can_be_repeated(
    client, organiser, contributions, monkeypatch
):
    rid = make_report(client, organiser)["report_id"]
    fail_once(monkeypatch, contributions, "credit")
    with pytest.raises(Boom):
        resolve(client, organiser, rid)
    assert client.get(f"/reports/{rid}").json()["status"] == "open"

    assert resolve(client, organiser, rid).status_code == 200
    assert counts(client, ORGANISER) == (1, 0, 0, 1)


def test_marking_cleaned_when_saving_fails_leaves_no_credit_behind(
    client, organiser, reports, monkeypatch
):
    rid = make_report(client, organiser)["report_id"]
    fail_once(monkeypatch, reports, "set_resolution")
    with pytest.raises(Boom):
        resolve(client, organiser, rid)
    assert counts(client, ORGANISER) == (0, 0, 0, 0)

    assert resolve(client, organiser, rid).status_code == 200
    assert counts(client, ORGANISER) == (1, 0, 0, 1)
