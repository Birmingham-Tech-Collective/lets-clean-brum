"""Photo uploads and littered-area reports, through the HTTP API."""

from dataclasses import replace
from datetime import timedelta
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.application.report_use_cases import (
    MAX_PHOTO_BYTES,
    PHOTO_UPLOADS_PER_DAY,
    REPORTS_PER_DAY,
    NewReport,
)
from app.config import Settings
from app.domain import InvalidEvent, PhotoInUse, ReportStatus, TooManyRequests
from app.main import create_app
from tests.fakes import ORGANISER, OTHER_USER, auth
from tests.pictures import GPS_IFD, jpeg, jpeg_with_gps

BODY = {
    "title": "Fly-tipping behind the shops",
    "description": "Mattresses and bags, blocking the path.",
    "location": "Stratford Road, by the car park",
}


def upload(client, headers, data=None, name="photo.jpg", content_type="image/jpeg"):
    return client.post(
        "/photos",
        files={"file": (name, jpeg() if data is None else data, content_type)},
        headers=headers,
    )


def photo_id(client, headers, data=None) -> str:
    response = upload(client, headers, data)
    assert response.status_code == 200, response.text
    return response.json()["photo_id"]


def post_report(client, headers, photos=0, **overrides):
    ids = [photo_id(client, headers) for _ in range(photos)]
    return client.post("/reports", json={**BODY, "photo_ids": ids, **overrides}, headers=headers)


def make_report(client, headers, photos=0, **overrides) -> dict:
    response = post_report(client, headers, photos, **overrides)
    assert response.status_code == 200, response.text
    return response.json()


# --- uploading ----------------------------------------------------------------------------


def test_uploading_needs_a_sign_in(client):
    response = client.post("/photos", files={"file": ("a.jpg", jpeg(), "image/jpeg")})
    assert response.status_code == 401


def test_an_upload_is_cleaned_and_kept_private_until_a_report_uses_it(
    client, organiser, photo_storage
):
    response = upload(client, organiser, jpeg_with_gps())

    assert response.status_code == 200
    body = response.json()
    assert list(body) == ["photo_id"]  # no public address yet
    assert photo_storage.keys() == [f"staged/{body['photo_id']}.jpg"]
    stored = Image.open(BytesIO(photo_storage.read(f"staged/{body['photo_id']}.jpg")))
    assert stored.format == "JPEG"
    assert stored.getexif().get_ifd(GPS_IFD) == {}
    assert dict(stored.getexif()) == {}


def test_the_content_decides_not_the_name_or_content_type(client, organiser):
    not_a_picture = upload(client, organiser, b"<script>alert(1)</script>", "x.jpg", "image/jpeg")
    assert not_a_picture.status_code == 422
    assert not_a_picture.json()["detail"][0]["loc"] == ["body", "file"]

    # A real picture is fine whatever it's called.
    assert upload(client, organiser, jpeg(), "holiday.txt", "text/plain").status_code == 200


def test_a_missing_file_is_a_422(client, organiser):
    assert client.post("/photos", headers=organiser).status_code == 422
    assert client.post("/photos", data={"file": "text"}, headers=organiser).status_code == 422
    assert upload(client, organiser, b"", "empty.jpg").status_code == 422


def test_too_big_is_a_413_and_not_stored(client, organiser, photo_storage):
    response = upload(client, organiser, b"x" * (MAX_PHOTO_BYTES + 1))

    assert response.status_code == 413
    assert "4 MB" in response.json()["detail"]
    assert photo_storage.keys() == []


def test_the_size_limit_leaves_room_inside_lambdas_6mb_request_limit():
    # A binary upload reaches Lambda base64-encoded, a third bigger, plus multipart framing.
    assert MAX_PHOTO_BYTES * 4 / 3 + 10_000 < 6 * 1024 * 1024


def test_a_full_size_upload_is_looked_at_not_just_size_checked(client, organiser):
    response = upload(client, organiser, b"x" * MAX_PHOTO_BYTES)
    assert response.status_code == 422  # under the limit, so it got as far as being checked


def test_twenty_uploads_a_day(client, organiser, clock):
    for _ in range(PHOTO_UPLOADS_PER_DAY):
        assert upload(client, organiser).status_code == 200

    blocked = upload(client, organiser)
    assert blocked.status_code == 429
    assert "20 pictures a day" in blocked.json()["detail"]
    # Someone else is unaffected, and tomorrow is a new day.
    assert upload(client, auth(OTHER_USER)).status_code == 200
    clock.current += timedelta(days=1)
    assert upload(client, organiser).status_code == 200


def test_pictures_that_are_refused_still_count_towards_the_limit(client, organiser):
    for _ in range(PHOTO_UPLOADS_PER_DAY):
        assert upload(client, organiser, b"junk").status_code == 422
    assert upload(client, organiser).status_code == 429


