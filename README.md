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
| **Status** | Phase 0 live at <https://d6ubgcr4yvwsu.cloudfront.net> |

The name comes from Kessler syndrome, where one collision in orbit creates debris that causes more
collisions. That is the core loop of the game.

I first built a game in this genre in a data structures course, on top of starter code the course
provided. This one starts from an empty repository. Every line, every decision, and every piece of
infrastructure is mine, and the [decision records](docs/adr) explain why each choice was made.

> [!IMPORTANT]
> One deterministic simulation drives everything. The browser plays it, the API replays submitted runs
> to verify scores, and the AI pilot trains on it. See [ADR 0001](docs/adr/0001-deterministic-simulation.md).

---

## Workflow

| Command | What it does |
| :-- | :-- |
| `make dev` | Vite dev server at <http://localhost:5173> |
| `make verify` | Lint, type check, unit tests, build, Terraform format and validate. The gate before every commit. |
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

| Phase | Adds | Practices shown |
| :-- | :-- | :-- |
| 0 | Scaffold, CI, infrastructure, deploy pipeline | Terraform, OIDC, CDN hardening, SHA-pinned CI, SAST |
| 1 | Playable single-player game | Fixed-point simulation, fixed-timestep loop in a Web Worker, property tests, cross-browser E2E |
| 2 | Verified leaderboard and ghost races | FastAPI on Lambda, server-side replay verification, DynamoDB, OpenAPI, cross-language contract tests |
| 3 | Gameplay analytics | Event schema versioning, Firehose to a Parquet lake, Glue, Athena, dbt with data tests |
| 4 | AI pilot | Gymnasium environment, PPO, MLflow, ONNX in the browser, anomaly detection on submitted runs |
| 5 | Operations | SLOs, alarms, tracing, runbooks, load tests, a staged incident and postmortem |
| 6 | Live head-to-head | Authoritative WebSocket server on Fargate, client prediction, interpolation |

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

Later phases add the API, the data lake, and the model. The full target is in the
[roadmap](#roadmap).

---

## References

| Resource | Notes |
| :-- | :-- |
| [docs/adr](docs/adr) | Architecture decision records |
| [SECURITY.md](SECURITY.md) | Controls and how to report a vulnerability |
| [CHANGELOG.md](CHANGELOG.md) | Notable changes |
| [docs/process](docs/process) | Sprint log, error log, debrief |

---

*Last updated: 2026-12-09.*
