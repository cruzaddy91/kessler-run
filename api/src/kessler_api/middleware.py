"""ASGI middleware: a request id, a request body size limit, and one access log line per request.

Plain ASGI rather than BaseHTTPMiddleware, so the body limit applies before FastAPI parses anything
and the limit holds for chunked bodies that carry no Content-Length.
"""

from __future__ import annotations

import json
import logging
import time
import uuid
from typing import Any

log = logging.getLogger("kessler_api.access")

Scope = dict[str, Any]
Message = dict[str, Any]


class RequestContext:
    def __init__(self, app: Any, max_body_bytes: int) -> None:
        self.app = app
        self.max_body = max_body_bytes

    async def __call__(self, scope: Scope, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        ctx = scope.get("aws.context")
        rid = getattr(ctx, "aws_request_id", None) or uuid.uuid4().hex
        scope.setdefault("state", {})["request_id"] = rid
        started = time.perf_counter()
        status = 500
        response_started = False

        async def send_wrapped(message: Message) -> None:
            nonlocal status, response_started
            if message["type"] == "http.response.start":
                response_started = True
                status = message["status"]
                headers = list(message.get("headers", []))
                headers.append((b"x-request-id", rid.encode()))
                message = {**message, "headers": headers}
            await send(message)

        try:
            body_receive = await self._buffer_body(scope, receive)
            if body_receive is None:
                status = 413
                await self._too_large(send_wrapped, rid)
                return
            await self.app(scope, body_receive, send_wrapped)
        except Exception:
            # Starlette re-raises after its error handler has already sent the 500 body. The error is
            # logged there; re-raising here would only make the server log it a second time.
            if not response_started:
                raise
        finally:
            log.info(
                "request",
                extra={
                    "event": "request",
                    "requestId": rid,
                    "method": scope.get("method"),
                    "path": scope.get("path"),
                    "status": status,
                    "durationMs": round((time.perf_counter() - started) * 1000, 1),
                },
            )

    async def _buffer_body(self, scope: Scope, receive: Any) -> Any | None:
        """Read the whole body up to the limit. Returns a replaying receive, or None when too large."""
        for name, value in scope.get("headers", []):
            if name == b"content-length":
                try:
                    if int(value) > self.max_body:
                        return None
                except ValueError:
                    return None
        chunks: list[bytes] = []
        size = 0
        more = True
        while more:
            message = await receive()
            if message["type"] != "http.request":
                # A disconnect. Hand it to the application unchanged.
                async def replay_disconnect(m: Message = message) -> Message:
                    return m

                return replay_disconnect
            chunk = message.get("body", b"")
            size += len(chunk)
            if size > self.max_body:
                return None
            chunks.append(chunk)
            more = message.get("more_body", False)
        body = b"".join(chunks)
        sent = False

        async def replay() -> Message:
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        return replay

    @staticmethod
    async def _too_large(send: Any, rid: str) -> None:
        body = json.dumps(
            {"error": {"code": "payload_too_large", "message": "The request body is too large.", "requestId": rid}}
        ).encode()
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                    (b"cache-control", b"no-store"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})
