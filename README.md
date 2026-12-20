# Kessler Run

<p align="center">
  <a href="https://github.com/cruzaddy91/kessler-run/actions/workflows/ci.yml"><img src="https://github.com/cruzaddy91/kessler-run/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/cruzaddy91/kessler-run/actions/workflows/codeql.yml"><img src="https://github.com/cruzaddy91/kessler-run/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-555555?style=flat-square" alt="MIT License" /></a>
</p>

<p align="center"><strong>An original space shooter, built end to end</strong> · <code>kessler-run</code></p>

---

## Contents

| Section | Purpose |
| :-- | :-- |
| [Overview](#overview) | What this is and why it exists |
| [Play](#play) | Controls and rules |
| [Workflow](#workflow) | Run, test, and deploy |
| [Roadmap](#roadmap) | The phases and what each one adds |
| [Architecture](#architecture) | How the pieces fit |
| [References](#references) | Decisions, security, process logs |

---

## Overview

| Field | Value |
| :-- | :-- |
| **What** | A browser space shooter. One ship, a wrap-around field, and orbital debris that breaks into more debris every time it is hit. |
| **Why** | To take one small game through the whole lifecycle a production team runs: design, build, test, deploy, operate, and maintain. |
| **Owner** | Addy Cruz |
| **Status** | Phase 2, the verified leaderboard and ghost races, ships to <https://d6ubgcr4yvwsu.cloudfront.net> on merge to `main` |

The name comes from Kessler syndrome, where one collision in orbit creates debris that causes more
collisions. That is the core loop of the game.

I first built a game in this genre in a data structures course, on top of starter code the course
provided. This one starts from an empty repository. Every line, every decision, and every piece of
infrastructure is mine, and the [decision records](docs/adr) explain why each choice was made.

> [!IMPORTANT]
> One deterministic simulation drives everything. The browser plays it, the API replays submitted runs
> to verify scores, and the AI pilot trains on it. See [ADR 0001](docs/adr/0001-deterministic-simulation.md).

---

## Play

You fly a salvage tug in low orbit. Each piece of debris you hit breaks into smaller pieces, as in a
real collision cascade, until the smallest pieces are destroyed. Clear the field to start the next
wave, which brings more pieces moving faster.

| Action | Keyboard | Phone |
| :-- | :-- | :-- |
| Turn | `A` `D` or left and right arrows | Left pads |
| Thrust | `W` or up arrow | Thrust pad |
| Fire | `Space` | Fire pad |
| Shield (1.5 s, then recharges) | `S`, down arrow, or `Shift` | Shield pad |
| Pause | `P` or `Esc`, or switch tabs | Pause button |
| Mute | `M` | Speaker button |

| Rule | Value |
| :-- | :-- |
| Tugs | 3, plus one every 10,000 points (up to 5) |
| Salvage | Large 25, medium 50, small 100 |
| After a respawn | 2.5 s of invulnerability |
| Waves | Wave *n* starts with 3 + *n* large pieces (up to 11), each wave faster up to a cap |

At game over, enter a name to submit the run. The server replays it before it reaches the
[leaderboard](#architecture), so every listed score was really played. Pick **Race** on any
leaderboard row to fly the same field against that player's ghost, drawn as a translucent tug. Ghost
races are verified but not ranked. When the leaderboard is unreachable, the game plays on and keeps
your best score on the device. **Stats** on the title screen charts every verified run (totals, where runs
end, runs per day, and how much of the time players thrust, fire, and turn), counted by the server so a
client cannot inflate it ([ADR 0006](docs/adr/0006-verified-stats-and-versioned-events.md)).

Add `?seed=<number>` to the address for a repeatable field (custom seeds are never ranked). Sound is synthesized with the Web Audio
API and starts only after the first key press or tap. The game respects `prefers-reduced-motion`.

---

## Workflow

| Command | What it does |
| :-- | :-- |
| `make dev` | Vite dev server at <http://localhost:5173> |
| `make verify` | Lint, type check, unit, property, and golden replay tests in TypeScript and Python, API tests, build, Terraform format and validate. The gate before every commit. |
| `make api-dev` | Local API at <http://127.0.0.1:8787> with an in-memory store. `make dev` proxies `/v1` to it. |
| `make e2e` | End-to-end (E2E) tests with Playwright on the production build, in Chromium and WebKit at phone and desktop sizes, against a local API it starts itself. CI runs it too. |
| `make e2e-browsers` | Download the two Playwright browsers, once per machine |
| `make fixtures` | Regenerate the golden replays in [`fixtures/replays`](fixtures/replays). Only when the rules change on purpose. |
| `make ai-bots` | Fly 200 games with each kind of bot and report how many the API's bot score flags ([ADR 0011](docs/adr/0011-bot-score-on-submitted-runs.md)) |
| `make bench` | Replay benchmark behind the 72,000-tick run cap ([ADR 0004](docs/adr/0004-server-side-replay-verification.md)) |
| `make openapi` | Regenerate [`api/openapi.json`](api/openapi.json) from the FastAPI app |
| `make lambda-zip` | Build the arm64 Lambda zip at `build/lambda/kessler-run-api.zip` |
| `make deploy` | Build, publish to S3, invalidate CloudFront |
| `make smoke` | Check the live site, its security headers, and asset caching |
| `make smoke-api` | Check the live API through CloudFront, read only |

The Python packages use [uv](https://docs.astral.sh/uv/) and Python 3.12.11, each with its own
locked environment (`sim-py/uv.lock`, `api/uv.lock`). `make verify` creates both.

First-time AWS setup, run once by hand:

```bash
# 1. Bootstrap: state bucket, GitHub OIDC deploy role, cost budget
cp infra/bootstrap/terraform.example.tfvars infra/bootstrap/terraform.tfvars   # set budget_email
terraform -chdir=infra/bootstrap init
terraform -chdir=infra/bootstrap apply

# 2. API: DynamoDB, Lambda from the local zip, HTTP API, state in the bootstrap bucket
STATE_BUCKET="$(terraform -chdir=infra/bootstrap output -raw state_bucket)"
make lambda-zip
terraform -chdir=infra/api init -backend-config="bucket=$STATE_BUCKET"
terraform -chdir=infra/api apply

# 3. Site: private bucket and CloudFront, with /v1/* routed to the API from step 2
terraform -chdir=infra/site init -backend-config="bucket=$STATE_BUCKET"
terraform -chdir=infra/site apply -var "state_bucket=$STATE_BUCKET"

# 4. First publish and check
make deploy && make smoke && make smoke-api
```

After that, every merge to `main` deploys through CI. Set once from the two stacks' outputs: secrets
`AWS_DEPLOY_ROLE_ARN` and `SITE_BUCKET` (both contain the account id, and public logs mask only
secrets), and variables `SITE_DISTRIBUTION_ID`, `SITE_URL`, and `DEPLOY_ENABLED=true`. For the API,
set variables `API_FUNCTION_NAME` (the `function_name` output of `infra/api`) and
`API_DEPLOY_ENABLED=true`; CI then ships the Lambda code after the site and smoke tests `/v1`.

---

## Roadmap

| Phase | Status | Adds | Practices shown |
| :-- | :-- | :-- | :-- |
| 0 | Live | Scaffold, CI, infrastructure, deploy pipeline | Terraform, OIDC, CDN hardening, SHA-pinned CI, SAST |
| 1 | Live | Playable single-player game | Fixed-point simulation, fixed-timestep loop in a Web Worker, property tests, golden replays, cross-browser E2E |
| 2 | Done | Verified leaderboard and ghost races | FastAPI on Lambda, server-side replay verification, DynamoDB, OpenAPI, cross-language contract tests |
| 3 | 3a live, 3b built | Gameplay analytics (3a telemetry and stats page; 3b the lake, not yet applied) | Event schema versioning, Firehose to a Parquet lake, Glue, Athena, dbt with data tests |
| 4 | 4a to 4c live, 4d built | AI pilot (4a the Gymnasium environment, 4b PPO training with MLflow and ONNX, 4c Watch the AI and Race the AI in the browser; 4d a bot score on submitted runs) | Gymnasium environment, PPO, MLflow, ONNX in the browser, anomaly detection on submitted runs |
| 5 | Planned | Operations | SLOs, alarms, tracing, runbooks, load tests, a staged incident and postmortem |
| 6 | Planned | Live head-to-head | Authoritative WebSocket server on Fargate, client prediction, interpolation |

---

## Architecture

```mermaid
flowchart LR
  P[Player browser] -->|HTTPS| CF[CloudFront<br/>security headers]
  CF -->|Origin Access Control| S3[(Private S3 bucket)]
  CF -->|/v1/*, uncached| GW[API Gateway<br/>HTTP API, throttled]
  GW --> L[Lambda, arm64<br/>FastAPI plus kessler_sim]
  L -->|replay every run| L
  L --> DB[(DynamoDB<br/>sessions, runs, leaderboard index)]
  GH[GitHub Actions] -->|OIDC, no stored keys| IAM[Deploy role<br/>main branch only]
  IAM -->|sync and invalidate| S3
  IAM --> CF
  IAM -->|update function code| L
```

A score reaches the leaderboard only after the server replays it ([ADR 0004](docs/adr/0004-server-side-replay-verification.md)).
The browser and the API share the same origin, so the Content Security Policy stays at
`connect-src 'self'`.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API (Lambda)
  participant D as DynamoDB
  B->>A: POST /v1/sessions
  A->>D: put session (server-chosen seed, expires in 6 h)
  A-->>B: sessionId, seed
  Note over B: play the seed, record inputs (RLE)
  B->>A: POST /v1/runs (inputs, ticks, score, final hash, name)
  A->>A: replay in kessler_sim, must end in game over on the last tick
  A->>D: transaction, mark session used and put run
  A-->>B: verified, rank
  B->>A: GET /v1/leaderboard, GET /v1/runs/{id}/ghost
```

In the browser, the simulation runs in a Web Worker on a fixed 60 Hz timestep, and the main thread
only sends input and draws. See [ADR 0003](docs/adr/0003-worker-fixed-timestep-interpolation.md).

```mermaid
flowchart LR
  K[Keys and touch pads] -->|input bits| M[Main thread]
  M -->|held and pulse bits| W[Worker<br/>fixed-timestep Runner]
  W -->|step, 60 ticks per second| S[sim/<br/>Q16.16 integers, pure step]
  W -->|newest state and events| M
  M -->|interpolated draw| C[Canvas]
  M -->|events| A[Web Audio]
  W -->|seed plus recorded inputs<br/>at game over| R[Run record]
  F[(fixtures/replays<br/>golden runs)] -->|replay must match every hash| S
```

In a ghost race the worker steps a second simulation from the ghost's recorded inputs on the same
seed, one tick for every live tick, and the renderer draws it beside the player.

Later phases add the data lake and the model. The full target is in the
[roadmap](#roadmap).

---

## References

| Resource | Notes |
| :-- | :-- |
| [docs/adr](docs/adr) | Architecture decision records |
| [fixtures/replays](fixtures/replays) | Golden replays and their schema, the contract for every port of the simulation |
| [sim-py](sim-py) | The Python port of the simulation, its contract tests, and the replay benchmark |
| [analytics](analytics) | dbt models over the gameplay lake, tested on DuckDB ([ADR 0007](docs/adr/0007-gameplay-data-lake.md)) |
| [api](api) and [api/openapi.json](api/openapi.json) | The leaderboard API and its OpenAPI document |
| [SECURITY.md](SECURITY.md) | Controls and how to report a vulnerability |
| [CHANGELOG.md](CHANGELOG.md) | Notable changes |
| [docs/process](docs/process) | Sprint log, error log, debrief |

---

*Last updated: 2026-12-10.*
