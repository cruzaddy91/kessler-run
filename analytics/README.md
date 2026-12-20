# analytics

dbt models over the Kessler Run gameplay lake ([ADR 0007](../docs/adr/0007-gameplay-data-lake.md)).

| Path | What it holds |
| :-- | :-- |
| `schema/events_v1.json` | The record contract the API, Glue, and dbt must agree on |
| `models/staging` | `stg_events` (deduplicated), `stg_client_events`, `stg_verified_runs` |
| `models/marts` | `fct_runs`, `daily_activity`, `screen_funnel`, `wave_distribution`, `bot_flags` ([ADR 0011](../docs/adr/0011-bot-score-on-submitted-runs.md)) |
| `tests` | Singular tests: possible numbers, fields per kind, no future dates, reconciliation |
| `seed/make_sample.py` | Deterministic sample Parquet in the layout Firehose writes |

## Run it on sample data

```bash
make test-dbt
```

This builds every model and runs every test on DuckDB, then builds a corrupt sample and requires the
tests to fail.

## Run it on the real lake

Needs `infra/lake` applied and some traffic. Credentials come from the usual AWS environment.

```bash
export KESSLER_ATHENA_TABLE=$(terraform -chdir=../infra/lake output -raw events_table)
export KESSLER_ATHENA_WORKGROUP=$(terraform -chdir=../infra/lake output -raw workgroup)
export KESSLER_ATHENA_RESULTS=$(terraform -chdir=../infra/lake output -raw results_location)
uv run dbt build --profiles-dir . --target athena --vars "{lake_events_table: $KESSLER_ATHENA_TABLE}"
```

Queries run in the lake's Athena workgroup, which cancels any query that scans more than 100 MB.
