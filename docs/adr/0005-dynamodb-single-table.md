# ADR 0005: DynamoDB single-table design for sessions, runs, and the leaderboard

- Status: Accepted
- Date: 2026-12-10

## Context

The API (ADR 0004) stores two kinds of record, sessions and verified runs, and serves a leaderboard.
Traffic is small and spiky, the budget is a hobby budget, and the service runs on AWS Lambda. A
relational database would need a network path, connection pooling, and an always-on instance.
DynamoDB on demand costs nothing at rest and is reached over HTTPS with the function's role.

DynamoDB is designed from the access patterns, so these come first.

| # | Access pattern | Frequency |
| --- | --- | --- |
| A1 | Create a session | Every game start |
| A2 | Read a session by id, strongly consistent | Every submission |
| A3 | Mark a session used and store its run, atomically | Every accepted submission |
| A4 | Read a run by id, with its inputs | Ghost download, race result, idempotent resubmit |
| A5 | Read the top N ranked runs, best first, without inputs | Every leaderboard view, every rank lookup |

## Decision

One table, `kessler-run`, with a generic primary key (`pk`, `sk`) and one sparse global secondary
index (GSI).

| Item | `pk` | `sk` | Other attributes |
| --- | --- | --- | --- |
| Session | `SESSION#<id>` | `META` | `seed`, `createdAt`, `expiresAt`, `ttl`, `raceRunId`, `runId` once used |
| Run | `RUN#<id>` | `META` | `seed`, `playerName`, `score`, `wave`, `ticks`, `finalHash`, `inputsDigest`, `inputs`, `createdMs`, `ranked`, `raceRunId`, and for ranked runs only `gsi1pk`, `gsi1sk` |

| Index | Partition key | Sort key | Projection |
| --- | --- | --- | --- |
| `gsi1` | `gsi1pk` = `LEADERBOARD` | `gsi1sk` = `<score, 10 digits>#<9999999999999 - createdMs, 13 digits>` | INCLUDE `runId`, `playerName`, `score`, `wave`, `ticks`, `createdMs`, `ranked` |

How each pattern is served.

- **A1.** `PutItem` with `attribute_not_exists(pk)`, so a random id collision can never overwrite.
- **A2.** `GetItem` with `ConsistentRead`, so a submission sees a session the moment it is used.
- **A3.** `TransactWriteItems` with two actions. An `Update` sets `runId` on the session on the
  condition that the session exists, has no `runId`, and has not expired. A `Put` stores the run on
  the condition that its key is new. If either condition fails, neither write happens, and the API
  re-reads the session to answer as an idempotent resubmission or a conflict.
- **A4.** `GetItem` on `RUN#<id>`.
- **A5.** `Query` on `gsi1` for partition `LEADERBOARD` with `ScanIndexForward=false` and a `Limit`.
  The sort key is the zero-padded score, so string order is score order. The inverted timestamp after
  it puts the earlier run first when scores tie. The index is sparse, because race runs never carry
  `gsi1pk`, so they never appear on the board.

Storage details.

- **Inputs are packed.** A run's RLE log is stored as one binary attribute, a version byte and a bits
  byte per pair, with each count in variable-length encoding (LEB128), compressed with zlib. A capped
  run fits well inside the 400 KB item limit, and the projection leaves inputs out, so leaderboard
  reads stay small.
- **Sessions expire twice.** `expiresAt` is the rule the API enforces. `ttl` is set 24 hours later,
  so DynamoDB deletes old sessions eventually, while a client that retries just after expiry still
  gets its idempotent answer. Runs carry no `ttl` and are kept.
- **Protection.** On-demand billing, point-in-time recovery, server-side encryption, and deletion
  protection are on. The function's role may only `GetItem`, `PutItem`, `UpdateItem`, and `Query`
  on this table and its index. It cannot scan or delete.

## Consequences

- Every request is one or two single-digit-millisecond calls, and an idle table costs nothing.
- The leaderboard is one partition key, so every read hits the same index partition. On-demand
  DynamoDB handles thousands of reads per second per partition, far past this game's traffic, and
  the API asks for at most 100 entries. If it ever matters, the fix is write sharding of `gsi1pk`
  plus a merge on read, or a cached board.
- Rank is computed by reading the top 100 and finding the run, so a run outside the top 100 gets no
  rank number. That keeps every submission to one bounded query.
- Adding a query later means a new GSI or a new item type, which is the usual single-table trade.
  The repository protocol keeps that change inside `api/src/kessler_api/repository/`.
- The memory repository implements the same protocol for local development and the end-to-end
  tests, and the API test suite runs every behavior against both it and DynamoDB through moto, with
  a table definition that mirrors the Terraform.
