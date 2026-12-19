"""DynamoDB repository, a single-table design (ADR 0005).

Items

    Session  pk=SESSION#<id>  sk=META  seed, createdAt, expiresAt, ttl, raceRunId?, runId?
    Stats    pk=STATS#global   sk=META  numeric counters, one attribute each (stats.py)
    Run      pk=RUN#<id>      sk=META  seed, playerName, score, wave, ticks, finalHash, inputsDigest,
                                       inputs (packed binary), createdMs, ranked, raceRunId?, botScore?,
                                       gsi1pk=LEADERBOARD and gsi1sk (ranked runs only)

GSI ``gsi1`` (gsi1pk, gsi1sk) is sparse. Only ranked runs carry its keys, so querying partition
LEADERBOARD in descending sort order reads the leaderboard directly, best score first. ``gsi1sk`` is
the zero-padded score, then an inverted timestamp, so equal scores list the earlier run first.
"""

from __future__ import annotations

from typing import Any

import boto3
from boto3.dynamodb.types import Binary, TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError

from .. import codec, stats
from ..config import IDEMPOTENCY_GRACE_SECONDS
from .base import Run, Session, SessionConflictError

LEADERBOARD = "LEADERBOARD"
STATS_PK = "STATS#global"
GSI = "gsi1"
_MAX_MS = 9_999_999_999_999

_ser = TypeSerializer()
_de = TypeDeserializer()


def leaderboard_sort_key(score: int, created_ms: int) -> str:
    return f"{score:010d}#{_MAX_MS - created_ms:013d}"


def _to_item(d: dict[str, Any]) -> dict[str, Any]:
    return {k: _ser.serialize(v) for k, v in d.items() if v is not None}


def _from_item(item: dict[str, Any]) -> dict[str, Any]:
    return {k: _de.deserialize(v) for k, v in item.items()}


