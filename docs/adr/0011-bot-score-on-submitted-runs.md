# ADR 0011: Score submitted runs for bot-like input, and only flag

- Status: Accepted
- Date: 2026-12-19

## Context

Replay verification (ADR 0004) proves that a run happened. It does not prove that a person played it.
The API refuses runs the client marks as AI (ADR 0010), but a modified client can leave the mark off,
and the trained pilot averages 47,395 points. Phase 4d has to notice such runs.

The Phase 4 plan called for an Isolation Forest scored against human runs from the lake and bot runs
from our own pilots. On 2026-12-19 the live API had **zero verified runs**, so there is no human data.
A model trained only on our bots would learn what our bots look like, not what a person looks like,
and any false positive rate quoted for it would be invented.

## Decision

```mermaid
flowchart LR
  L[Input log of a verified run] --> F[features: one pass over the pairs]
  F --> A[beat] --> M[largest of three ramps, 0 to 100]
  F --> B[blips] --> M
  F --> C[steering] --> M
  M --> D[(DynamoDB botScore)]
  M --> K[(Lake bot_score)] --> Q[dbt: bot_flagged, bot_flags]
  M -.->|never| R[Response, rank, rejection]
```

**Limits of human hands, not a trained model.** `api/src/kessler_api/botscore.py` measures three
things in the input log. Each rises from no suspicion to certain along a straight line.

| Signal | What it measures | None at | Certain at |
| :-- | :-- | --: | --: |
| `beat` | Share of key changes that land on one beat of every 4 to 8 ticks | 60% | 90% |
| `blips` | Share of key presses that last one tick (17 ms) | 20% | 60% |
| `steering` | Turn, thrust, and shield changes per second, fire left out | 8 | 16 |

The score is the largest of the three, so hiding one habit does not hide the others and every flag
has one plain reason. 50 or more counts as flagged. A run with fewer than 60 ticks where a key
changed gets no score: null means not judged, not human.

**Flag, never punish.** The score does not reject a run, move its rank, or appear in any response,
the statistics page, or the OpenAPI document. It goes to the run's DynamoDB item, the log line, and
the lake. A false positive therefore costs a player nothing, and a bot author gets no feedback.

**Devices are not bots.** A phone with timers throttled to 30 or 20 Hz applies a real player's keys on
beats of 2 or 3 ticks, so those beats are not checked. Mashing fire is something people do, so fire
does not count as steering. Tests cover both with made-up players.

**The lake gains one column.** `bot_score` is nullable and last in `events_v1`, so it stays schema
version 1 and older rows read as null. The flag itself is computed in dbt from `bot_flag_at`, which a
test keeps equal to the API's `FLAG_AT`, so the threshold can move without rewriting history.

## What it catches

`make ai-bots` flies bots and scores them with the shipped code. These are 500 games for each kind, on
seeds not used while choosing the limits.

| Bot | Flagged | Mean game score |
| :-- | --: | --: |
| Scripted pilot | 100% | 36,186 |
| Random play | 100% | 6,025 |
| Trained pilot | 100% | 48,463 |
| Trained pilot, deciding every 3 to 8 ticks | 98.6% | 41,212 |
| Trained pilot, each action 0 to 6 ticks late | 95.8% | 30,135 |
| Trained pilot behind slow hands | **0%** | 6,529 |

The last row is the limit. Given about 14 ticks of reaction time and keys held at least 4 ticks, this
bot passes, and it also plays about as badly as random play. A pilot trained with those limits from
the start would likely play better and still pass.

## Alternatives

- **Isolation Forest now.** Rejected for lack of human runs. Revisit at a few hundred verified runs;
  the lake already holds what is needed to find them, and DynamoDB holds their input logs.
- **Reaction time to new debris.** In the plan, and harder to fake, but it needs the game state on
  every tick, which means a change to the replay loop that decides whether runs are valid. Deferred.
- **Input entropy.** Rejected. Jittered bots have more varied holds than the plain ones, so it
  separated disguise, not people.
- **Refusing or hiding flagged runs.** Rejected while the false positive rate is unknown.

## Consequences

- **The false positive rate is unmeasured.** Made-up players in the tests pass, but they are not
  evidence about people. Check the flags against real runs before anything acts on them.
- The worst case log (a change on each of 72,000 ticks) takes 63 ms to score on a laptop, against
  seconds for its replay.
- `infra/lake` must be applied before dbt reads the new column on Athena. The API can deploy first,
  because the JSON reader ignores a field the table does not list.
- The source is public, so a determined bot author can read these limits.
