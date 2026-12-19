# ADR 0008: The AI pilot trains in the real simulation, through a Gymnasium environment

- Status: Accepted
- Date: 2026-12-16

## Context

Phase 4 adds an AI pilot: trained with reinforcement learning, run in the browser, and used to
generate bot runs for anomaly detection. A learning agent needs an environment with a reset, a step,
an observation, and a reward. The tempting shortcut is a simplified copy of the game written for
speed. A copy drifts from the rules, so a pilot trained on it would play a slightly different game,
and its runs would not verify.

## Decision

```mermaid
flowchart LR
  P[Policy] -->|turn, thrust, fire, shield| E[KesslerEnv]
  E -->|5 input bits, held 4 ticks| S[kessler_sim.advance]
  S --> E
  E -->|87 floats, reward| P
  E -->|input log, RLE| R[kessler_sim.replay: same hash and score]
```

**One simulation.** `ai/` (`kessler_ai.KesslerEnv`) drives `kessler_sim.advance`, the function the
API verifies with (ADR 0004). It keeps every input bit it sends, so the run so far is always an
ordinary input log. A test replays random episodes and requires the same final hash and score.

**Action.** `MultiDiscrete([3, 2, 2, 2])`: turn none, left, or right; thrust; fire; shield.
Every combination maps to a distinct 5-bit input. One decision is held for 4 ticks (15 decisions a
second), which a human can also manage. Stepping stops on the tick the game ends, so a log never
carries input after game over.

**Observation.** 87 float32 values in [-1, 1]: 15 for the ship (heading, velocity along and across
the nose, alive, timers, bullets, lives, wave, debris count) and 9 for each of the 8 nearest pieces
of debris (present, offset and distance, relative velocity along and across the nose, size). It is
expressed from the ship's point of view, so the policy does not have to learn every position on the
wrap-around field separately. Sorting is by exact integer squared distance with ties in simulation
order, and the heading comes from the simulation's integer sine table, so the TypeScript twin needed
in Phase 4c can rebuild the vector exactly.

**Reward.** Score gained in hundreds (a small piece is 1.0), minus 3.0 per tug lost. A per-step
survival bonus exists but defaults to 0. Episodes end at game over (terminated) or at 72,000 ticks,
the API's run cap (truncated).

**Measured.** About 26,000 decisions a second on one Apple M3 Pro core, so 10 million training steps
is minutes per core. A random policy scores a mean of 5,831 over 20 episodes, the floor for 4b.

## Alternatives

- **A float re-implementation for speed.** Rejected: the pilot would learn different rules, and its
  runs would fail verification.
- **Pixels as the observation.** Rejected: rendering costs more than stepping, and the policy would
  have to rediscover geometry the simulation already knows.
- **One action per tick.** Rejected: four times the decisions for little gain, and reaction times no
  person has, which would also make Phase 4d's bot runs too easy to spot.

## Consequences

- Any rule change in the simulation reaches the environment automatically. A trained model may need
  retraining after one, and the model card records the simulation version it was trained on.
- The observation is a contract between Python and TypeScript from Phase 4c on, tested on fixtures.
- AI runs replay like human runs, so they can be raced as ghosts and must be kept off the ranked
  leaderboard on purpose (Phase 4c).
