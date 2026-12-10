# kessler-run sprint log

One entry per phase. A phase is a coherent chunk of work with a start, a gate, and a rollback.
Update this the moment a phase starts and as its steps land, not afterward.

## Errors index

See [2_ERROR_LOG.md](2_ERROR_LOG.md).

## Phase 0, scaffold and deploy pipeline, 2026-12-09

- **Started.** Addy approved the Kessler Run plan (original genre game, four tracks, public repo).
- **Type.** Additive. New repository, new AWS resources tagged `Project=kessler-run`.
- **Rollback.** `terraform destroy` on `infra/site`, then `infra/bootstrap`; delete the repo.
- **Goal.** `make verify` green, site live on CloudFront, `make smoke` green, CI deploys on `main`.
- **Status.** LIVE 2026-12-10 at <https://d6ubgcr4yvwsu.cloudfront.net>. GitHub repo and first push remain.

Work completed, in order:

| Step | Result |
| --- | --- |
| Repo, hooks, process logs | `git init`, workspace hooks, `scaffold.sh` |
| Web | Vite, TypeScript strict, seeded starfield, mulberry32 RNG with golden values, 6 Vitest tests |
| Infra | Terraform bootstrap (state, OIDC role, budget) and site (S3, CloudFront, OAC, headers); validate green |
| CI | web, infra, OIDC deploy job; CodeQL; Dependabot; ruleset |
| Docs | README, SECURITY, CHANGELOG, ADR 0001 and 0002 |
| AWS | bootstrap 9 resources, site 8 resources, `make deploy`, `make smoke` OK |
| Live check | Chromium and WebKit, phone and desktop, 0 errors (see E2 for a harness-only false alarm) |

## Open

- Create the GitHub repo, first push, apply the ruleset, set the four repository variables
