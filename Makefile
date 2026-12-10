# Portable Makefile. Bash (not zsh) so it runs on Linux CI and macOS alike.
SHELL := /bin/bash

STACKS := infra/bootstrap infra/site

.PHONY: help web-install dev lint-web typecheck test-web build e2e e2e-browsers fixtures lint-infra fmt-infra deploy smoke verify clean

help:
	@echo "make web-install  -- install the front end's locked dependencies (npm ci)"
	@echo "make dev          -- Vite dev server at http://localhost:5173"
	@echo "make lint-web     -- ESLint on the front end"
	@echo "make typecheck    -- TypeScript strict check"
	@echo "make test-web     -- unit, property, and golden replay tests (Vitest)"
	@echo "make build        -- production build to web/dist"
	@echo "make e2e          -- Playwright on the production build: Chromium and WebKit, phone and desktop"
	@echo "make e2e-browsers -- download the Playwright browsers e2e needs (once per machine)"
	@echo "make fixtures     -- regenerate the golden replays in fixtures/ (only when the rules change)"
	@echo "make lint-infra   -- terraform fmt check and validate on every stack (no AWS calls)"
	@echo "make fmt-infra    -- rewrite Terraform files to canonical format"
	@echo "make deploy       -- build, publish to S3, invalidate CloudFront (needs AWS credentials)"
	@echo "make smoke        -- check the live site: page, headers, cached asset"
	@echo "make verify       -- every check that exists so far, the gate before any commit"
	@echo "make clean        -- remove build output and Terraform caches"

web/node_modules: web/package-lock.json
	cd web && npm ci --no-fund --no-audit
	@touch web/node_modules

web-install: web/node_modules

dev: web/node_modules
	cd web && npm run dev

lint-web: web/node_modules
	cd web && npm run -s lint

typecheck: web/node_modules
	cd web && npm run -s typecheck

test-web: web/node_modules
	cd web && npm run -s test

build: web/node_modules
	cd web && npm run -s build

# Builds and serves the production bundle itself (playwright.config.ts), under the production CSP.
e2e: web/node_modules
	cd web && npm run -s e2e

e2e-browsers: web/node_modules
	cd web && npx playwright install chromium webkit

fixtures: web/node_modules
	cd web && npm run -s fixtures

# -backend=false: validate syntax and references without touching remote state or AWS.
lint-infra:
	@for s in $(STACKS); do \
	  echo "== $$s"; \
	  terraform -chdir=$$s fmt -check -diff && \
	  terraform -chdir=$$s init -backend=false -input=false >/dev/null && \
	  terraform -chdir=$$s validate || exit 1; \
	done

fmt-infra:
	@for s in $(STACKS); do terraform -chdir=$$s fmt; done

deploy:
	scripts/deploy-site.sh

smoke:
	scripts/smoke.sh "$$(terraform -chdir=infra/site output -raw url)"

verify: lint-web typecheck test-web build lint-infra
	@echo "verify OK"

clean:
	rm -rf web/dist web/coverage web/test-results web/playwright-report
	@for s in $(STACKS); do rm -rf $$s/.terraform; done
