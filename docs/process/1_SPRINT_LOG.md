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

## Phase 2, verified leaderboard and ghost races, 2026-12-10

- **Started.** Phase 1 merged; Phase 2 brief from the parent agent (server-side replay verification).
- **Type.** Additive. Branch `feat/phase-2-leaderboard`, local commits only. New AWS resources in a
  new `infra/api` stack, tagged `Project=kessler-run`; `infra/site` gains a `/v1/*` behavior and
  `infra/bootstrap` gains two Lambda permissions. Nothing applied from this branch.
- **Rollback.** Delete the branch. After deploy, remove the `/v1/*` behavior (site apply), then
  `terraform destroy` on `infra/api` after turning off the table's deletion protection. The game keeps
  working with the API gone; that is tested.
- **Goal.** `make verify` green across TypeScript, Python, and all three Terraform stacks, with the
  golden contract in both languages; `make e2e` green in Chromium and WebKit at phone and desktop
  sizes, including a run submitted to a local API and the game with the API down.
- **Status.** Done on the branch 2026-12-10. Not pushed; the parent agent reviews, applies, and ships.

Work completed, in order:

| Step | Result |
| --- | --- |
| Python sim port | `sim-py/` (`kessler_sim`), every golden fixture bit for bit on the first run; numeric, property, and Node oracle cross-check tests (21) |
| Benchmark and cap | Synthetic worst case 17,042 ticks/s after a collision-loop optimization (was 14,219); cap 72,000 ticks, about 4.2 s worst case locally |
| API | FastAPI with Mangum, repository pattern (memory and DynamoDB), sessions, runs, leaderboard, ghosts; one error body; JSON logs; 640 KiB body limit; 147 tests on memory and moto (E10) |
| Infra | `infra/api` (DynamoDB, Lambda arm64, HTTP API, logs, role), `/v1/*` on CloudFront, deploy role may update the function code; reproducible Lambda zip (E11) |
| Web client | Name prompt at game over, leaderboard screen, ghost races with a translucent ghost tug from a second sim in the worker; never throws when the API is down |
| End-to-end tests | Playwright starts a local API; submit, list, race, bad name, API refused, API failing; 48 passing, 4 skipped by design (E12, E13) |
| CI | `python` job, uv in the web job, API code deploy and smoke, CodeQL for Python, ruleset and Dependabot updates |
| Docs | ADR 0004 and 0005, README, SECURITY, CHANGELOG, this entry |

## Phase 3a, telemetry and a stats page, 2026-12-11

- **Started.** Phase 2 live; Phase 3 narrowed by the parent agent to telemetry and a stats page first.
  The data lake (Firehose, Parquet, Glue, Athena, dbt) is Phase 3b and not started.
- **Type.** Additive. Branch `feat/phase-3-telemetry`, local commits only. No infra change: the API
  Gateway catch-all route already covers the new paths, and the Lambda role already has `UpdateItem`
  and `GetItem` on the table.
- **Rollback.** Delete the branch. After deploy, redeploy the previous Lambda zip and site. The
  `STATS#global` item is inert and can be deleted by hand.
- **Goal.** `make verify` green; `make e2e` green in Chromium and WebKit at phone and desktop sizes,
  including the Stats screen with data and with the API down.

Work completed, in order:

| Step | Result |
| --- | --- |
| Stats module | `stats.py`: pure counter deltas and summary, input mix from the run-length log |
| Repositories | Memory and DynamoDB both count inside the run transaction; `get_counters` is one `GetItem` |
| API | `GET /v1/stats`, `POST /v1/events` (versioned, allowlisted, logged); OpenAPI regenerated |
| Web | Stats screen with totals and two SVG bar charts (attributes only, CSP safe); events for screen view, run start, submit failure |
| Tests | 18 new API tests on memory and moto; 4 new unit tests; 2 new E2E tests per browser project (E14) |
| Docs | ADR 0006, README, CHANGELOG, this entry |

## Phase 3b, the gameplay data lake, 2026-12-11

- **Started.** Phase 3a live; parent agent chose direct Lambda to Firehose delivery (not a log subscription).
- **Type.** Additive. Branch `feat/phase-3b-lake`, local commits only. New `infra/lake` stack, tagged
  `Project=kessler-run`; `infra/api` gains an optional stream variable, one IAM statement, and one
  environment variable. **Nothing applied from this branch.**
