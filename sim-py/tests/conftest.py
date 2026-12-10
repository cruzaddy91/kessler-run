"""Shared paths and the TypeScript oracle process for the sim-py tests."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

REPO = Path(__file__).resolve().parents[2]
REPLAYS = REPO / "fixtures" / "replays"
TRIG = REPO / "fixtures" / "trig" / "sin_q16_1024.json"
ORACLE = REPO / "web" / "scripts" / "sim-oracle.mjs"


def load_fixtures() -> list[dict[str, Any]]:
    return [json.loads(p.read_text()) for p in sorted(REPLAYS.glob("*.json"))]


class Oracle:
    """A long-lived Node process running the TypeScript simulation (web/scripts/sim-oracle.mjs)."""

    def __init__(self, node: str) -> None:
        self._proc = subprocess.Popen(  # noqa: S603 - fixed argv, no shell
            [node, "--no-warnings", str(ORACLE)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self._next = 0

    def replay(self, seed: int, inputs: list[list[int]], hash_every: int = 0) -> dict[str, Any]:
        assert self._proc.stdin is not None and self._proc.stdout is not None
        self._next += 1
        req = {"id": self._next, "seed": seed, "inputs": inputs, "hashEvery": hash_every}
        self._proc.stdin.write(json.dumps(req) + "\n")
        self._proc.stdin.flush()
        line = self._proc.stdout.readline()
        if not line:
            raise RuntimeError("oracle process exited")
        res = json.loads(line)
        if res.get("id") != self._next or "error" in res:
            raise RuntimeError(f"oracle error: {res}")
        return res

    def close(self) -> None:
        if self._proc.stdin:
            self._proc.stdin.close()
        self._proc.wait(timeout=10)


@pytest.fixture(scope="session")
def oracle() -> Iterator[Oracle]:
    node = shutil.which("node")
    if node is None:
        # CI sets KESSLER_REQUIRE_ORACLE=1 so a missing Node fails the job instead of skipping.
        if os.environ.get("KESSLER_REQUIRE_ORACLE") == "1":
            pytest.fail("node is required for the cross-language oracle tests")
        pytest.skip("node not installed; the cross-language oracle tests need it")
    o = Oracle(node)
    try:
        yield o
    finally:
        o.close()
