# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Phase 0 scaffold. Vite and TypeScript web app with a seeded starfield, Vitest, ESLint.
- Terraform bootstrap stack (remote state bucket, GitHub OIDC deploy role, cost budget).
- Terraform site stack (private S3, CloudFront with Origin Access Control and security headers).
- CI with web and infra gates and an OIDC deploy job on `main`; CodeQL; Dependabot; branch ruleset.
- Deploy and smoke scripts; architecture decision records.
