# ADR 0006: Statistics from verified runs, and versioned client events

- Status: Accepted
- Date: 2026-12-11

## Context

Phase 3 begins gameplay analytics. Two kinds of data are wanted: how the game is really played, and
how players move through the screens. They differ in trust. A run the server replayed is fact. An
event the browser reports is a claim.

## Decision

**Statistics come only from verified runs.** Each accepted run adds a fixed set of counter deltas
(`stats.deltas`) to one DynamoDB item, `STATS#global`, as a third action in the transaction that
already marks the session used and stores the run. Counters are runs, ranked runs, ticks, score,
ticks with thrust, fire, and turn held, one counter per final wave (capped at 50), and one per UTC
day. `GET /v1/stats` is one `GetItem`. No scan, no new index, no new IAM permission.

Because the update shares the transaction, a rejected run, a retried run, and a lost race never
count, and a run never lands without its counters.

**Client events are logged, not stored.** `POST /v1/events` takes `{schemaVersion: 1, events: [...]}`
with at most 20 events. Event names and every field value are allowlisted by pattern, extra fields
are refused, so no free text can enter a log. Each event becomes one JSON log line. CloudWatch Logs
is the sink until the Phase 3 lake exists, and the envelope version is what a Firehose consumer will
key on.

**Telemetry never costs the game.** The client sends events only after some API call has succeeded,
stops after one failed send, and never awaits or throws. A down API is therefore not probed by
telemetry and keeps the request budget the API-down tests enforce.

## Consequences

- Hot item. Every verified run writes `STATS#global`. DynamoDB allows about 1,000 writes per second
  per item, and the run cap makes a verified run take seconds, so this is far above any real load.
  Past that, shard the item by a random suffix and sum on read.
- Item growth. One attribute per UTC day, about 365 a year, plus up to 50 wave counters, stays far
  under the 400 KB limit.
- Counters cannot be rebuilt from runs without a scan. Runs carry the full input log, so a rebuild
  job is possible if a counter definition changes.
- Input mix counts ticks with a key held, not key presses. It is exact and cheap, and it stays
  deterministic because it reads the run-length encoded log, not the simulation.
- The simulation is untouched, so every golden replay still holds.
