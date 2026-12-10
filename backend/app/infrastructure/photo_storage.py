"""PhotoStorage adapters: S3 (AWS), a local folder (Aspire with Docker) and memory (mock mode and
tests).

Layout, the same in all three, and what the CDN relies on:

    staged/<photo_id>.jpg                  an upload not yet attached to a report (private)
    photos/<report_id>/<photo_id>.jpg      attached to a report (public: the CDN serves `photos/*`)
"""

from pathlib import Path
from threading import Lock
from typing import Any

from botocore.exceptions import ClientError

CACHE_CONTROL = "public, max-age=31536000, immutable"
"""Photo ids are never reused and a photo is never changed, so browsers and the CDN can keep it."""


def staged_key(photo_id: str) -> str:
    return f"staged/{photo_id}.jpg"


def photo_key(report_id: str, photo_id: str) -> str:
    return f"photos/{report_id}/{photo_id}.jpg"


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

    def publish(self, photo_id: str, key: str) -> None:
        with self._lock:
            self._objects[key] = self._objects.pop(staged_key(photo_id))
            self._owners.pop(photo_id, None)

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

    def publish(self, photo_id: str, key: str) -> None:
        target = self._path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        self._path(staged_key(photo_id)).replace(target)
        self._owner_path(photo_id).unlink(missing_ok=True)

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

    def publish(self, photo_id: str, key: str) -> None:
        source = staged_key(photo_id)
        self._client.copy_object(
            Bucket=self._bucket,
            Key=key,
            CopySource={"Bucket": self._bucket, "Key": source},
            MetadataDirective="REPLACE",  # the owner stays behind: the permanent copy has none
            ContentType="image/jpeg",
            CacheControl=CACHE_CONTROL,
        )
        self._client.delete_object(Bucket=self._bucket, Key=source)

    def delete(self, key: str) -> None:
        self._client.delete_object(Bucket=self._bucket, Key=key)

    def read(self, key: str) -> bytes | None:
        try:
            return self._client.get_object(Bucket=self._bucket, Key=key)["Body"].read()
        except ClientError as error:
            if error.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