# --- creating a report --------------------------------------------------------------------


def test_reporting_needs_a_sign_in(client):
    assert client.post("/reports", json={**BODY, "photo_ids": []}).status_code == 401


def test_a_report_without_photos(client, organiser):
    report = make_report(client, organiser)

    assert report == {
        "report_id": "event-1",
        **BODY,
        "place_id": None,
        "after_photos": [],
        "resolved_at": None,
        "resolution_note": None,
        "status": "open",
        "hidden": False,
        "created_at": "2027-01-04T09:00:00+00:00",
        "reporter_name": "Olivia Organiser",
        "photos": [],
        "event_id": None,
        "event": None,
        "can_edit": True,
        "can_resolve": True,
        "can_unresolve": False,
        "can_delete": True,
        "can_moderate": False,
    }


def test_photos_move_from_staging_to_the_reports_folder(client, organiser, photo_storage):
    ids = [photo_id(client, organiser), photo_id(client, organiser)]

    report = client.post("/reports", json={**BODY, "photo_ids": ids}, headers=organiser).json()

    assert [p["photo_id"] for p in report["photos"]] == ids
    for pid, photo in zip(ids, report["photos"], strict=True):
        key = f"photos/{report['report_id']}/{pid}.jpg"
        assert photo["url"] == f"https://cdn.example/{key}"  # base URL + key
        assert photo_storage.read(key)
    assert sorted(photo_storage.keys()) == sorted(
        f"photos/{report['report_id']}/{pid}.jpg" for pid in ids
    )


def test_a_photo_can_only_be_used_once(client, organiser):
    pid = photo_id(client, organiser)
    first = client.post("/reports", json={**BODY, "photo_ids": [pid]}, headers=organiser)
    again = client.post("/reports", json={**BODY, "photo_ids": [pid]}, headers=organiser)

    assert first.status_code == 200
    assert again.status_code == 422
    assert again.json()["detail"][0]["loc"] == ["body", "photo_ids"]


def test_someone_elses_photo_is_refused_like_one_that_doesnt_exist(client, organiser):
    theirs = photo_id(client, auth(OTHER_USER))

    stolen = client.post("/reports", json={**BODY, "photo_ids": [theirs]}, headers=organiser)
    missing = client.post("/reports", json={**BODY, "photo_ids": ["nope"]}, headers=organiser)

    assert stolen.status_code == missing.status_code == 422
    assert stolen.json() == missing.json()
    # And it is still theirs to use.
    assert (
        client.post(
            "/reports", json={**BODY, "photo_ids": [theirs]}, headers=auth(OTHER_USER)
        ).status_code
        == 200
    )


def test_photo_ids_cant_be_used_to_reach_other_files(client, organiser, photo_storage):
    for bad in ("../x", "a/b", "photos/event-1/x", "x" * 65, ""):
        response = client.post("/reports", json={**BODY, "photo_ids": [bad]}, headers=organiser)
        assert response.status_code == 422


def test_at_most_four_photos(client, organiser):
    assert make_report(client, organiser, photos=4)["photos"].__len__() == 4
    assert post_report(client, organiser, photos=5).status_code == 422


def test_a_repeated_photo_id_counts_once(client, organiser):
    pid = photo_id(client, organiser)
    report = client.post(
        "/reports", json={**BODY, "photo_ids": [pid, pid]}, headers=organiser
    ).json()
    assert len(report["photos"]) == 1


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("title", ""),
        ("title", "x" * 101),
        ("description", "  "),
        ("description", "x" * 2001),
        ("location", ""),
        ("location", "x" * 201),
    ],
)
def test_report_fields_are_validated(client, organiser, field, value):
    response = post_report(client, organiser, **{field: value})
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", field]


def test_a_title_of_exactly_100_characters_is_fine_and_text_is_trimmed(client, organiser):
    report = make_report(client, organiser, title=f"  {'x' * 100}  ")
    assert report["title"] == "x" * 100


def test_a_failed_save_doesnt_leave_public_photos_behind(
    client, container, organiser, reports, photo_storage, monkeypatch
):
    pid = photo_id(client, organiser)

    def boom(report):
        raise RuntimeError("DynamoDB is down")

    monkeypatch.setattr(reports, "add", boom)
    with pytest.raises(RuntimeError):
        container.create_report.execute(NewReport("t", "d", "l", (pid,)), ORGANISER)

    assert [k for k in photo_storage.keys() if k.startswith("photos/")] == []  # noqa: SIM118


def test_ten_reports_a_day(client, organiser, clock):
    for _ in range(REPORTS_PER_DAY):
        make_report(client, organiser)

    blocked = post_report(client, organiser)
    assert blocked.status_code == 429
    assert "10 reports a day" in blocked.json()["detail"]
    assert post_report(client, auth(OTHER_USER)).status_code == 200
    clock.current += timedelta(days=1)  # a new UTC day
    assert post_report(client, organiser).status_code == 200