class DynamoRepository:
    def __init__(self, table_name: str, client: Any | None = None, region: str = "us-east-1") -> None:
        self.table = table_name
        self.client = client or boto3.client("dynamodb", region_name=region)

    # --- Sessions ---------------------------------------------------------------------------------

    def put_session(self, session: Session) -> None:
        item = {
            "pk": f"SESSION#{session.session_id}",
            "sk": "META",
            "type": "session",
            "seed": session.seed,
            "createdAt": session.created_at,
            "expiresAt": session.expires_at,
            # DynamoDB deletes the item some time after this. Until then expiresAt is what counts.
            "ttl": session.expires_at + IDEMPOTENCY_GRACE_SECONDS,
            "raceRunId": session.race_run_id,
        }
        self.client.put_item(TableName=self.table, Item=_to_item(item), ConditionExpression="attribute_not_exists(pk)")

    def get_session(self, session_id: str) -> Session | None:
        res = self.client.get_item(
            TableName=self.table,
            Key=_to_item({"pk": f"SESSION#{session_id}", "sk": "META"}),
            ConsistentRead=True,
        )
        if "Item" not in res:
            return None
        d = _from_item(res["Item"])
        return Session(
            session_id=session_id,
            seed=int(d["seed"]),
            created_at=int(d["createdAt"]),
            expires_at=int(d["expiresAt"]),
            race_run_id=d.get("raceRunId"),
            run_id=d.get("runId"),
        )

    # --- Runs -------------------------------------------------------------------------------------

    def commit_run(self, run: Run, now: int) -> None:
        item: dict[str, Any] = {
            "pk": f"RUN#{run.run_id}",
            "sk": "META",
            "type": "run",
            "runId": run.run_id,
            "sessionId": run.session_id,
            "seed": run.seed,
            "playerName": run.name,
            "score": run.score,
            "wave": run.wave,
            "ticks": run.ticks,
            "finalHash": run.final_hash,
            "inputsDigest": run.inputs_digest,
            "inputs": Binary(codec.pack(run.inputs)),
            "createdMs": run.created_ms,
            "ranked": run.ranked,
            "raceRunId": run.race_run_id,
            "botScore": run.bot_score,
        }
        if run.ranked:
            item["gsi1pk"] = LEADERBOARD
            item["gsi1sk"] = leaderboard_sort_key(run.score, run.created_ms)
        try:
            self.client.transact_write_items(
                TransactItems=[
                    {
                        "Update": {
                            "TableName": self.table,
                            "Key": _to_item({"pk": f"SESSION#{run.session_id}", "sk": "META"}),
                            "UpdateExpression": "SET runId = :rid",
                            "ConditionExpression": (
                                "attribute_exists(pk) AND attribute_not_exists(runId) AND expiresAt > :now"
                            ),
                            "ExpressionAttributeValues": _to_item({":rid": run.run_id, ":now": now}),
                        }
                    },
                    {
                        "Put": {
                            "TableName": self.table,
                            "Item": _to_item(item),
                            "ConditionExpression": "attribute_not_exists(pk)",
                        }
                    },
                    self._counter_update(run),
                ]
            )
        except ClientError as e:
            if e.response.get("Error", {}).get("Code") == "TransactionCanceledException":
                raise SessionConflictError(run.session_id) from e
            raise

    def _counter_update(self, run: Run) -> dict[str, Any]:
        """Add this run's statistics deltas to the one STATS item, in the same transaction."""
        deltas = stats.deltas(
            ranked=run.ranked,
            ticks=run.ticks,
            score=run.score,
            wave=run.wave,
            created_ms=run.created_ms,
            pairs=run.inputs,
        )
        names = {f"#c{i}": k for i, k in enumerate(deltas)}
        values = {f":c{i}": v for i, v in enumerate(deltas.values())}
        expr = "ADD " + ", ".join(f"#c{i} :c{i}" for i in range(len(deltas)))
        return {
            "Update": {
                "TableName": self.table,
                "Key": _to_item({"pk": STATS_PK, "sk": "META"}),
                "UpdateExpression": expr,
                "ExpressionAttributeNames": names,
                "ExpressionAttributeValues": _to_item(values),
            }
        }

    def get_counters(self) -> dict[str, int]:
        res = self.client.get_item(
            TableName=self.table, Key=_to_item({"pk": STATS_PK, "sk": "META"}), ConsistentRead=False
        )
        if "Item" not in res:
            return {}
        d = _from_item(res["Item"])
        return {k: int(v) for k, v in d.items() if k not in ("pk", "sk")}

    def get_run(self, run_id: str) -> Run | None:
        res = self.client.get_item(
            TableName=self.table, Key=_to_item({"pk": f"RUN#{run_id}", "sk": "META"}), ConsistentRead=True
        )
        if "Item" not in res:
            return None
        return self._run(_from_item(res["Item"]), with_inputs=True)

    def top_runs(self, limit: int) -> list[Run]:
        res = self.client.query(
            TableName=self.table,
            IndexName=GSI,
            KeyConditionExpression="gsi1pk = :lb",
            ExpressionAttributeValues=_to_item({":lb": LEADERBOARD}),
            ScanIndexForward=False,
            Limit=limit,
        )
        return [self._run(_from_item(i), with_inputs=False) for i in res.get("Items", [])]

    @staticmethod
    def _run(d: dict[str, Any], with_inputs: bool) -> Run:
        inputs = codec.unpack(bytes(d["inputs"].value)) if with_inputs and "inputs" in d else []
        return Run(
            run_id=d["runId"],
            session_id=d.get("sessionId", ""),
            seed=int(d.get("seed", 0)),
            name=d["playerName"],
            score=int(d["score"]),
            wave=int(d["wave"]),
            ticks=int(d["ticks"]),
            final_hash=d.get("finalHash", ""),
            inputs_digest=d.get("inputsDigest", ""),
            created_ms=int(d["createdMs"]),
            ranked=bool(d.get("ranked", "gsi1pk" in d)),
            race_run_id=d.get("raceRunId"),
            inputs=inputs,
            bot_score=int(d["botScore"]) if "botScore" in d else None,
        )
