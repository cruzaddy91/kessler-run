# ADR 0007: Gameplay data lake, direct from the API to Firehose, modeled in dbt

- Status: Accepted
- Date: 2026-12-11

## Context

Phase 3a counts verified runs and logs client events, but a log line is not a dataset. Questions
such as "which wave do ranked players quit on" or "how often does a submit fail, by day" need
history, a schema, and SQL, at a hobby budget.

## Decision

```mermaid
flowchart LR
  A[API Lambda] -->|PutRecord, one JSON line| F[Firehose]
  F -->|JSON to Parquet, Glue schema| S[(S3 events/dt=YYYY-MM-DD)]
  S --> G[Glue table, partition projection]
  G --> Q[Athena workgroup, 100 MB scan cap]
  Q --> D[dbt: staging, marts, tests]
```

**The API delivers records directly.** After a run is verified and committed, and for each client
event, the service hands a record to a sink. The production sink calls Firehose `PutRecord`. The
alternative, a CloudWatch Logs subscription, would make the lake depend on log line formats, so a
logging change could silently break analytics.

**Delivery never decides a request.** The sink has 1 s connect and 2 s read timeouts, one retry,
and swallows every failure into a `lake_put_failed` log line. A Firehose outage loses lake rows and
nothing else. Client events are also still written to the log, so an outage loses no event outright.

**One table, two kinds of row.** Firehose converts to Parquet against exactly one Glue table, so
client events and verified runs share `events`, told apart by `kind`, with nulls where a field does
not apply. The envelope carries `schema_version`, so a v2 can run beside v1.

**One schema, three copies, one test.** `analytics/schema/events_v1.json` is the contract. The API's
`lake.COLUMNS` and the Glue columns in `infra/lake` must equal it, and tests fail when they differ.

**No identity.** Records hold no player name, session id, or network address. A run is identified by
its random `run_id`.

**Partitioned by ingestion day with projection.** Firehose writes `events/dt=YYYY-MM-DD/`. Athena
partition projection derives the partitions from a date range, so there is no crawler and no
repair step, and a new day is queryable at once.

**Cost guards.** On-demand pricing everywhere. The Athena workgroup enforces its own result location
and cancels any query that would scan more than 100 MB. Firehose buffers 5 minutes. S3 expires files
after 400 days, query results after 30.

**dbt on views.** Staging deduplicates on `event_id` (Firehose is at least once) and splits the two
kinds. Marts are `fct_runs`, `daily_activity`, `screen_funnel`, and `wave_distribution`. Tests cover
keys, accepted values, possible numbers, field-per-kind rules, and a reconciliation of the daily
table to the runs.

**Tested without AWS.** `make test-dbt` runs the same models on DuckDB against sample Parquet in
the layout Firehose writes. The SQL sticks to forms both engines share, and one macro dispatches the
epoch-to-timestamp conversion. The same command runs a corrupt sample that the tests must reject,
which proves they can fail.

## Consequences

- **Not proven on Athena or Firehose.** Nothing here is applied. The Firehose JSON-to-Parquet step,
  the Glue projection, and the Athena dialect are validated by Terraform and by DuckDB only. The
  first apply needs one real run through the stack, then `dbt build --target athena`.
- **Latency.** Each verified run and each event batch adds one Firehose call, typically tens of
  milliseconds, inside the request.
- **Small files.** At this volume Firehose writes few, tiny Parquet files. That is harmless at
  this scale. If volume grew, a compaction job would be the fix.
- **Late and duplicate data.** Dedup is by `event_id` over the whole table. At larger scale, make the
  staging model incremental.
