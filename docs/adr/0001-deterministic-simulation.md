# ADR 0001: One deterministic simulation, integer math only

- Status: Accepted
- Date: 2026-12-09

## Context

The same game has to run in three places. The browser plays it, the API replays a submitted run to
verify the score, and the reinforcement-learning agent trains on it. If the three disagree by even one
bit, a legitimate score is rejected or a replay drifts into a different game.

IEEE 754 floating point is deterministic for a single operation, but results differ across engines,
compilers, and CPUs once transcendental functions (`Math.sin`), fused multiply-add, or different
evaluation orders are involved. JavaScript and Python do not promise the same `sin` to the last bit.

## Decision

- All game state uses integers. Positions and velocities are Q16.16 fixed point (16 integer bits, 16
  fraction bits) held in 32-bit integers.
- Trigonometry uses a precomputed integer lookup table shipped with both implementations, never a math
  library call.
- Randomness comes from a seeded 32-bit generator (mulberry32) using only `Math.imul`, shifts, and
  `>>> 0` in TypeScript, masked to 32 bits in Python.
- The simulation advances in fixed ticks (60 per second) driven by recorded inputs. Rendering reads the
  state and never writes it.
- A shared set of golden replays (seed plus input log plus expected state hash per tick) is the contract.
  CI fails if either implementation diverges from any fixture.

## Consequences

- Scores can be verified server side without trusting the client.
- The Python port is a second implementation to maintain, held honest by the golden fixtures.
- Fixed point limits range and precision. The play field fits easily in 16 integer bits.
