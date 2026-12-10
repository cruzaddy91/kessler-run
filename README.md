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
| **Status** | Phase 1, the playable game, ships to <https://d6ubgcr4yvwsu.cloudfront.net> on merge to `main` |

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

Add `?seed=<number>` to the address for a repeatable field. Sound is synthesized with the Web Audio
API and starts only after the first key press or tap. The game respects `prefers-reduced-motion`.

---

## Workflow

| Command | What it does |
| :-- | :-- |
| `make dev` | Vite dev server at <http://localhost:5173> |
| `make verify` | Lint, type check, unit, property, and golden replay tests, build, Terraform format and validate. The gate before every commit. |
| `make e2e` | End-to-end (E2E) tests with Playwright on the production build, in Chromium and WebKit at phone and desktop sizes. CI runs it too. |
| `make e2e-browsers` | Download the two Playwright browsers, once per machine |
| `make fixtures` | Regenerate the golden replays in [`fixtures/replays`](fixtures/replays). Only when the rules change on purpose. |
| `make deploy` | Build, publish to S3, invalidate CloudFront |
| `make smoke` | Check the live site, its security headers, and asset caching |

First-time AWS setup, run once by hand:

```bash
# 1. Bootstrap: state bucket, GitHub OIDC deploy role, cost budget
cp infra/bootstrap/terraform.example.tfvars infra/bootstrap/terraform.tfvars   # set budget_email
terraform -chdir=infra/bootstrap init
terraform -chdir=infra/bootstrap apply

# 2. Site: private bucket and CloudFront, state stored in the bootstrap bucket
terraform -chdir=infra/site init \
  -backend-config="bucket=$(terraform -chdir=infra/bootstrap output -raw state_bucket)"
terraform -chdir=infra/site apply

# 3. First publish and check
make deploy && make smoke
```

After that, every merge to `main` deploys through CI. Set once from the two stacks' outputs: secrets
`AWS_DEPLOY_ROLE_ARN` and `SITE_BUCKET` (both contain the account id, and public logs mask only
secrets), and variables `SITE_DISTRIBUTION_ID`, `SITE_URL`, and `DEPLOY_ENABLED=true`.

---

## Roadmap

| Phase | Status | Adds | Practices shown |
| :-- | :-- | :-- | :-- |
| 0 | Live | Scaffold, CI, infrastructure, deploy pipeline | Terraform, OIDC, CDN hardening, SHA-pinned CI, SAST |
| 1 | Done | Playable single-player game | Fixed-point simulation, fixed-timestep loop in a Web Worker, property tests, golden replays, cross-browser E2E |
| 2 | Next | Verified leaderboard and ghost races | FastAPI on Lambda, server-side replay verification, DynamoDB, OpenAPI, cross-language contract tests |
| 3 | Planned | Gameplay analytics | Event schema versioning, Firehose to a Parquet lake, Glue, Athena, dbt with data tests |
| 4 | Planned | AI pilot | Gymnasium environment, PPO, MLflow, ONNX in the browser, anomaly detection on submitted runs |
| 5 | Planned | Operations | SLOs, alarms, tracing, runbooks, load tests, a staged incident and postmortem |
| 6 | Planned | Live head-to-head | Authoritative WebSocket server on Fargate, client prediction, interpolation |

---

## Architecture

```mermaid
flowchart LR
  P[Player browser] -->|HTTPS| CF[CloudFront<br/>security headers]
  CF -->|Origin Access Control| S3[(Private S3 bucket)]
  GH[GitHub Actions] -->|OIDC, no stored keys| IAM[Deploy role<br/>main branch only]
  IAM -->|sync and invalidate| S3
  IAM --> CF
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

Later phases add the API, the data lake, and the model. The full target is in the
[roadmap](#roadmap).

---

## References

| Resource | Notes |
| :-- | :-- |
| [docs/adr](docs/adr) | Architecture decision records |
| [fixtures/replays](fixtures/replays) | Golden replays and their schema, the contract for every port of the simulation |
| [SECURITY.md](SECURITY.md) | Controls and how to report a vulnerability |
| [CHANGELOG.md](CHANGELOG.md) | Notable changes |
| [docs/process](docs/process) | Sprint log, error log, debrief |

---

*Last updated: 2026-12-10.*
