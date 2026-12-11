"""OpenAPI contract, JSON logs, the Lambda adapter, configuration, and the input codec."""

from __future__ import annotations

import json
import logging
import random
from pathlib import Path

import pytest

from kessler_api import codec
from kessler_api.app import create_app
from kessler_api.config import ConfigError, Settings

OPENAPI = Path(__file__).resolve().parents[1] / "openapi.json"


def test_committed_openapi_matches_the_app() -> None:
    generated = create_app(settings=Settings()).openapi()
    committed = json.loads(OPENAPI.read_text())
    assert committed == generated, "run `make openapi` and commit api/openapi.json"


def test_openapi_lists_the_v1_routes() -> None:
    paths = create_app(settings=Settings()).openapi()["paths"]
    assert set(paths) == {
        "/v1/sessions",
        "/v1/runs",
        "/v1/leaderboard",
        "/v1/runs/{run_id}/ghost",
        "/v1/stats",
        "/v1/events",
    }


def test_access_log_is_one_json_object(caplog: pytest.LogCaptureFixture) -> None:
    from fastapi.testclient import TestClient

    from kessler_api.logs import JsonFormatter

    with caplog.at_level(logging.INFO, logger="kessler_api"):
        TestClient(create_app(settings=Settings())).get("/v1/leaderboard")
    lines = [json.loads(JsonFormatter().format(r)) for r in caplog.records]
    req = [entry for entry in lines if entry.get("event") == "request"]
    assert req, lines
    assert {"ts", "level", "requestId", "method", "path", "status", "durationMs"} <= set(req[-1])
    assert req[-1]["status"] == 200


def test_lambda_handler_serves_an_http_api_event(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("KESSLER_REPOSITORY", "memory")
    import importlib

    import kessler_api.lambda_handler as lh

    importlib.reload(lh)
    event = {
        "version": "2.0",
        "routeKey": "ANY /v1/{proxy+}",
        "rawPath": "/v1/leaderboard",
        "rawQueryString": "limit=5",
        "headers": {"host": "example.execute-api.us-east-1.amazonaws.com", "x-forwarded-proto": "https"},
        "requestContext": {
            "http": {"method": "GET", "path": "/v1/leaderboard", "protocol": "HTTP/1.1", "sourceIp": "203.0.113.9"},
            "stage": "$default",
            "requestId": "abc",
        },
        "isBase64Encoded": False,
    }

    class Ctx:
        aws_request_id = "req-123"

    res = lh.handler(event, Ctx())
    assert res["statusCode"] == 200
    assert json.loads(res["body"]) == {"entries": []}


def test_settings_from_env() -> None:
    s = Settings.from_env({"KESSLER_REPOSITORY": "dynamodb", "KESSLER_TABLE": "t", "AWS_REGION": "us-west-2"})
    assert (s.repository, s.table_name, s.region) == ("dynamodb", "t", "us-west-2")
    with pytest.raises(ConfigError):
        Settings.from_env({"KESSLER_REPOSITORY": "dynamodb"})
    with pytest.raises(ConfigError):
        Settings.from_env({"KESSLER_REPOSITORY": "dynamodb", "KESSLER_TABLE": "t", "KESSLER_DEV_FIXED_SEED": "19"})
    with pytest.raises(ConfigError):
        Settings.from_env({"KESSLER_REPOSITORY": "sqlite"})
    with pytest.raises(ConfigError):
        Settings(max_ticks=72_001)
    assert Settings.from_env({"KESSLER_DEV_FIXED_SEED": "19"}).fixed_seed == 19


def test_codec_round_trip_and_canonical_digest() -> None:
    rng = random.Random(7)
    for _ in range(200):
        pairs = [[rng.randrange(32), rng.choice([1, 2, 127, 128, 300, 16383, 16384, 72000])] for _ in range(50)]
        canon = codec.canonical(pairs)
        assert codec.unpack(codec.pack(canon)) == canon
        assert codec.digest(5, codec.canonical(pairs)) == codec.digest(5, canon)
    assert codec.digest(1, [[0, 10]]) != codec.digest(2, [[0, 10]])
    assert codec.canonical([[1, 2], [1, 3], [0, 1]]) == [[1, 5], [0, 1]]


def test_worst_case_run_fits_a_dynamodb_item() -> None:
    worst = [[i % 32, 1] for i in range(72_000)]
    assert len(codec.pack_raw(worst)) < 200_000
    assert len(codec.pack(worst)) < 200_000
