#!/usr/bin/env bash
# Post-deploy smoke test: the live site answers over HTTPS with the page, its hardening headers, and
# a script asset that actually loads. Fails loudly on the first missing piece.
#
# Usage: scripts/smoke.sh https://<distribution>.cloudfront.net
set -euo pipefail

URL="${1:?usage: smoke.sh <site-url>}"
URL="${URL%/}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fail() { echo "smoke FAIL: $*" >&2; exit 1; }

curl -fsS -D "$TMP/headers" -o "$TMP/index.html" "$URL/" || fail "index did not load"
grep -q "<title>Kessler Run</title>" "$TMP/index.html" || fail "index has the wrong title"

for h in strict-transport-security content-security-policy x-content-type-options x-frame-options; do
  grep -qi "^$h:" "$TMP/headers" || fail "missing header $h"
done

ASSET="$(grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' "$TMP/index.html" | head -1)"
[[ -n "$ASSET" ]] || fail "no script asset referenced"
curl -fsS -D "$TMP/asset_headers" -o /dev/null "$URL$ASSET" || fail "asset $ASSET did not load"
grep -qi "^cache-control:.*immutable" "$TMP/asset_headers" || fail "asset is not cached as immutable"

echo "smoke OK: $URL"
