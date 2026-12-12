#!/usr/bin/env bash
# dbt on sample lake files through DuckDB. Two runs:
#   1. good sample data  -> every model builds and every test passes
#   2. corrupt sample    -> the build must FAIL, or the tests are not testing anything
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$root/analytics"

run() { # dir, label
  KESSLER_SAMPLE_DIR="$1" uv run --locked dbt build --profiles-dir . --target duckdb \
    --project-dir . --target-path "$work/target-$2" --log-path "$work/logs-$2"
}

echo "== dbt on good sample data"
uv run --locked python seed/make_sample.py "$work/good" >/dev/null
run "$work/good" good >"$work/good.log" 2>&1 || { cat "$work/good.log"; echo "dbt failed on good data"; exit 1; }
grep -E "Done\. PASS" "$work/good.log" | sed 's/\x1b\[[0-9;]*m//g'

echo "== dbt on corrupt sample data (must fail)"
uv run --locked python seed/make_sample.py "$work/bad" --corrupt >/dev/null
if run "$work/bad" bad >"$work/bad.log" 2>&1; then
  echo "dbt passed on corrupt data: the tests do not catch it"
  exit 1
fi
grep -E "Done\. PASS" "$work/bad.log" | sed 's/\x1b\[[0-9;]*m//g'
echo "dbt tests OK"