def test_deleting_a_report_doesnt_free_a_slot(client, organiser):
    ids = [make_report(client, organiser)["report_id"] for _ in range(REPORTS_PER_DAY)]
    for report_id in ids:
        assert client.delete(f"/reports/{report_id}", headers=organiser).status_code == 204

    assert post_report(client, organiser).status_code == 429


def test_a_report_that_fails_validation_doesnt_use_up_a_slot(client, organiser):
    for _ in range(REPORTS_PER_DAY * 2):
        assert post_report(client, organiser, title="").status_code == 422
    assert post_report(client, organiser).status_code == 200


def test_ten_reports_means_ten_even_when_they_arrive_together(container, organiser):
    from concurrent.futures import ThreadPoolExecutor

    def attempt(_):
        try:
            container.create_report.execute(NewReport("t", "d", "l", ()), ORGANISER)
            return True
        except TooManyRequests:
            return False

    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(attempt, range(30)))

    assert results.count(True) == REPORTS_PER_DAY


def test_one_staged_photo_cant_go_on_two_reports_at_once(container, photo_storage):
    from concurrent.futures import ThreadPoolExecutor

    photo_storage.stage("shared", b"x", ORGANISER.user_id)

    def attempt(_):
        try:
            return container.create_report.execute(NewReport("t", "d", "l", ("shared",)), ORGANISER)
        except (InvalidEvent, PhotoInUse):
            return None

    with ThreadPoolExecutor(8) as pool:
        made = [r for r in pool.map(attempt, range(8)) if r]

    assert len(made) == 1
    assert [k for k in photo_storage.keys() if k.startswith("photos/")] == [made[0].photos[0].key]  # noqa: SIM118


def test_a_photo_used_a_moment_ago_is_a_409_and_cleans_up(
    client, container, organiser, photo_storage, monkeypatch
):
    first, second = photo_id(client, organiser), photo_id(client, organiser)
    real = photo_storage.publish

    def lose_the_second(photo, key):
        if photo == second:
            return False  # another request got it between our check and our move
        return real(photo, key)

    monkeypatch.setattr(photo_storage, "publish", lose_the_second)
    response = client.post(
        "/reports", json={**BODY, "photo_ids": [first, second]}, headers=organiser
    )

    assert response.status_code == 409
    assert "already been used" in response.json()["detail"]
    assert [k for k in photo_storage.keys() if k.startswith("photos/")] == []  # noqa: SIM118
    assert client.get("/me/reports", headers=organiser).json() == []


# --- reading ------------------------------------------------------------------------------


def test_anyone_can_browse_reports_newest_first(client, organiser, clock):
    first = make_report(client, organiser, title="First")
    clock.current += timedelta(minutes=5)
    second = make_report(client, auth(OTHER_USER), title="Second")

    listed = client.get("/reports").json()

    assert [r["report_id"] for r in listed] == [second["report_id"], first["report_id"]]
    assert all(r["can_edit"] is False and r["can_delete"] is False for r in listed)
    assert all(r["can_moderate"] is False for r in listed)
    assert client.get(f"/reports/{first['report_id']}").json()["title"] == "First"


def test_a_missing_report_is_a_404(client):
    response = client.get("/reports/nope")
    assert response.status_code == 404
    assert response.json() == {"detail": "Report not found"}


def test_hidden_reports_are_left_out_and_look_like_they_dont_exist(client, organiser, moderator):
    visible = make_report(client, organiser, title="Visible")
    hidden = make_report(client, organiser, title="Hidden")
    client.patch(f"/reports/{hidden['report_id']}", json={"hidden": True}, headers=moderator)

    assert [r["title"] for r in client.get("/reports").json()] == ["Visible"]
    assert [r["title"] for r in client.get("/reports", headers=auth(OTHER_USER)).json()] == [
        "Visible"
    ]
    assert client.get(f"/reports/{hidden['report_id']}").status_code == 404
    assert (
        client.get(f"/reports/{hidden['report_id']}", headers=auth(OTHER_USER)).status_code == 404
    )
    # The reporter and moderators can still open it.
    assert client.get(f"/reports/{hidden['report_id']}", headers=organiser).json()["hidden"]
    assert client.get(f"/reports/{hidden['report_id']}", headers=moderator).status_code == 200
    assert visible["report_id"] in [r["report_id"] for r in client.get("/reports").json()]


def test_moderators_can_list_hidden_reports_too(client, organiser, moderator):
    hidden = make_report(client, organiser)
    client.patch(f"/reports/{hidden['report_id']}", json={"hidden": True}, headers=moderator)

    response = client.get("/reports?include_hidden=true", headers=moderator)

    assert [r["report_id"] for r in response.json()] == [hidden["report_id"]]
    assert response.json()[0]["can_moderate"] is True


