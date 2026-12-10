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

## Phase 1, playable single-player game, 2026-12-10

- **Started.** Phase 0 live; Phase 1 brief from the parent agent (original game, deterministic core).
- **Type.** Additive. Branch `feat/phase-1-playable`, local commits only. No infra or AWS changes.
- **Rollback.** Delete the branch. Nothing is deployed until the parent agent merges and ships.
- **Goal.** `make verify` green, `make e2e` green in Chromium and WebKit at phone and desktop sizes,
  golden replays pass, and the game is fun for a few minutes.
- **Status.** Done on the branch 2026-12-10. `make verify` and `make e2e` green. Not pushed; the parent
  agent reviews, merges, and deploys.

Work completed, in order:

| Step | Result |
| --- | --- |
| Simulation core | `web/src/sim/` with Q16.16 math, BigInt-built sine table, pure `step`, FNV-1a `hashState`, RLE input recording, headless `replay`, integer-only scripted pilot |
| Unit and property tests | Fixed point, trig, collisions, splits, scoring, waves, lives; fast-check determinism, bounds, score monotonic; a source purity guard |
| Golden replays | `npm run fixtures` writes 5 replays and the trig table to `fixtures/`; schema in `fixtures/replays/README.md` |
| Browser game | Worker plus fixed-timestep `Runner`, interpolated canvas renderer, title demo, HUD, pause, game over, Web Audio, touch pads; `vite preview` sends the production CSP |
| Play-test, Chromium and WebKit | Scripted runs with screenshots at phone and desktop sizes. Found and fixed E6 (pads wider than a phone), E8 (WebKit layout measured before styles), E9 (accumulator dropped a tick); E5 and E7 were harness issues |
| End-to-end tests | Playwright, 4 projects (Chromium and WebKit, 390 by 844 and 1440 by 900), 30 passing; a browser run of the `idle-drift` seed matches the golden final hash; CI web job runs `make e2e` |
| Tuning | Wave speed raised after play-testing, salvage value popups; fixtures regenerated and confirmed byte-identical on a second run |
| Docs | ADR 0003, README (Play, Workflow, Roadmap status, runtime diagram), CHANGELOG, fixtures schema |

## Open

- Create the GitHub repo, first push, apply the ruleset, set the four repository variables
