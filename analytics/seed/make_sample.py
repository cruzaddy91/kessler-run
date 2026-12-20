"""Write deterministic sample lake files for the dbt tests (DuckDB target).

    uv run python seed/make_sample.py OUT_DIR [--corrupt]

Layout and types mirror what Firehose writes: OUT_DIR/events/dt=YYYY-MM-DD/part-0.parquet, columns from
schema/events_v1.json. The sample includes one duplicated record, as at-least-once delivery would. With
--corrupt it adds rows the model tests must reject, which proves the tests can fail.
"""

from __future__ import annotations

import argparse
import json
import random
import uuid
from datetime import UTC, datetime
from pathlib import Path

import duckdb

SCHEMA = json.loads((Path(__file__).resolve().parent.parent / "schema" / "events_v1.json").read_text())
TYPES = {"string": "VARCHAR", "int": "INTEGER", "bigint": "BIGINT", "boolean": "BOOLEAN", "double": "DOUBLE"}
DAYS = ["2026-12-09", "2026-12-10", "2026-12-11"]


def ms(day: str, second: int) -> int:
    return int(datetime.fromisoformat(day).replace(tzinfo=UTC).timestamp() * 1000) + second * 1000


def rows(rng: random.Random, corrupt: bool) -> list[dict]:
    out: list[dict] = []

    def base(kind: str, when: int) -> dict:
        return {
            "event_id": uuid.UUID(int=rng.getrandbits(128)).hex,
            "schema_version": 1,
            "kind": kind,
            "occurred_ms": when,
        }

    for day in DAYS:
        for i in range(14):
            when = ms(day, 100 + i * 37)
            ticks = rng.randint(600, 6000)
            out.append(
                base("run_verified", when)
                | {
                    "run_id": f"{day[-2:]}{i:02d}" + "x" * 12,
                    "ranked": rng.random() > 0.2,
                    "score": rng.randint(0, 9000),
                    "wave": rng.randint(1, 9),
                    "ticks": ticks,
                    "thrust_ticks": rng.randint(0, ticks),
                    "fire_ticks": rng.randint(0, ticks),
                    "turn_ticks": rng.randint(0, ticks),
                    "replay_ms": round(rng.uniform(5, 90), 1),
                    # Every seventh run has too little input to judge; a few of the rest look like bots.
                    "bot_score": None if i % 7 == 0 else rng.choice([0, 0, 0, 12, 35, 67, 100]),
                }
            )
            out.append(
                base("client_event", when - 30) | {"event_name": "run_start", "mode": rng.choice(["solo", "race"])}
            )
        for i in range(30):
            out.append(
                base("client_event", ms(day, 50 + i * 11))
                | {"event_name": "screen_view", "screen": rng.choice(["title", "board", "stats", "over"])}
            )
        out.append(base("client_event", ms(day, 4000)) | {"event_name": "submit_failed", "code": "offline"})
    out.append(dict(out[3]))  # a duplicate delivery of one record
    if corrupt:
        out.append(
            base("run_verified", ms(DAYS[0], 9000))
            | {
                "run_id": "bad" + "0" * 13,
                "ranked": True,
                "score": -5,
                "wave": 0,
                "ticks": 90_000,
                "thrust_ticks": 1,
                "fire_ticks": 1,
                "turn_ticks": 1,
                "replay_ms": 1.0,
                "bot_score": 101,
            }
        )
        out.append(base("client_event", ms(DAYS[0], 9001)) | {"event_name": "screen_view", "screen": "<script>"})
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--corrupt", action="store_true")
    args = ap.parse_args()
    data = rows(random.Random(20261211), args.corrupt)  # noqa: S311 - sample data, not security
    cols = [c["name"] for c in SCHEMA["columns"]]
    # Column names and types come from the committed schema file, never from input.
    ddl = ", ".join(f"{c['name']} {TYPES[c['type']]}" for c in SCHEMA["columns"])
    con = duckdb.connect()
    con.execute(f"create table events ({ddl})")
    for r in data:
        marks = ", ".join("?" for _ in cols)
        con.execute(f"insert into events values ({marks})", [r.get(c) for c in cols])  # noqa: S608
    out = Path(args.out)
    for day in DAYS:
        d = out / "events" / f"dt={day}"
        d.mkdir(parents=True, exist_ok=True)
        lo, hi = ms(day, 0), ms(day, 86_399)
        target = d / "part-0.parquet"
        # Integers computed above and a path we built; nothing here comes from input.
        con.execute(
            f"copy (select * from events where occurred_ms between {lo} and {hi}) to '{target}' (format parquet)"  # noqa: S608
        )
    print(f"wrote {len(data)} rows to {out}")


if __name__ == "__main__":
    main()
