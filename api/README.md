# kessler-api

The Kessler Run leaderboard API (`kessler_api`). FastAPI, run on AWS Lambda through Mangum, with
every submitted run replayed in [`kessler_sim`](../sim-py) before it is stored. The trust model is
in [ADR 0004](../docs/adr/0004-server-side-replay-verification.md) and the storage design in
[ADR 0005](../docs/adr/0005-dynamodb-single-table.md). The contract is
[`openapi.json`](openapi.json), regenerated with `make openapi` and checked by the tests.

## Endpoints

| Method and path | Purpose | Main error codes |
| :-- | :-- | :-- |
| `POST /v1/sessions` | Start a run. The server picks the seed, or reuses a ghost's seed when `raceRunId` is given | `run_not_found` |
| `POST /v1/runs` | Submit a finished run for verification | `session_not_found`, `session_expired`, `session_used`, `run_too_long`, `tick_count_mismatch`, `run_not_finished`, `trailing_input`, `verification_failed` |
| `GET /v1/leaderboard?limit=` | Top ranked runs, best first (1 to 50, default 10) | `invalid_request` |
| `GET /v1/runs/{id}/ghost` | A run's seed and inputs, for a ghost race | `run_not_found` |

Every error has one shape, `{"error": {"code", "message", "requestId", "details"?}}`. Validation
errors list where the problem is but never echo the input back.

Each accepted run also gets a private bot score from its input log (`botscore.py`,
[ADR 0011](../docs/adr/0011-bot-score-on-submitted-runs.md)). It is stored for analysis and never
changes the answer, the rank, or anything a client can read.

## Layout

```mermaid
flowchart LR
  H[lambda_handler.py<br/>Mangum] --> APP[app.py<br/>routes]
  U[uvicorn, local] --> APP
  APP --> MW[middleware.py<br/>request id, body limit, access log]
  APP --> SVC[service.py<br/>verify, rank, race]
  SVC --> SIM[kessler_sim.replay]
  SVC --> BOT[botscore.py<br/>flag only]
  SVC --> REPO{repository}
  REPO --> MEM[memory.py<br/>local and E2E]
  REPO --> DDB[dynamodb.py<br/>single table]
```

## Settings

| Variable | Default | Meaning |
| :-- | :-- | :-- |
| `KESSLER_REPOSITORY` | `memory` | `memory` or `dynamodb` |
| `KESSLER_TABLE` | unset | DynamoDB table name, required with `dynamodb` (Terraform sets `kessler-run`) |
| `AWS_REGION` | `us-east-1` | Region for DynamoDB (Lambda sets it) |
| `KESSLER_MAX_TICKS` | `72000` | Longest run that is verified, at most 72,000 |
| `KESSLER_SESSION_TTL_SECONDS` | `21600` | How long a session accepts a run (6 hours) |
| `KESSLER_MAX_BODY_BYTES` | `655360` | Largest request body (640 KiB) |
| `KESSLER_DEV_FIXED_SEED` | unset | Memory repository only. Every session gets this seed, for E2E tests |

## Local use

```bash
uv sync --locked
uv run pytest -q            # 223 tests, memory and DynamoDB (moto)
make -C .. api-dev          # http://127.0.0.1:8787, `make dev` proxies /v1 to it
make -C .. lambda-zip       # build/lambda/kessler-run-api.zip for arm64 Lambda
```
