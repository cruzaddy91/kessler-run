"""Input validation: names, input pairs, payload size, and the shared error body."""

from __future__ import annotations

import asyncio

import pytest
from conftest import IDLE, new_session
from fastapi.testclient import TestClient

from kessler_api.middleware import RequestContext


@pytest.mark.parametrize("name", ["Ada", "x", "Player 1", "a.b_c-d!?", "ABCDEFGHIJKLMNOP", "  padded  "])
def test_allowed_names(client: TestClient, name: str) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], name=name))
    assert r.status_code == 201, r.text
    assert r.json()["name"] == name.strip()


@pytest.mark.parametrize(
    "name",
    [
        "",
        "   ",
        "ABCDEFGHIJKLMNOPQ",
        "<script>",
        "a&b",
        'quote"d',
        "new\nline",
        "tab\there",
        "\u00c4da",  # non-ASCII letter
        "evil\u202etxt",  # right-to-left override
        "zero\u200bwidth",
        "semi;colon",
    ],
)
def test_rejected_names(client: TestClient, name: str) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], name=name))
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "invalid_request"
    assert name not in r.text or name == ""  # inputs are never echoed back


@pytest.mark.parametrize(
    "inputs",
    [
        [],
        [[32, 1]],
        [[-1, 1]],
        [[0, 0]],
        [[0, -5]],
        [[0, 1.5]],
        [[0, "10"]],
        [[True, 10]],
        [[0, 1, 2]],
        [[0]],
        "not a list",
    ],
)
def test_rejected_input_pairs(client: TestClient, inputs) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], inputs=inputs))
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "invalid_request"


def test_unknown_fields_are_rejected(client: TestClient) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], seed=1))
    assert r.status_code == 422
    r = client.post("/v1/sessions", json={"seed": 1})
    assert r.status_code == 422


@pytest.mark.parametrize("bad", ["short", "x" * 25, "bad id with spaces!!!!!!"])
def test_session_id_shape(client: TestClient, bad: str) -> None:
    r = client.post("/v1/runs", json=IDLE.body(bad))
    assert r.status_code == 422


def test_validation_error_body(client: TestClient) -> None:
    r = client.post("/v1/runs", json={"sessionId": "x"})
    body = r.json()["error"]
    assert body["code"] == "invalid_request"
    assert body["requestId"] == r.headers["x-request-id"]
    assert all(set(d) == {"loc", "msg"} for d in body["details"])


def test_non_json_body(client: TestClient) -> None:
    r = client.post("/v1/runs", content=b"{not json", headers={"content-type": "application/json"})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "invalid_request"


def test_oversize_body_by_content_length(client: TestClient) -> None:
    r = client.post("/v1/runs", content=b"x" * (640 * 1024 + 1), headers={"content-type": "application/json"})
    assert r.status_code == 413
    assert r.json()["error"]["code"] == "payload_too_large"
    assert r.headers["x-request-id"] == r.json()["error"]["requestId"]


def test_oversize_chunked_body_without_content_length() -> None:
    sent: list[dict] = []
    called = False

    async def app(scope, receive, send):
        nonlocal called
        called = True

    chunks = [b"x" * 600, b"x" * 600]

    async def receive():
        return {"type": "http.request", "body": chunks.pop(0), "more_body": bool(chunks)}

    async def send(message):
        sent.append(message)

    mw = RequestContext(app, max_body_bytes=1000)
    asyncio.run(mw({"type": "http", "method": "POST", "path": "/v1/runs", "headers": []}, receive, send))
    assert not called
    assert sent[0]["status"] == 413


def test_largest_legal_run_fits_the_body_limit(client: TestClient) -> None:
    # A capped run whose input changes on every tick is the largest honest payload.
    s = new_session(client)
    inputs = [[i % 2, 1] for i in range(72_000)]
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], inputs=inputs, ticks=72_000))
    assert r.status_code == 422
    assert r.json()["error"]["code"] in {"trailing_input", "run_not_finished", "verification_failed"}


def test_unknown_route_uses_the_error_body(client: TestClient) -> None:
    r = client.get("/v1/nothing-here")
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"
    r = client.delete("/v1/leaderboard")
    assert r.status_code == 405
    assert r.json()["error"]["code"] == "method_not_allowed"


def test_unexpected_errors_are_500_with_the_error_body(repo) -> None:
    from kessler_api.app import create_app
    from kessler_api.config import Settings
    from kessler_api.service import Service

    class Broken(Service):
        def leaderboard(self, limit):
            raise RuntimeError("boom")

    settings = Settings()
    c = TestClient(create_app(settings=settings, service=Broken(repo, settings)), raise_server_exceptions=False)
    r = c.get("/v1/leaderboard")
    assert r.status_code == 500
    assert r.json()["error"]["code"] == "internal_error"
    assert "boom" not in r.text
