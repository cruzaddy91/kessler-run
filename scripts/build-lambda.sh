#!/usr/bin/env bash
# Build the API's Lambda zip (arm64, Python 3.12) at build/lambda/kessler-run-api.zip.
#
# Usage: scripts/build-lambda.sh   (or make lambda-zip)
#
# Intent. Lambda runs Linux on Graviton, so dependencies with compiled parts (pydantic-core) must be
# the manylinux aarch64 wheels, whatever machine builds the zip. The locked versions are exported from
# api/uv.lock with their hashes, and pip installs exactly those wheels for the Lambda platform with
# --only-binary, so nothing is compiled here and nothing unpinned slips in. The two local packages
# (kessler_api and kessler_sim) are copied as source. The zip is written with fixed timestamps and
# sorted entries, so the same sources always produce the same file and the same code hash.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/build/lambda"
PKG="$OUT/pkg"
ZIP="$OUT/kessler-run-api.zip"
PIP_VERSION="26.3"

rm -rf "$OUT"
mkdir -p "$PKG"

(cd "$ROOT/api" && uv export --quiet --frozen --no-dev --no-emit-project --no-emit-package kessler-sim \
  --format requirements-txt --output-file "$OUT/requirements.txt")

uvx --quiet --from "pip==$PIP_VERSION" pip install \
  --quiet --disable-pip-version-check --no-compile --no-deps --require-hashes \
  --requirement "$OUT/requirements.txt" \
  --target "$PKG" \
  --platform manylinux2014_aarch64 --implementation cp --python-version 3.12 --only-binary=:all:

cp -R "$ROOT/sim-py/src/kessler_sim" "$ROOT/api/src/kessler_api" "$PKG/"
find "$PKG" -name __pycache__ -type d -prune -exec rm -rf {} +

python3 - "$PKG" "$ZIP" <<'PY'
import os, sys, zipfile
src, dest = sys.argv[1], sys.argv[2]
paths = []
for dirpath, dirnames, filenames in os.walk(src):
    dirnames.sort()
    for f in sorted(filenames):
        paths.append(os.path.join(dirpath, f))
with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for p in paths:
        info = zipfile.ZipInfo(os.path.relpath(p, src), date_time=(1980, 1, 1, 0, 0, 0))
        info.external_attr = 0o644 << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        with open(p, "rb") as fh:
            z.writestr(info, fh.read())
PY

echo "lambda zip: $ZIP ($(du -h "$ZIP" | cut -f1), $(du -sh "$PKG" | cut -f1) unzipped)"
