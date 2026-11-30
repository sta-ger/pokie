#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

BASE_SAMPLES="${BASE_SAMPLES:-500000}"
BUY_SAMPLES="${BUY_SAMPLES:-200000}"
FEATURES="${FEATURES:-1000000}"

node src/engine-selfcheck.mjs
node src/generate.mjs --base-samples="$BASE_SAMPLES" --buy-samples="$BUY_SAMPLES" --out=out
node src/compare.mjs --port=out/stake --features="$FEATURES" --out=out/report
node ../../dist/cli/pokie.js report out/stake --format json > out/pokie-report.json
echo "Verification complete: out/report.md, out/pokie-report.json"
