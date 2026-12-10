# ADR 0002: Terraform for infrastructure, GitHub OIDC for deploys

- Status: Accepted
- Date: 2026-12-09

## Context

Earlier workspace projects use hand-written CloudFormation and deploy from a laptop. This project is
meant to show how a team runs infrastructure, so it needs reviewable changes, remote state, and deploys
that do not depend on one person's machine or long-lived keys.

## Decision

- Terraform, with one stack per lifecycle. `infra/bootstrap` (state bucket, OIDC role, budget) is
  applied once by hand. `infra/site` and later stacks keep state in S3 with native lock files.
- Provider versions are pinned and locked (`.terraform.lock.hcl` is committed); Dependabot proposes
  upgrades after a 14-day cooldown.
- CI deploys through GitHub OIDC. The role trusts only the `production` environment of this repository, using
  GitHub's immutable subject (`repo:cruzaddy91@165935673/kessler-run@1491791522:environment:production`),
  and that environment accepts deployments only from `main`. The role holds only what the current phase needs. Later phases widen it in the same change that needs it.
- The deploy job reads targets from repository secrets and variables, so it never needs Terraform
  state. Values that contain the account id are secrets, because public Actions logs mask only secrets.

## Consequences

- No AWS keys exist in GitHub, so there is nothing to leak or rotate.
- Infrastructure changes are plain diffs in pull requests, gated by `terraform fmt` and `validate`.
- The bootstrap stack has local state. Losing it means importing three resource groups, which is
  documented in the README.
