"""Shared fixtures. Every API test runs twice, against the in-memory and the DynamoDB repository."""

from __future__ import annotations

import json
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from kessler_sim import encode_rle, hash_hex, replay
from kessler_sim.replay import decode_rle

from kessler_api.app import create_app
from kessler_api.config import Settings
from kessler_api.lake import ListSink
from kessler_api.repository import MemoryRepository, Repository
from kessler_api.service import Service

REPO_ROOT = Path(__file__).resolve().parents[2]
REPLAYS = REPO_ROOT / "fixtures" / "replays"
TABLE = "kessler-run-test"


@dataclass(frozen=True)
class FinishedRun:
    """A golden replay cut at its game-over tick, which is exactly what the browser submits."""

    seed: int
    inputs: list[list[int]]
    ticks: int
    score: int
    final_hash: str

    def body(self, session_id: str, name: str = "Tester", **over: Any) -> dict[str, Any]:
        b: dict[str, Any] = {
            "sessionId": session_id,
            "name": name,
            "ticks": self.ticks,
            "score": self.score,
            "finalHash": self.final_hash,
            "inputs": self.inputs,
        }
        b.update(over)
        return b


def finished(name: str) -> FinishedRun:
    fx = json.loads((REPLAYS / f"{name}.json").read_text())
    full = replay(fx["seed"], fx["inputs"], stop_at_game_over=True)
    assert full.game_over, f"{name} never reaches game over"
    inputs = encode_rle(decode_rle(fx["inputs"])[: full.ticks])
    return FinishedRun(fx["seed"], inputs, full.ticks, full.score, hash_hex(full.final_hash))


IDLE = finished("idle-drift")
RECKLESS = finished("pilot-reckless-game-over")


class Clock:
    def __init__(self, t: float = 1_800_000_000.0) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


class Seeds:
    """Seed source the tests control. Defaults to the idle-drift seed."""

    def __init__(self) -> None:
        self.next = IDLE.seed

    def __call__(self) -> int:
        return self.next


def create_table(client: Any) -> None:
    """The same table and index infra/api/main.tf creates (ADR 0005)."""
    client.create_table(
        TableName=TABLE,
        BillingMode="PAY_PER_REQUEST",
        AttributeDefinitions=[
            {"AttributeName": "pk", "AttributeType": "S"},
            {"AttributeName": "sk", "AttributeType": "S"},
            {"AttributeName": "gsi1pk", "AttributeType": "S"},
            {"AttributeName": "gsi1sk", "AttributeType": "S"},
        ],
        KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "gsi1",
                "KeySchema": [
                    {"AttributeName": "gsi1pk", "KeyType": "HASH"},
                    {"AttributeName": "gsi1sk", "KeyType": "RANGE"},
                ],
                "Projection": {
                    "ProjectionType": "INCLUDE",
                    "NonKeyAttributes": ["runId", "playerName", "score", "wave", "ticks", "createdMs", "ranked"],
                },
            }
        ],
    )


@pytest.fixture
def dynamo_repo(monkeypatch: pytest.MonkeyPatch) -> Iterator[Repository]:
    import boto3
    from moto import mock_aws

    from kessler_api.repository.dynamodb import DynamoRepository

    for k, v in {
        "AWS_ACCESS_KEY_ID": "testing",
        "AWS_SECRET_ACCESS_KEY": "testing",
        "AWS_SESSION_TOKEN": "testing",
        "AWS_DEFAULT_REGION": "us-east-1",
    }.items():
        monkeypatch.setenv(k, v)
    with mock_aws():
        client = boto3.client("dynamodb", region_name="us-east-1")
        create_table(client)
        yield DynamoRepository(TABLE, client=client)


@pytest.fixture(params=["memory", "dynamodb"])
def repo(request: pytest.FixtureRequest) -> Repository:
    if request.param == "memory":
        return MemoryRepository()
    return request.getfixturevalue("dynamo_repo")


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def seeds() -> Seeds:
    return Seeds()


@pytest.fixture
def settings() -> Settings:
    return Settings()


@pytest.fixture
def sink() -> ListSink:
    return ListSink()


@pytest.fixture
def client(repo: Repository, clock: Clock, seeds: Seeds, settings: Settings, sink: ListSink) -> TestClient:
    svc = Service(repo, settings, clock=clock, seed_source=seeds, sink=sink)
    return TestClient(create_app(settings=settings, service=svc))


def new_session(client: TestClient, **body: Any) -> dict[str, Any]:
    r = client.post("/v1/sessions", json=body or None)
    assert r.status_code == 201, r.text
    return r.json()