def test_include_hidden_is_for_moderators_only(client):
    assert client.get("/reports?include_hidden=true").status_code == 401  # sign in first
    response = client.get("/reports?include_hidden=true", headers=auth(OTHER_USER))
    assert response.status_code == 403


def test_my_reports_include_hidden_ones_and_only_mine(client, organiser, moderator, clock):
    first = make_report(client, organiser, title="Mine 1")
    clock.current += timedelta(minutes=1)
    second = make_report(client, organiser, title="Mine 2")
    make_report(client, auth(OTHER_USER), title="Theirs")
    client.patch(f"/reports/{first['report_id']}", json={"hidden": True}, headers=moderator)

    mine = client.get("/me/reports", headers=organiser).json()

    assert [r["title"] for r in mine] == ["Mine 2", "Mine 1"]
    assert mine[1]["hidden"] is True
    assert second["report_id"] == mine[0]["report_id"]
    assert client.get("/me/reports").status_code == 401


# --- editing ------------------------------------------------------------------------------


def test_the_reporter_can_edit_the_details_while_it_needs_a_clean_up(client, organiser):
    report = make_report(client, organiser)

    response = client.patch(
        f"/reports/{report['report_id']}",
        json={"title": "  New title ", "location": "Moseley Road"},
        headers=organiser,
    )

    assert response.status_code == 200
    assert response.json()["title"] == "New title"
    assert response.json()["location"] == "Moseley Road"
    assert response.json()["description"] == BODY["description"]


def test_other_people_cant_edit_and_guests_must_sign_in(client, organiser):
    report = make_report(client, organiser)
    url = f"/reports/{report['report_id']}"

    assert client.patch(url, json={"title": "x"}, headers=auth(OTHER_USER)).status_code == 403
    assert client.patch(url, json={"title": "x"}).status_code == 401


def test_only_moderators_hide_or_set_status(client, organiser, moderator):
    report = make_report(client, organiser)
    url = f"/reports/{report['report_id']}"

    assert client.patch(url, json={"hidden": True}, headers=organiser).status_code == 403
    assert client.patch(url, json={"status": "cleaned"}, headers=organiser).status_code == 403

    changed = client.patch(url, json={"hidden": True, "status": "cleaned"}, headers=moderator)
    assert changed.status_code == 200
    assert changed.json()["hidden"] is True
    assert changed.json()["status"] == "cleaned"
    unhidden = client.patch(url, json={"hidden": False}, headers=moderator).json()
    assert unhidden["hidden"] is False
    assert unhidden["status"] == "cleaned"


def test_the_reporter_cant_edit_once_its_no_longer_open(client, organiser, moderator):
    report = make_report(client, organiser)
    url = f"/reports/{report['report_id']}"
    client.patch(url, json={"status": "cleaned"}, headers=moderator)

    assert client.patch(url, json={"title": "x"}, headers=organiser).status_code == 403
    assert client.get(url).json()["can_edit"] is False
    assert client.get(url, headers=moderator).json()["can_edit"] is True
    assert client.patch(url, json={"title": "Fixed"}, headers=moderator).status_code == 200


def test_moderators_can_fix_the_details_too(client, organiser, moderator):
    report = make_report(client, organiser)
    response = client.patch(
        f"/reports/{report['report_id']}", json={"description": "Edited"}, headers=moderator
    )
    assert response.json()["description"] == "Edited"
    assert response.json()["reporter_name"] == "Olivia Organiser"


@pytest.mark.parametrize(
    "body",
    [{}, {"title": ""}, {"title": "x" * 101}, {"status": "bogus"}, {"colour": "red"}],
)
def test_bad_edits_are_422(client, organiser, moderator, body):
    report = make_report(client, organiser)
    response = client.patch(f"/reports/{report['report_id']}", json=body, headers=moderator)
    assert response.status_code == 422


def test_a_hidden_report_cant_be_edited_by_strangers(client, organiser, moderator):
    report = make_report(client, organiser)
    url = f"/reports/{report['report_id']}"
    client.patch(url, json={"hidden": True}, headers=moderator)

    assert client.patch(url, json={"title": "x"}, headers=auth(OTHER_USER)).status_code == 404


# --- deleting -----------------------------------------------------------------------------


def test_the_reporter_deletes_a_report_and_its_photos(client, organiser, photo_storage):
    report = make_report(client, organiser, photos=2)
    assert len(photo_storage.keys()) == 2

    response = client.delete(f"/reports/{report['report_id']}", headers=organiser)

    assert response.status_code == 204
    assert photo_storage.keys() == []
    assert client.get(f"/reports/{report['report_id']}").status_code == 404
    assert client.delete(f"/reports/{report['report_id']}", headers=organiser).status_code == 404