- **Rollback.** Delete the branch. After apply, set `lake_stream_arn` back to empty in `infra/api` (the
  API goes quiet and keeps working), then `terraform destroy` on `infra/lake`.
- **Goal.** `make verify` green with the lake contract tests and the dbt build on sample data.

Work completed, in order:

| Step | Result |
| --- | --- |
| Schema contract | `analytics/schema/events_v1.json`, the one definition the API, Glue, and dbt must agree on |
| API | `lake.py` records and sinks (null, list, Firehose); verified runs and client events emit; failures never reach a request; 21 new tests |
| Infra | `infra/lake` (S3, Firehose to Parquet, Glue with partition projection, Athena workgroup with a scan cap); `infra/api` takes an optional `lake_stream_arn`; contract tests tie Glue columns to the API |
| dbt | `analytics/` with 7 models, 25 tests, a DuckDB target on sample Parquet, and a corrupt-data run that must fail (`make test-dbt`) |
| Docs | ADR 0007, `analytics/README.md`, README, CHANGELOG, this entry |
| First apply (E15) | 13 of 14 created. The Firehose stream failed with `SubscriptionRequiredException`: the account is on the AWS Free Plan and Firehose is Paid Plan only. Read-only discovery confirmed it (control: Glue works, IAM simulation allows everything) |
| Interim path | `enable_firehose` switch (default off); API `S3Sink` writes JSON lines to `events-raw/`; Glue table `events_raw`; dbt source table is a variable; Athena-safe timestamp compare; 11 new tests |

## Phase 4a, the AI pilot environment, 2026-12-16

- **Started.** Phase 3 live; Addy approved the Phase 4 plan (4a environment, 4b PPO and MLflow, 4c the
  browser pilot, 4d anomaly detection) and asked for 4a first.
- **Type.** Additive. Branch `feat/phase-4a-gym-env`. New `ai/` package with its own uv lock; no change
  to the simulation, the API, the site, or infrastructure. **Nothing deployed.**
- **Rollback.** Delete the branch, or remove `ai/` and its Makefile and CI lines.
- **Goal.** `make verify` green with the new environment tests, and a large-sample replay check.

Work completed, in order:

| Step | Result |
| --- | --- |
| Package | `ai/` with gymnasium 1.4.0 and numpy 2.5.5 (both older than the 14-day rule), `kessler-sim` as an editable path dependency |
| Environment | `KesslerEnv`, registered as `KesslerRun-v0`: `MultiDiscrete([3, 2, 2, 2])`, frame skip 4, 87-value observation, reward score/100 minus 3.0 per death, stops on the game over tick |
| Observation | Ship-relative, from the integer sine table, nearest 8 by exact integer distance, so Phase 4c can rebuild it in TypeScript |
| Tests | 22: Gymnasium checker, determinism, replay contract on 5 seeds, game over and truncation ticks, reward identity, bounds over 5,000 decisions, observation geometry |
| Rollout | 20 random episodes: 26,000 decisions a second on one core, mean score 5,831, 20 of 20 logs replay to the same hash and score |
| Docs | ADR 0008, `ai/README.md`, README roadmap, CHANGELOG, this entry |

## Phase 4b, PPO training and MLflow, 2026-12-19

- **Started.** Phase 4a merged (a47e5f7); Addy asked for 4b.
- **Type.** Additive. Branch `feat/phase-4b-ppo`. New modules and a `train` dependency group in `ai/`;
  no change to the simulation, the API, the site, or infrastructure. **Nothing deployed.**
- **Rollback.** Delete the branch, or remove the 4b modules, `ai/models/`, the train group, and its
  Makefile and CI lines.
- **Goal.** A trained pilot that beats random play, measured against the scripted pilot, tracked in
  MLflow, shipped as a small ONNX file with proven parity, and `make verify` green.

Work completed, in order:

