"""Caps how much of a request body the app will read.

A multipart upload is parsed (and anything over 1 MB spooled to disk) before a route runs, so a
size check inside the route comes too late. AWS caps requests (API Gateway 10 MB, Lambda 6 MB),
but local and Docker runs, or a different host later, have no such cap. This answers 413 as soon
as `Content-Length` is over the limit, and for bodies without one (chunked uploads) as soon as
the bytes actually received go over it."""

import contextlib
import json
from collections.abc import Awaitable, Callable, MutableMapping
from typing import Any

Scope = MutableMapping[str, Any]
Message = MutableMapping[str, Any]
Receive = Callable[[], Awaitable[Message]]
Send = Callable[[Message], Awaitable[None]]

DETAIL = "That request is too large"


class _TooLarge(Exception):
    pass


class BodyLimitMiddleware:
    def __init__(
        self,
        app: Callable[[Scope, Receive, Send], Awaitable[None]],
        default_limit: int,
        path_limits: dict[str, int] | None = None,
        detail: dict[str, str] | None = None,
    ) -> None:
        """`path_limits` maps an exact path to its own limit in bytes; everything else gets
        `default_limit`. `detail` maps a path to the message to send instead of the generic one."""
        self.app = app
        self._default = default_limit
        self._limits = path_limits or {}
        self._detail = detail or {}

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] in ("GET", "HEAD", "OPTIONS", "DELETE"):
            await self.app(scope, receive, send)
            return
        path = scope["path"]
        limit = self._limits.get(path, self._default)
        message = self._detail.get(path, DETAIL)

        declared = dict(scope["headers"]).get(b"content-length")
        if declared is not None:
            try:
                too_big = int(declared) > limit
            except ValueError:
                too_big = False  # the server will reject a malformed length itself
            if too_big:
                await self._refuse(send, message)
                return

        received = 0
        exceeded = False
        responded = False

        async def counting_receive() -> Message:
            nonlocal received, exceeded
            event = await receive()
            if event["type"] == "http.request":
                received += len(event.get("body", b""))
                if received > limit:
                    exceeded = True
                    raise _TooLarge
            return event

        async def guarded_send(event: Message) -> None:
            # Whatever the app makes of the cut-off body (FastAPI turns a failed read into a 400)
            # the caller is told what really happened.
            nonlocal responded
            if exceeded:
                if not responded:
                    responded = True
                    await self._refuse(send, message)
                return
            responded = responded or event["type"] == "http.response.start"
            await send(event)

        with contextlib.suppress(_TooLarge):
            await self.app(scope, counting_receive, guarded_send)
        if exceeded and not responded:
            await self._refuse(send, message)

    @staticmethod
    async def _refuse(send: Send, message: str) -> None:
        body = json.dumps({"detail": message}).encode()
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                    (b"connection", b"close"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})
