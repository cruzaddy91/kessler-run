# kessler-sim

The Kessler Run simulation in Python (`kessler_sim`), an integer-for-integer port of
[`web/src/sim/`](../web/src/sim). The API uses it to replay every submitted run before it reaches
the leaderboard ([ADR 0004](../docs/adr/0004-server-side-replay-verification.md)). It has no runtime
dependencies.

If this package and the TypeScript simulation ever disagree, one of them is wrong, and the golden
replays in [`fixtures/replays`](../fixtures/replays) decide which.

## Modules

| Module | What it holds |
| :-- | :-- |
| `fixed.py` | Q16.16 math and JavaScript integer semantics (`i32` for `\|0`, `u32` for `>>>0`, `imul`, `sar`) |
| `trig.py` | The sine table, rebuilt with the same integer Taylor series as the TypeScript BigInt code |
| `rng.py` | mulberry32 |
| `state.py` | Ship, bullet, debris, and state records |
| `step.py` | `create_initial_state`, the pure `step`, and `advance`, its in-place twin for fast replays |
| `hash.py` | Fowler-Noll-Vo (FNV-1a) state hash |
| `replay.py` | Run-length encoding (RLE) and `replay(seed, pairs, hash_every=0, stop_at_game_over=False)` |

## Tests

```bash
uv sync --locked
KESSLER_REQUIRE_ORACLE=1 uv run pytest -q   # or `make test-sim` from the repository root
```

| Suite | What it proves |
| :-- | :-- |
| `test_golden.py` | Every golden replay (initial hash, every checkpoint hash, final hash, score, ticks) and the sine table fixture |
| `test_numeric.py` | The integer helpers against known JavaScript results, the mulberry32 golden sequence, trig cardinal points |
| `test_properties.py` | Hypothesis properties (determinism, pure `step` equals in-place replay, early stop agrees, RLE round trip) |
| `test_oracle.py` | Random seeds and input logs replayed here and in the TypeScript simulation through Node must agree |

The oracle tests start `node web/scripts/sim-oracle.mjs` once per session. Without Node they skip,
unless `KESSLER_REQUIRE_ORACLE=1` is set, as it is in `make test-sim` and CI.

## Benchmark and the run cap

`make bench` replays each golden fixture and a synthetic worst case (64 pieces of debris, the most
bullets in flight, a vulnerable ship) and prints ticks per second.

| Run | Ticks per second (M3 Pro, Python 3.12.11) |
| :-- | --: |
| Synthetic worst case | 17,042 |
| `turn-and-burn` | 126,000 |
| `pilot-steady` | 133,000 |
| `input-mash` | 161,000 |
| `pilot-reckless-game-over` | 422,000 |
| `idle-drift` | 643,000 |

The API caps runs at 72,000 ticks (20 minutes of play). At the worst-case rate a capped run replays
in about 4.2 s, inside the Lambda timeout of 20 s with room for a slower CPU.
