# ADR 0004: Server-side replay verification and the leaderboard trust model

- Status: Accepted
- Date: 2026-12-10

## Context

Phase 2 adds a public leaderboard and ghost races. A leaderboard that stores whatever score a client
sends is worthless, because anyone can post a number with `curl`. The game already has what
verification needs. ADR 0001 makes the simulation a pure function of a seed and one input bitmask per
tick, and ADR 0003 records every played tick's input with run-length encoding (RLE). A server that
can run the same simulation can check a run by replaying it.

The server is Python (FastAPI on AWS Lambda), so it needs the simulation in Python, bit for bit equal
to the TypeScript one.

## Decision

### A Python port proven against the TypeScript simulation

- `sim-py/` (`kessler_sim`) is an integer-for-integer port. Helpers mirror JavaScript's integer
  semantics exactly (`|0`, `>>>0`, `Math.imul`, arithmetic shift after ToInt32, BigInt truncating
  division for the sine table).
- The golden replays in `fixtures/replays/` are the contract. Every fixture must reproduce its
  initial hash, every checkpoint hash, its final hash, score, and tick count in Python. CI runs the
  same fixtures in both languages.
- Hypothesis property tests generate random seeds and input logs and compare the Python replay with
  the TypeScript simulation, driven through Node as an oracle (`web/scripts/sim-oracle.mjs`). CI
  requires the oracle, so the cross-check cannot be skipped silently.

### The trust model

The client is never trusted. Each ranked run goes through these steps.

1. `POST /v1/sessions`. The server picks a random 32-bit seed and stores a session that expires after
   6 hours. A player cannot search for an easy field, because the seed is not theirs to choose.
2. The player plays that seed. At game over the client sends `POST /v1/runs` with the session id, a
   display name, the RLE input log, and its claims (ticks, score, final state hash).
3. The server replays the log from the session's seed and accepts the run only if all of these hold.
   - The session exists, has not expired, and has no run yet.
   - The log adds up to the claimed tick count and is at most the cap (below).
   - The replay reaches game over, and does so exactly on the log's last tick. A log that keeps going
     after game over, or stops before it, is refused.
   - The replay's score and final hash equal the claims.
4. The session is marked used and the run is stored in one conditional transaction (ADR 0005), so a
   session can produce one run at most, even under concurrent submissions.

A resubmission of the same run (same seed, same canonical inputs, same name) returns the stored
result, so a client that retries after a timeout gets the same answer. A different run for a used
session is refused with `session_used`.

### What the server does not trust and does not need

The claims exist only to catch a client and server that disagree, which would be a determinism bug.
The server never uses them as data. Score, wave, and ticks are taken from the replay.

### Ghost races

`POST /v1/sessions` with a `raceRunId` reuses that run's seed. The race run is verified the same way,
but it is never ranked, since its seed was known in advance and a player could study it. The result
says whether the player beat the ghost.

### The run-length cap

A replay costs server time, so runs are capped at 72,000 ticks (20 minutes). The benchmark
(`make bench`) measures a synthetic worst case (64 pieces of debris, the most bullets, a vulnerable
ship) at about 17,000 ticks per second on an M3 Pro, so a capped worst case replays in about 4.2 s.
Lambda gets 1,769 MB (one full virtual CPU) and a 20 s timeout. Real runs are far cheaper, since most
ticks have much less debris. The cap is a setting (`KESSLER_MAX_TICKS`), and each session response
reports it as `maxTicks`. A longer run still plays to the end in the browser and keeps its local best
score. It is just not ranked.

### Abuse limits

- Request bodies over 640 KiB are refused before parsing, including chunked bodies.
- Pydantic models forbid extra fields, use strict integers, and bound every list.
- Display names are 1 to 16 characters from a fixed allowlist (letters, digits, space, `. _ ! ? -`),
  and the client renders them with `textContent` only.
- API Gateway throttles each route, tighter on the two write routes.

## Consequences

- A posted score is a score someone actually played to on the server's seed. Forging one means
  finding inputs that play that well, which is playing the game.
- This does not stop a bot. A program that plays the simulation can submit a perfect run. Detecting
  tool-assisted runs is a Phase 4 item (anomaly detection on submitted inputs).
- Every rule change to the simulation must land in both languages at once, with regenerated fixtures.
  The contract tests make a one-sided change fail in CI.
- The API is reachable at its own API Gateway address as well as through CloudFront. Throttling
  covers both. An origin-verify header that only CloudFront sends is a follow-up.
- Replays are CPU bound and single threaded. If the leaderboard grows enough that verification cost
  matters, the next steps are a lower cap, a queue, or a compiled port.