def test_a_moderator_can_delete_any_report(client, organiser, moderator, photo_storage):
    report = make_report(client, organiser, photos=1)
    assert client.delete(f"/reports/{report['report_id']}", headers=moderator).status_code == 204
    assert photo_storage.keys() == []


def test_others_cant_delete(client, organiser):
    report = make_report(client, organiser)
    url = f"/reports/{report['report_id']}"
    assert client.delete(url, headers=auth(OTHER_USER)).status_code == 403
    assert client.delete(url).status_code == 401
    assert client.get(url).status_code == 200


def test_deleting_one_photo(client, organiser, photo_storage):
    report = make_report(client, organiser, photos=2)
    first, second = report["photos"]

    response = client.delete(
        f"/reports/{report['report_id']}/photos/{first['photo_id']}", headers=organiser
    )

    assert response.status_code == 204
    left = client.get(f"/reports/{report['report_id']}").json()["photos"]
    assert left == [second]
    assert photo_storage.keys() == [f"photos/{report['report_id']}/{second['photo_id']}.jpg"]
    again = client.delete(
        f"/reports/{report['report_id']}/photos/{first['photo_id']}", headers=organiser
    )
    assert again.status_code == 404
    assert again.json() == {"detail": "Photo not found"}


def test_photo_deletion_permissions(client, organiser, moderator):
    report = make_report(client, organiser, photos=2)
    first, second = report["photos"]
    base = f"/reports/{report['report_id']}/photos"

    assert client.delete(f"{base}/{first['photo_id']}", headers=auth(OTHER_USER)).status_code == 403
    assert client.delete(f"{base}/{first['photo_id']}").status_code == 401
    assert client.delete(f"{base}/{first['photo_id']}", headers=moderator).status_code == 204
    assert client.delete(f"{base}/nope", headers=organiser).status_code == 404


def test_a_hidden_reports_photos_cant_be_deleted_by_strangers(client, organiser, moderator):
    report = make_report(client, organiser, photos=1)
    client.patch(f"/reports/{report['report_id']}", json={"hidden": True}, headers=moderator)
    photo = report["photos"][0]["photo_id"]

    response = client.delete(
        f"/reports/{report['report_id']}/photos/{photo}", headers=auth(OTHER_USER)
    )
    assert response.status_code == 404


# --- serving pictures locally -------------------------------------------------------------


def test_the_api_serves_pictures_in_local_and_memory_modes(client, organiser):
    report = make_report(client, organiser, photos=1)
    key = f"photos/{report['report_id']}/{report['photos'][0]['photo_id']}.jpg"

    response = client.get("/" + key)

    assert response.status_code == 200
    assert response.headers["content-type"] == "image/jpeg"
    assert response.headers["cache-control"] == "public, max-age=3600"
    assert Image.open(BytesIO(response.content)).format == "JPEG"


def test_staged_and_odd_paths_are_not_served(client, organiser):
    pid = photo_id(client, organiser)
    assert client.get(f"/photos/{pid}.jpg").status_code == 404
    assert client.get(f"/staged/{pid}.jpg").status_code == 404
    assert client.get("/photos/a/b/c.jpg").status_code == 404
    assert client.get("/photos/..%2f..%2fetc/passwd").status_code == 404
    assert client.get("/photos/missing/missing.jpg").status_code == 404


def test_in_s3_mode_the_api_doesnt_serve_pictures(container, organiser):
    s3_like = replace(container, get_photo=None)
    client = TestClient(create_app(Settings(repository_backend="memory"), container=s3_like))
    pid = photo_id(client, organiser)
    made = make_report(client, organiser, photos=0)

    assert client.get(f"/photos/{made['report_id']}/{pid}.jpg").status_code == 404


# --- moderation races ---------------------------------------------------------------------


def test_hiding_while_an_organiser_claims_it_keeps_the_claim(
    client, valid_body, organiser, moderator, reports, monkeypatch
):
    report = make_report(client, auth(OTHER_USER))
    real = reports.update_moderation
    raced = []

    def claim_first(before, hidden=None, status=None):
        if not raced:  # the organiser's request lands between the moderator's read and write
            raced.append(
                client.post(
                    "/events", json={**valid_body, "report_id": before.report_id}, headers=organiser
                )
            )
        return real(before, hidden, status)

    monkeypatch.setattr(reports, "update_moderation", claim_first)
    response = client.patch(
        f"/reports/{report['report_id']}", json={"hidden": True}, headers=moderator
    )

    assert raced[0].status_code == 200
    assert response.status_code == 200
    assert response.json()["hidden"] is True
    assert response.json()["status"] == "planned"  # not written over with a stale "open"
    assert response.json()["event_id"] == raced[0].json()["event_id"]
    stored = reports.get(report["report_id"])
    assert (stored.hidden, stored.status, stored.event_id) == (
        True,
        ReportStatus.PLANNED,
        raced[0].json()["event_id"],
    )


