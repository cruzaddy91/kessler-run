#!/usr/bin/env bash
# Publish web/dist to the site bucket and invalidate CloudFront.
#
# Usage:
#   scripts/deploy-site.sh               build, then publish (local run, reads Terraform outputs)
#   scripts/deploy-site.sh --skip-build  publish an existing web/dist (CI downloads it as an artifact)
#
# Target comes from SITE_BUCKET and SITE_DISTRIBUTION_ID when set (CI), otherwise from the outputs of
# infra/site (local). Cache policy is two-tier: hashed files under assets/ never change, so they are
# cached for a year; everything else (index.html, favicon) revalidates on every request, so a deploy
# is visible as soon as the invalidation finishes.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/web/dist"

out() { terraform -chdir="$ROOT/infra/site" output -raw "$1"; }

BUCKET="${SITE_BUCKET:-$(out bucket)}"
DIST_ID="${SITE_DISTRIBUTION_ID:-$(out distribution_id)}"

if [[ "${1:-}" != "--skip-build" ]]; then
  make -C "$ROOT" build
fi
[[ -f "$DIST/index.html" ]] || { echo "no build at $DIST; run make build" >&2; exit 1; }

echo "publish  $DIST -> s3://$BUCKET"
# Assets first, so a new index.html never points at files that are not uploaded yet.
aws s3 sync "$DIST/assets" "s3://$BUCKET/assets" --delete \
  --cache-control "public, max-age=31536000, immutable"
aws s3 sync "$DIST" "s3://$BUCKET" --delete --exclude "assets/*" \
  --cache-control "no-cache"

echo "invalidate $DIST_ID"
INV_ID="$(aws cloudfront create-invalidation --distribution-id "$DIST_ID" \
  --paths "/*" --query Invalidation.Id --output text)"
aws cloudfront wait invalidation-completed --distribution-id "$DIST_ID" --id "$INV_ID"
echo "done"
