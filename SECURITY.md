# Security

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting (the **Report a vulnerability** button under the
repository's **Security** tab). Do not open a public issue. Expect a reply within 7 days.

## What protects this repository

| Control | Where |
| :-- | :-- |
| Secret scanning and push protection | GitHub repository settings |
| Static analysis (CodeQL, security-extended queries) for TypeScript, Python, and workflows | [codeql.yml](.github/workflows/codeql.yml), every push, pull request, and weekly |
| Dependency updates with a 14-day cooldown (npm, uv, Terraform, Actions); uv lockfiles with `exclude-newer` | [dependabot.yml](.github/dependabot.yml) |
| Actions pinned to commit SHAs, read-only default token | [ci.yml](.github/workflows/ci.yml) |
| Deploys use GitHub OIDC, no stored AWS keys, role limited to the `production` environment (main only) | [infra/bootstrap](infra/bootstrap/main.tf) |
| Least-privilege deploy role (publish site, invalidate CDN, update and read the API function code only) | [infra/bootstrap](infra/bootstrap/main.tf) |
| Private bucket, CloudFront Origin Access Control, TLS only | [infra/site](infra/site/main.tf) |
| HSTS, strict Content Security Policy, no framing | [infra/site](infra/site/main.tf) |
| `main` takes changes only through pull requests with green checks | [rulesets/main.json](.github/rulesets/main.json) |
| Monthly cost budget with email alerts | [infra/bootstrap](infra/bootstrap/main.tf) |
| Leaderboard scores are verified by replaying every run on the server from a server-chosen seed; the client's claims are only compared, never stored | [ADR 0004](docs/adr/0004-server-side-replay-verification.md), [service.py](api/src/kessler_api/service.py) |
| API input limits. 640 KiB body cap (chunked bodies too), strict Pydantic models with no extra fields, bounded lists, a 72,000-tick run cap, a display-name allowlist; validation errors never echo input | [api/src/kessler_api](api/src/kessler_api) |
| Player names are rendered with `textContent` only; the API is same origin, so the CSP keeps `connect-src 'self'` | [web/src/main.ts](web/src/main.ts) |
| API Gateway throttling per route, tighter on the two write routes | [infra/api](infra/api/main.tf) |
| Lambda role limited to logs and `GetItem`, `PutItem`, `UpdateItem`, `Query` on one table; no scan or delete | [infra/api](infra/api/main.tf) |
| DynamoDB encryption at rest, point-in-time recovery, deletion protection; 14-day log retention | [infra/api](infra/api/main.tf) |
