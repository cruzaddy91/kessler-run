# Portable Makefile. Bash (not zsh) so it runs on Linux CI and macOS alike.
SHELL := /bin/bash

STACKS := infra/bootstrap infra/lake infra/api infra/site
PY_PACKAGES := sim-py api analytics

.PHONY: help web-install dev lint-web typecheck test-web build e2e e2e-browsers fixtures \
	py-sync lint-py fmt-py test-sim test-api openapi bench api-dev lambda-zip \
	test-dbt lint-infra fmt-infra deploy smoke smoke-api verify clean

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
	@echo "make py-sync      -- create the sim-py and api virtual environments from their uv.lock files"
	@echo "make lint-py      -- ruff lint and format check on sim-py and api"
	@echo "make fmt-py       -- rewrite Python files to ruff format"
	@echo "make test-sim     -- Python sim tests: golden contract, numerics, Node oracle cross-check"
	@echo "make test-api     -- API tests on the memory repository and on DynamoDB through moto"
	@echo "make openapi      -- regenerate api/openapi.json from the FastAPI app"
	@echo "make test-dbt      -- dbt models and tests on sample Parquet (DuckDB); also proves the tests fail on bad data"
	@echo "make bench        -- replay benchmark that justifies the run-length cap"
	@echo "make api-dev      -- local API at http://127.0.0.1:8787 (memory repository; make dev proxies /v1)"
	@echo "make lambda-zip   -- build the arm64 Lambda zip at build/lambda/kessler-run-api.zip"
	@echo "make lint-infra   -- terraform fmt check and validate on every stack (no AWS calls)"
	@echo "make fmt-infra    -- rewrite Terraform files to canonical format"
	@echo "make deploy       -- build, publish to S3, invalidate CloudFront (needs AWS credentials)"
	@echo "make smoke        -- check the live site: page, headers, cached asset"
	@echo "make smoke-api    -- check the live API through CloudFront (read only)"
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

# --- Python: sim-py (kessler_sim) and api (kessler_api), both managed by uv ---------------------
py-sync:
	@for p in $(PY_PACKAGES); do (cd $$p && uv sync --locked --quiet) || exit 1; done

lint-py: py-sync
	@for p in $(PY_PACKAGES); do \
	  echo "== $$p"; \
	  (cd $$p && uv run --locked ruff check . && uv run --locked ruff format --check .) || exit 1; \
	done

fmt-py: py-sync
	@for p in $(PY_PACKAGES); do (cd $$p && uv run --locked ruff format . && uv run --locked ruff check --fix .); done

# The oracle tests drive the TypeScript sim through Node, so they need web/node_modules.
test-sim: py-sync web/node_modules
	cd sim-py && KESSLER_REQUIRE_ORACLE=1 uv run --locked pytest -q

test-api: py-sync
	cd api && uv run --locked pytest -q

# dbt on sample Parquet through DuckDB: the models and tests must pass on good data, and the tests must
# fail on deliberately corrupt data, which proves they can fail.
test-dbt: py-sync
	scripts/test-dbt.sh

openapi: py-sync
	cd api && uv run --locked python -c "import json; from kessler_api.app import create_app; from kessler_api.config import Settings; open('openapi.json', 'w').write(json.dumps(create_app(settings=Settings()).openapi(), indent=2) + '\\n')"

bench: py-sync
	cd sim-py && uv run --locked python bench/bench_replay.py

api-dev: py-sync
	cd api && KESSLER_REPOSITORY=memory uv run --locked uvicorn --factory kessler_api.app:create_app --host 127.0.0.1 --port 8787 --reload

lambda-zip:
	scripts/build-lambda.sh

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

smoke-api:
	scripts/smoke-api.sh "$$(terraform -chdir=infra/site output -raw url)"

verify: lint-web typecheck test-web build lint-py test-sim test-api test-dbt lint-infra
	@echo "verify OK"

clean:
	rm -rf web/dist web/coverage web/test-results web/playwright-report build
	@for s in $(STACKS); do rm -rf $$s/.terraform; done