| Step | Result |
| --- | --- |
| Baseline | `web/src/sim/pilot.ts` ported to `kessler_ai.pilot`; it regenerates `pilot-steady` and `pilot-reckless-game-over` bit for bit |
| Dependencies | torch 2.15.0, stable-baselines3 2.9.2, mlflow 3.18.0, onnx 1.23.2, onnxscript 0.7.2, onnxruntime 1.32.0, pyyaml 6.0.4, exact pins, all older than the 14-day rule; Linux torch from the PyTorch CPU index (the default wheel pulled 15 CUDA packages) |
| Found | MLflow 3.18 refuses the plain-file store, so the store is SQLite (needs full `mlflow`, not skinny); the TorchScript ONNX exporter is deprecated, so export uses the torch.export path with onnxscript |
| Training | `configs/ppo.yaml`: 3,000,000 decisions on 8 environments in 317 seconds, about 9,600 decisions a second |
| Parity | 2,000 observations from real play: largest logit difference 2.4e-6, 100% identical actions |
| Evaluation | 100 fixed seeds: PPO mean 47,395 (p10 26,588), scripted 33,561 (p10 7,475), random 5,863. PPO dies in every game at about 17,600 ticks; the scripted pilot reaches the cap in 91% |
| Model | `ai/models/pilot-v1.onnx`, 49,434 bytes, SHA-256 in the card and a `.sha256` file; a test checks the hash and that it plays a replayable run |
| CI | `make test-ai-train`: 2,048-step smoke run through train, export, parity, evaluation, and MLflow, plus the model test |
| Docs | ADR 0009, model card, `ai/README.md`, README roadmap, CHANGELOG, this entry |

## Phase 4c, the AI pilot in the browser, 2026-12-19

- **Started.** Phase 4b merged (b2ebc5f); Addy chose the TypeScript forward pass over ONNX Runtime Web.
- **Type.** Additive. Branch `feat/phase-4c-browser-pilot`. New `web/src/ai/`, two title screen
  buttons, and one optional API field. No change to the simulation, infrastructure, or the CSP.
- **Rollback.** Revert the squash commit; the site and the API redeploy from main.
- **Goal.** The browser flies exactly the run Python flies, and AI games never reach the leaderboard.

Work completed, in order:

| Step | Result |
| --- | --- |
| Export | `ai/scripts/export_web.py` writes the web weights (56 KB) and a contract fixture from `pilot-v1.onnx`; `--check` fails when either is stale |
| Port | `observe.ts`, `model.ts`, `pilot.ts`: observations match bit for bit, logits within 1e-4, and the same input log, hash, and score on 3 fields of 2,400 ticks |
| Watch the AI | A worker mode that ignores input, shows "Pilot AI", and never touches the saved best |
| Race the AI | The AI's game is flown up front and raced as a recorded ghost, so its final score is known |
| API | Optional `pilot` field; `"ai"` is refused with 403 `ai_run_refused` |
| Found in proofs | The race result seemed to contradict the HUD score, so it now names the AI's final score |
| Light theme | Addy asked for one. It follows the device setting, on the page and the canvas. Every word measures at least 4.5 to 1 in both themes, and the smallest text went from 7 or 8 pixels to 11 |
| Tests for it | `e2e/theme.spec.ts` measures contrast and size on eight screens; `palette.test.ts` checks the words drawn on the canvas; a new end-to-end test plays Watch the AI to its end screen |
| Docs | ADR 0010, `ai/README.md`, README roadmap, CHANGELOG, this entry |

## Phase 4d, a bot score on submitted runs, 2026-12-19

- **Started.** Phase 4c merged (acb249d); Addy asked for 4d.
- **Type.** Additive. Branch `feat/phase-4d-anomaly-detection`. One API module, one nullable lake
  column, one dbt model. No change to the simulation, the site, the API contract, or dependencies.
- **Rollback.** Revert the squash commit. Stored `botScore` values and the extra lake column are harmless.
- **Goal.** Our own bots are flagged, nothing a player sees changes, and `make verify` is green.
- **Status.** Built on the branch. Not pushed. `infra/lake` still needs an apply for the new column.

Work completed, in order:

| Step | Result |
| --- | --- |
| Found | The live API had 0 verified runs, so there are no human runs to train on or to measure false positives with |
| Changed from the plan | Limits of human hands instead of an Isolation Forest; reaction time and input entropy left out. Reasons in ADR 0011 |
| Scorer | `botscore.py`, standard library only: beat, blips, steering; the largest is the score; 63 ms in the worst case |
| Bots | 500 fresh games for each of 6 kinds: 100% of undisguised bots flagged, 98.6% and 95.8% of two disguises, 0% of the slow-handed one, which scores only 6,529 points |
| API and lake | Stored on the run, logged, and sent as `bot_score`; tests prove it stays out of every response and a flagged run still ranks |
| dbt | `bot_flagged` on `fct_runs`, daily `bot_flags`, range test, sample data with unjudged runs |
| Docs | ADR 0011, package READMEs, README roadmap, CHANGELOG, this entry |

## Open

- Create the GitHub repo, first push, apply the ruleset, set the four repository variables
