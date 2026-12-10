# Security

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting (the **Report a vulnerability** button under the
repository's **Security** tab). Do not open a public issue. Expect a reply within 7 days.

## What protects this repository

| Control | Where |
| :-- | :-- |
| Secret scanning and push protection | GitHub repository settings |
| Static analysis (CodeQL, security-extended queries) | [codeql.yml](.github/workflows/codeql.yml), every push, pull request, and weekly |
| Dependency updates with a 14-day cooldown | [dependabot.yml](.github/dependabot.yml) |
| Actions pinned to commit SHAs, read-only default token | [ci.yml](.github/workflows/ci.yml) |
| Deploys use GitHub OIDC, no stored AWS keys, role limited to the `production` environment (main only) | [infra/bootstrap](infra/bootstrap/main.tf) |
| Least-privilege deploy role (publish site, invalidate CDN only) | [infra/bootstrap](infra/bootstrap/main.tf) |
| Private bucket, CloudFront Origin Access Control, TLS only | [infra/site](infra/site/main.tf) |
| HSTS, strict Content Security Policy, no framing | [infra/site](infra/site/main.tf) |
| `main` takes changes only through pull requests with green checks | [rulesets/main.json](.github/rulesets/main.json) |
| Monthly cost budget with email alerts | [infra/bootstrap](infra/bootstrap/main.tf) |
