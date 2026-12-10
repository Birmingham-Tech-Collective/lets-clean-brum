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
        "status": "open",
        "hidden": False,
        "created_at": "2027-01-04T09:00:00+00:00",
        "reporter_name": "Olivia Organiser",
        "photos": [],
        "event_id": None,
        "event": None,
        "can_edit": True,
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
    clock.current += timedelta(hours=23)
    assert post_report(client, organiser).status_code == 429  # a rolling 24 hours
    clock.current += timedelta(hours=1, minutes=1)
    assert post_report(client, organiser).status_code == 200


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


@pytest.mark.parametrize("headers", [{}, auth(OTHER_USER)])
def test_include_hidden_is_for_moderators_only(client, headers):
    assert client.get("/reports?include_hidden=true", headers=headers).status_code == 403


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
    assert "immutable" in response.headers["cache-control"]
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