def test_a_report_that_keeps_changing_is_a_409(client, organiser, moderator, reports, monkeypatch):
    report = make_report(client, organiser)
    monkeypatch.setattr(reports, "update_moderation", lambda *a, **k: None)

    response = client.patch(
        f"/reports/{report['report_id']}", json={"hidden": True}, headers=moderator
    )

    assert response.status_code == 409
    assert "try again" in response.json()["detail"]


def test_a_report_deleted_mid_change_is_a_404(client, organiser, moderator, reports, monkeypatch):
    report = make_report(client, organiser)

    def vanish(before, hidden=None, status=None):
        reports.delete(before.report_id)

    monkeypatch.setattr(reports, "update_moderation", vanish)
    response = client.patch(
        f"/reports/{report['report_id']}", json={"hidden": True}, headers=moderator
    )
    assert response.status_code == 404


def test_a_moderator_cant_set_planned_by_hand(client, organiser, moderator):
    report = make_report(client, organiser)

    response = client.patch(
        f"/reports/{report['report_id']}", json={"status": "planned"}, headers=moderator
    )

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "status"]
    assert client.get(f"/reports/{report['report_id']}").json()["status"] == "open"


def test_forcing_a_report_open_makes_its_event_forget_it(
    client, valid_body, organiser, moderator, repository
):
    report = make_report(client, auth(OTHER_USER))
    event = client.post(
        "/events", json={**valid_body, "report_id": report["report_id"]}, headers=organiser
    ).json()
    assert repository.get(event["event_id"]).report_id == report["report_id"]

    changed = client.patch(
        f"/reports/{report['report_id']}", json={"status": "open"}, headers=moderator
    ).json()

    assert (changed["status"], changed["event_id"], changed["event"]) == ("open", None, None)
    assert repository.get(event["event_id"]).report_id is None
    assert client.get(f"/events/{event['event_id']}").json()["report_id"] is None


def test_setting_cleaned_by_hand_keeps_the_event_link(
    client, valid_body, organiser, moderator, repository
):
    report = make_report(client, auth(OTHER_USER))
    event = client.post(
        "/events", json={**valid_body, "report_id": report["report_id"]}, headers=organiser
    ).json()

    changed = client.patch(
        f"/reports/{report['report_id']}", json={"status": "cleaned"}, headers=moderator
    ).json()

    assert (changed["status"], changed["event_id"]) == ("cleaned", event["event_id"])
    assert repository.get(event["event_id"]).report_id == report["report_id"]


def test_sending_what_is_already_true_changes_nothing(client, organiser, moderator, reports):
    report = make_report(client, organiser)
    reports.update_moderation = None  # would blow up if called

    response = client.patch(
        f"/reports/{report['report_id']}",
        json={"hidden": False, "status": "open"},
        headers=moderator,
    )

    assert response.status_code == 200


# --- report ids and the counter items -------------------------------------------------------


@pytest.mark.parametrize("bad", ["quota%23organiser-1%2362", "quota%23x", "a%20b", "-x", "x" * 65])
def test_ids_that_cant_be_reports_are_404_on_every_route(client, organiser, moderator, bad):
    for headers in ({}, organiser, moderator):
        assert client.get(f"/reports/{bad}", headers=headers).status_code == 404
    assert (
        client.patch(f"/reports/{bad}", json={"title": "x"}, headers=moderator).status_code == 404
    )
    assert client.delete(f"/reports/{bad}", headers=moderator).status_code == 404
    assert client.delete(f"/reports/{bad}/photos/p", headers=moderator).status_code == 404


def test_a_users_counter_item_is_unreachable_through_the_routes(organiser, moderator, monkeypatch):
    """The real thing: DynamoDB, where counters and reports share a table."""
    import boto3
    from moto import mock_aws

    from app.api.container import Container
    from app.infrastructure.auth import DevTokenVerifier
    from app.infrastructure.dynamodb import ensure_table
    from app.infrastructure.dynamodb_report_repository import (
        DynamoDbDailyQuota,
        DynamoDbReportRepository,
    )
    from app.infrastructure.memory_repository import (
        InMemoryEventRepository,
        InMemorySignupRepository,
    )
    from app.infrastructure.notifiers import InMemoryNotifier
    from tests.fakes import FakeClock, SequentialIds

    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", "Signups", "Reports")
        table = resource.Table("Reports")
        container = Container.build(
            InMemoryEventRepository(),
            InMemorySignupRepository(),
            InMemoryNotifier(),
            DevTokenVerifier(),
            FakeClock(),
            SequentialIds(),
            reports=DynamoDbReportRepository(table),
            quota=DynamoDbDailyQuota(table, lambda: 1_800_000_000),
        )
        client = TestClient(create_app(Settings(repository_backend="memory"), container=container))
        assert upload(client, organiser).status_code == 200  # creates quota#organiser-1#photos#...
        key = next(
            i["report_id"] for i in table.scan()["Items"] if i["report_id"].startswith("quota#")
        )
        encoded = key.replace("#", "%23")

        for headers in (organiser, moderator, {}):
            assert client.get(f"/reports/{encoded}", headers=headers).status_code == 404
        assert (
            client.patch(f"/reports/{encoded}", json={"title": "x"}, headers=moderator).status_code
            == 404
        )
        assert client.delete(f"/reports/{encoded}", headers=moderator).status_code == 404
        assert client.get("/reports", headers=moderator).json() == []
        assert table.get_item(Key={"report_id": key}).get("Item")  # still there, untouched


