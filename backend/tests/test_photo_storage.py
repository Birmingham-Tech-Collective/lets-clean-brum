"""The three PhotoStorage adapters behave the same way."""

import boto3
import pytest
from moto import mock_aws

from app.domain import photo_key, staged_key
from app.infrastructure.photo_storage import (
    InMemoryPhotoStorage,
    LocalPhotoStorage,
    S3PhotoStorage,
)

BUCKET = "lcb-photos-test"


@pytest.fixture
def s3_client(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        client = boto3.client("s3", region_name="eu-west-2")
        client.create_bucket(
            Bucket=BUCKET, CreateBucketConfiguration={"LocationConstraint": "eu-west-2"}
        )
        yield client


@pytest.fixture(params=["memory", "local", "s3"])
def storage(request, tmp_path, monkeypatch):
    if request.param == "memory":
        return InMemoryPhotoStorage()
    if request.param == "local":
        return LocalPhotoStorage(tmp_path / "photos")
    client = request.getfixturevalue("s3_client")
    return S3PhotoStorage(BUCKET, client)


def test_key_layout_is_the_one_the_cdn_serves():
    assert staged_key("p1") == "staged/p1.jpg"
    assert photo_key("r1", "p1") == "photos/r1/p1.jpg"


def test_a_staged_photo_knows_its_owner(storage):
    storage.stage("p1", b"jpeg-bytes", "user-1")
    assert storage.staged_owner("p1") == "user-1"
    assert storage.staged_owner("nope") is None


def test_publishing_moves_it_to_its_permanent_key(storage):
    storage.stage("p1", b"jpeg-bytes", "user-1")

    assert storage.publish("p1", "photos/r1/p1.jpg") is True

    assert storage.read("photos/r1/p1.jpg") == b"jpeg-bytes"
    assert storage.staged_owner("p1") is None
    assert storage.read("staged/p1.jpg") is None


def test_delete_removes_it_and_can_be_repeated(storage):
    storage.stage("p1", b"x", "user-1")
    storage.publish("p1", "photos/r1/p1.jpg")

    storage.delete("photos/r1/p1.jpg")
    storage.delete("photos/r1/p1.jpg")

    assert storage.read("photos/r1/p1.jpg") is None


def test_reading_something_missing_gives_none(storage):
    assert storage.read("photos/r1/missing.jpg") is None


def test_local_storage_refuses_paths_outside_its_folder(tmp_path):
    storage = LocalPhotoStorage(tmp_path / "photos")
    with pytest.raises(ValueError):
        storage.read("../../etc/passwd")
    with pytest.raises(ValueError):
        storage.stage("../../evil", b"x", "user-1")


def test_s3_objects_are_jpegs_the_cdn_may_cache_for_an_hour(s3_client):
    storage = S3PhotoStorage(BUCKET, s3_client)
    storage.stage("p1", b"jpeg-bytes", "user-1")
    staged = s3_client.head_object(Bucket=BUCKET, Key="staged/p1.jpg")
    assert staged["ContentType"] == "image/jpeg"
    assert staged["Metadata"] == {"owner": "user-1"}

    storage.publish("p1", "photos/r1/p1.jpg")

    permanent = s3_client.head_object(Bucket=BUCKET, Key="photos/r1/p1.jpg")
    assert permanent["ContentType"] == "image/jpeg"
    assert permanent["CacheControl"] == "public, max-age=3600"
    assert permanent["Metadata"] == {}  # the owner's id doesn't travel with the public copy
    keys = [o["Key"] for o in s3_client.list_objects_v2(Bucket=BUCKET)["Contents"]]
    assert keys == ["photos/r1/p1.jpg"]


def test_publishing_a_photo_that_is_no_longer_staged_says_so(storage):
    storage.stage("p1", b"x", "user-1")
    assert storage.publish("p1", "photos/r1/p1.jpg") is True

    assert storage.publish("p1", "photos/r2/p1.jpg") is False  # already used
    assert storage.publish("never", "photos/r2/never.jpg") is False
    assert storage.read("photos/r2/p1.jpg") is None
    assert storage.read("photos/r1/p1.jpg") == b"x"
