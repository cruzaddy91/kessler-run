"""DynamoDB-specific behavior: item shape, TTL, the sparse leaderboard index, and the transaction."""

from __future__ import annotations

import pytest
from conftest import TABLE

from kessler_api.repository import Run, Session, SessionConflictError
from kessler_api.repository.dynamodb import LEADERBOARD, leaderboard_sort_key


def run(run_id: str, session_id: str, score: int, ranked: bool = True, created_ms: int = 1000) -> Run:
    return Run(
        run_id=run_id,
        session_id=session_id,
        seed=19,
        name="N",
        score=score,
        wave=1,
        ticks=10,
        final_hash="00000000",
        inputs_digest="d",
        created_ms=created_ms,
        ranked=ranked,
        inputs=[[0, 10]],
    )


def test_sort_key_orders_by_score_then_earliest() -> None:
    keys = [leaderboard_sort_key(100, 5), leaderboard_sort_key(100, 9), leaderboard_sort_key(99, 1)]
    assert sorted(keys, reverse=True) == keys


def test_session_ttl_and_consistent_reads(dynamo_repo) -> None:
    dynamo_repo.put_session(Session("s" * 24, 7, 100, 200))
    item = dynamo_repo.client.get_item(TableName=TABLE, Key={"pk": {"S": "SESSION#" + "s" * 24}, "sk": {"S": "META"}})
    assert int(item["Item"]["ttl"]["N"]) > 200
    assert dynamo_repo.get_session("s" * 24).seed == 7


def test_session_ids_never_overwrite(dynamo_repo) -> None:
    from botocore.exceptions import ClientError

    dynamo_repo.put_session(Session("a" * 24, 1, 100, 200))
    with pytest.raises(ClientError):
        dynamo_repo.put_session(Session("a" * 24, 2, 100, 200))


def test_commit_is_once_only_and_respects_expiry(dynamo_repo) -> None:
    dynamo_repo.put_session(Session("a" * 24, 19, 100, 200))
    with pytest.raises(SessionConflictError):
        dynamo_repo.commit_run(run("r" * 16, "a" * 24, 50), now=200)  # expired at 200
    dynamo_repo.commit_run(run("r" * 16, "a" * 24, 50), now=150)
    with pytest.raises(SessionConflictError):
        dynamo_repo.commit_run(run("q" * 16, "a" * 24, 60), now=150)
    with pytest.raises(SessionConflictError):
        dynamo_repo.commit_run(run("p" * 16, "missing" + "x" * 17, 60), now=150)
    assert dynamo_repo.get_run("q" * 16) is None
    assert dynamo_repo.get_session("a" * 24).run_id == "r" * 16


def test_index_is_sparse_and_omits_inputs(dynamo_repo) -> None:
    for i, (score, ranked) in enumerate([(50, True), (900, False), (70, True)]):
        sid = chr(ord("a") + i) * 24
        dynamo_repo.put_session(Session(sid, 19, 100, 200))
        dynamo_repo.commit_run(run(chr(ord("A") + i) * 16, sid, score, ranked), now=150)
    top = dynamo_repo.top_runs(10)
    assert [r.score for r in top] == [70, 50]
    assert all(r.inputs == [] for r in top)
    res = dynamo_repo.client.query(
        TableName=TABLE,
        IndexName="gsi1",
        KeyConditionExpression="gsi1pk = :p",
        ExpressionAttributeValues={":p": {"S": LEADERBOARD}},
    )
    assert all("inputs" not in i for i in res["Items"])
    assert dynamo_repo.get_run("B" * 16).inputs == [[0, 10]]
