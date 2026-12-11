#!/usr/bin/env bash
# Post-deploy smoke test for the API behind the site's CloudFront distribution (/v1/*). Read only:
# it never creates a session or submits a run, so it leaves no data behind.
#
# Usage: scripts/smoke-api.sh https://<distribution>.cloudfront.net
set -euo pipefail

URL="${1:?usage: smoke-api.sh <site-url>}"
URL="${URL%/}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fail() { echo "smoke-api FAIL: $*" >&2; exit 1; }

# A cold Lambda can take a few seconds on the first request after a deploy, so retry briefly.
ok=""
for attempt in 1 2 3 4 5; do
  if curl -fsS --max-time 15 -D "$TMP/headers" -o "$TMP/board.json" "$URL/v1/leaderboard?limit=1"; then
    ok=1
    break
  fi
  echo "smoke-api: attempt $attempt failed, retrying"
  sleep 3
done
[[ -n "$ok" ]] || fail "/v1/leaderboard did not answer"

python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert isinstance(d.get("entries"), list)' "$TMP/board.json" \
  || fail "/v1/leaderboard did not return a JSON entries list"
grep -qi "^content-type: application/json" "$TMP/headers" || fail "leaderboard is not JSON"
grep -qi "^x-request-id:" "$TMP/headers" || fail "missing x-request-id"
grep -qi "^strict-transport-security:" "$TMP/headers" || fail "security headers policy is not on /v1/*"

# Unknown runs must come back as the documented error body, not a CloudFront or gateway page.
code="$(curl -sS --max-time 15 -o "$TMP/missing.json" -w '%{http_code}' "$URL/v1/runs/AAAAAAAAAAAAAAAA/ghost")"
[[ "$code" == "404" ]] || fail "unknown ghost returned $code, expected 404"
python3 -c 'import json,sys; e=json.load(open(sys.argv[1]))["error"]; assert e["code"]=="run_not_found"' "$TMP/missing.json" \
  || fail "unknown ghost did not return the run_not_found error body"

echo "smoke-api OK: $URL/v1"