# --- the place a report's location was picked from ----------------------------------------

PLACE = "ChIJ-stratford_1"


def test_a_report_keeps_the_place_its_location_was_picked_from(client, organiser):
    created = client.post("/reports", json={**BODY, "place_id": PLACE}, headers=organiser)
    assert created.status_code == 200
    assert created.json()["place_id"] == PLACE
    assert client.get("/reports/event-1").json()["place_id"] == PLACE


def test_a_report_without_a_place_has_none(client, organiser):
    assert make_report(client, organiser)["place_id"] is None


@pytest.mark.parametrize("bad", ["x", "has space", "https://evil.example", "x" * 301])
def test_a_report_place_id_must_look_like_one(client, organiser, bad):
    response = client.post("/reports", json={**BODY, "place_id": bad}, headers=organiser)
    assert response.status_code == 422


def test_the_place_is_forgotten_when_a_report_location_is_typed_over(client, organiser):
    client.post("/reports", json={**BODY, "place_id": PLACE}, headers=organiser)
    renamed = client.patch("/reports/event-1", json={"title": "New title"}, headers=organiser)
    assert renamed.json()["place_id"] == PLACE
    typed = client.patch("/reports/event-1", json={"location": "Moseley Road"}, headers=organiser)
    assert typed.json()["place_id"] is None


def test_a_report_location_can_be_changed_with_its_place(client, organiser):
    client.post("/reports", json=BODY, headers=organiser)
    picked = client.patch(
        "/reports/event-1",
        json={"location": "Sutton Park", "place_id": "ChIJ-sutton"},
        headers=organiser,
    )
    assert (picked.json()["location"], picked.json()["place_id"]) == ("Sutton Park", "ChIJ-sutton")
    cleared = client.patch("/reports/event-1", json={"place_id": ""}, headers=organiser)
    assert cleared.json()["place_id"] is None


# --- marking a report cleaned, with a new photo ---------------------------------------------


def public_keys(storage, prefix="photos/"):
    keys = storage.keys()
    return [k for k in keys if k.startswith(prefix)]


def resolve(client, headers, report_id="event-1", photos=1, note=None, ids=None):
    ids = ids if ids is not None else [photo_id(client, headers) for _ in range(photos)]
    body = {"photo_ids": ids}
    if note is not None:
        body["note"] = note
    return client.post(f"/reports/{report_id}/resolve", json=body, headers=headers)


def test_the_reporter_can_mark_it_cleaned_with_a_photo_and_a_note(client, organiser, photo_storage):
    rid = make_report(client, organiser, photos=1)["report_id"]
    response = resolve(client, organiser, rid, note="  Two of us, about an hour  ")

    assert response.status_code == 200, response.text
    report = response.json()
    assert report["status"] == "cleaned"
    assert report["resolved_at"] == "2027-01-04T09:00:00+00:00"
    assert report["resolution_note"] == "Two of us, about an hour"
    assert len(report["after_photos"]) == 1
    assert len(report["photos"]) == 1  # the original is kept for the "before"
    assert report["after_photos"][0]["url"].startswith(f"https://cdn.example/photos/{rid}/")
    assert report["can_resolve"] is False
    assert report["can_unresolve"] is True
    # Public: anyone sees it, and the after photo is now a public key.
    guest = client.get(f"/reports/{rid}").json()
    assert guest["status"] == "cleaned"
    assert guest["can_unresolve"] is False
    assert not public_keys(photo_storage, "staged/")


def test_the_note_is_optional(client, organiser):
    make_report(client, organiser)
    report = resolve(client, organiser).json()
    assert report["resolution_note"] is None


def test_a_photo_is_needed(client, organiser):
    make_report(client, organiser)
    response = resolve(client, organiser, ids=[])
    assert response.status_code == 422
    assert "photo_ids" in response.text
    assert client.get("/reports/event-1").json()["status"] == "open"


def test_at_most_four_after_photos(client, organiser):
    make_report(client, organiser)
    assert resolve(client, organiser, photos=5).status_code == 422


