"""PhotoStorage adapters: S3 (AWS), a local folder (Aspire with Docker) and memory (mock mode and
tests).

Layout, the same in all three, and what the CDN relies on:

    staged/<photo_id>.jpg                  an upload not yet attached to a report (private)
    photos/<report_id>/<photo_id>.jpg      attached to a report (public: the CDN serves `photos/*`)

(the key functions live in app.domain)
"""

from pathlib import Path
from threading import Lock
from typing import Any

from botocore.exceptions import ClientError

from app.domain import staged_key

CACHE_CONTROL = "public, max-age=3600"
"""An hour, so a deleted photo is gone from browsers and the CDN within an hour (see the "urgent
takedown" runbook in Docs/spec.md for faster)."""


class InMemoryPhotoStorage:
    def __init__(self) -> None:
        self._objects: dict[str, bytes] = {}
        self._owners: dict[str, str] = {}
        self._lock = Lock()

    def stage(self, photo_id: str, data: bytes, owner_id: str) -> None:
        with self._lock:
            self._objects[staged_key(photo_id)] = data
            self._owners[photo_id] = owner_id

    def staged_owner(self, photo_id: str) -> str | None:
        return self._owners.get(photo_id) if staged_key(photo_id) in self._objects else None

    def publish(self, photo_id: str, key: str) -> bool:
        with self._lock:
            data = self._objects.pop(staged_key(photo_id), None)
            if data is None:
                return False
            self._objects[key] = data
            self._owners.pop(photo_id, None)
            return True

    def delete(self, key: str) -> None:
        with self._lock:
            self._objects.pop(key, None)

    def read(self, key: str) -> bytes | None:
        return self._objects.get(key)

    def keys(self) -> list[str]:
        return sorted(self._objects)


class LocalPhotoStorage:
    """Files under a folder (PHOTOS_DIR). For local development only."""

    def __init__(self, root: str | Path) -> None:
        self._root = Path(root).resolve()

    def _path(self, key: str) -> Path:
        path = (self._root / key).resolve()
        if not path.is_relative_to(self._root):
            raise ValueError(f"Unsafe photo key: {key}")
        return path

    def _owner_path(self, photo_id: str) -> Path:
        return self._path(f"staged/{photo_id}.owner")

    def stage(self, photo_id: str, data: bytes, owner_id: str) -> None:
        path = self._path(staged_key(photo_id))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        self._owner_path(photo_id).write_text(owner_id, encoding="utf-8")

    def staged_owner(self, photo_id: str) -> str | None:
        owner = self._owner_path(photo_id)
        if not self._path(staged_key(photo_id)).is_file() or not owner.is_file():
            return None
        return owner.read_text(encoding="utf-8")

    def publish(self, photo_id: str, key: str) -> bool:
        target = self._path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            self._path(staged_key(photo_id)).replace(target)
        except FileNotFoundError:
            return False
        self._owner_path(photo_id).unlink(missing_ok=True)
        return True

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)

    def read(self, key: str) -> bytes | None:
        path = self._path(key)
        return path.read_bytes() if path.is_file() else None


class S3PhotoStorage:
    """Needs s3:PutObject, GetObject and DeleteObject on `staged/*` and `photos/*` (GetObject is
    what lets HeadObject read a staged photo's owner)."""

    def __init__(self, bucket: str, client: Any) -> None:
        self._bucket = bucket
        self._client = client

    def stage(self, photo_id: str, data: bytes, owner_id: str) -> None:
        self._client.put_object(
            Bucket=self._bucket,
            Key=staged_key(photo_id),
            Body=data,
            ContentType="image/jpeg",
            Metadata={"owner": owner_id},
        )

    def staged_owner(self, photo_id: str) -> str | None:
        try:
            head = self._client.head_object(Bucket=self._bucket, Key=staged_key(photo_id))
        except ClientError as error:
            if error.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
        return head.get("Metadata", {}).get("owner")

    def publish(self, photo_id: str, key: str) -> bool:
        source = staged_key(photo_id)
        try:
            self._client.copy_object(
                Bucket=self._bucket,
                Key=key,
                CopySource={"Bucket": self._bucket, "Key": source},
                MetadataDirective="REPLACE",  # the owner stays behind: the public copy has none
                ContentType="image/jpeg",
                CacheControl=CACHE_CONTROL,
            )
        except ClientError as error:
            if error.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
                return False  # already used (or cleared away)
            raise
        self._client.delete_object(Bucket=self._bucket, Key=source)
        return True

    def delete(self, key: str) -> None:
        self._client.delete_object(Bucket=self._bucket, Key=key)

    def read(self, key: str) -> bytes | None:
        try:
            return self._client.get_object(Bucket=self._bucket, Key=key)["Body"].read()
        except ClientError as error:
            if error.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