def test_someone_elses_photo_is_not_accepted(client, organiser, other_user):
    make_report(client, organiser)
    theirs = photo_id(client, other_user)
    response = resolve(client, organiser, ids=[theirs])
    assert response.status_code == 422
    assert client.get("/reports/event-1").json()["status"] == "open"


def test_a_note_is_limited_to_500_characters(client, organiser):
    make_report(client, organiser)
    assert resolve(client, organiser, note="x" * 501).status_code == 422


def test_only_the_reporter_or_a_moderator_can_mark_it_cleaned(
    client, organiser, other_user, moderator
):
    make_report(client, organiser)
    assert client.get("/reports/event-1", headers=other_user).json()["can_resolve"] is False
    assert resolve(client, other_user).status_code == 403
    assert client.post("/reports/event-1/resolve", json={"photo_ids": []}).status_code == 401
    assert resolve(client, moderator).status_code == 200


def test_it_cannot_be_marked_cleaned_twice(client, organiser):
    make_report(client, organiser)
    assert resolve(client, organiser).status_code == 200
    again = resolve(client, organiser)
    assert again.status_code == 422
    assert "already marked as cleaned" in again.text


def test_a_hidden_report_looks_missing_to_everyone_but_its_reporter_and_moderators(
    client, organiser, other_user, moderator
):
    make_report(client, organiser)
    client.patch("/reports/event-1", json={"hidden": True}, headers=moderator)
    assert resolve(client, other_user).status_code == 404


def test_marking_a_planned_report_cleaned_lets_its_clean_up_go(
    client, organiser, other_user, moderator, valid_body
):
    make_report(client, organiser)
    event = client.post(
        "/events", json={**valid_body, "report_id": "event-1"}, headers=other_user
    ).json()
    assert client.get("/reports/event-1").json()["status"] == "planned"

    assert resolve(client, organiser).status_code == 200
    report = client.get("/reports/event-1").json()
    assert report["status"] == "cleaned"
    assert report["event_id"] is None
    # The clean-up carries on without the report, and cancelling it cannot reopen the report.
    assert client.get(f"/events/{event['event_id']}").json()["report_id"] is None
    client.patch(f"/events/{event['event_id']}", json={"status": "cancelled"}, headers=other_user)
    assert client.get("/reports/event-1").json()["status"] == "cleaned"


def test_the_reporter_can_take_it_back(client, organiser, photo_storage):
    rid = make_report(client, organiser, photos=1)["report_id"]
    resolve(client, organiser, rid, note="done")
    after_keys = public_keys(photo_storage)
    assert len(after_keys) == 2

    response = client.post(f"/reports/{rid}/unresolve", headers=organiser)
    assert response.status_code == 200
    report = response.json()
    assert (report["status"], report["after_photos"], report["resolved_at"]) == ("open", [], None)
    assert report["resolution_note"] is None
    assert len(report["photos"]) == 1
    assert len(public_keys(photo_storage)) == 1
    assert report["can_resolve"] is True


def test_only_the_right_people_can_take_it_back(client, organiser, other_user, moderator):
    make_report(client, organiser)
    assert (
        client.post("/reports/event-1/unresolve", headers=organiser).status_code == 422
    )  # not cleaned
    resolve(client, organiser)
    assert client.post("/reports/event-1/unresolve", headers=other_user).status_code == 403
    assert client.post("/reports/event-1/unresolve").status_code == 401
    assert client.post("/reports/event-1/unresolve", headers=moderator).status_code == 200


def test_deleting_a_report_deletes_its_after_photos_too(client, organiser, photo_storage):
    rid = make_report(client, organiser, photos=1)["report_id"]
    resolve(client, organiser, rid, photos=2)
    assert len(public_keys(photo_storage)) == 3
    assert client.delete(f"/reports/{rid}", headers=organiser).status_code == 204
    assert public_keys(photo_storage) == []


def test_a_single_after_photo_can_be_removed_for_a_takedown(client, organiser, photo_storage):
    make_report(client, organiser)
    report = resolve(client, organiser, photos=2).json()
    first, second = (p["photo_id"] for p in report["after_photos"])
    response = client.delete(f"/reports/event-1/photos/{first}", headers=organiser)
    assert response.status_code == 204
    left = client.get("/reports/event-1").json()
    assert [p["photo_id"] for p in left["after_photos"]] == [second]
    assert left["status"] == "cleaned"
    assert len(public_keys(photo_storage)) == 1


def test_a_failed_resolution_leaves_no_public_pictures(client, organiser, photo_storage, reports):
    make_report(client, organiser)
    ids = [photo_id(client, organiser)]
    reports.delete("event-1")  # gone while we were working
    response = client.post("/reports/event-1/resolve", json={"photo_ids": ids}, headers=organiser)
    assert response.status_code == 404
    assert public_keys(photo_storage) == []
