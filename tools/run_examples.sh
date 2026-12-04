#!/bin/sh
# Capture every help example on the original into test/examples/NAME.json. Skips those already captured.
cd "$(dirname "$0")/.." || exit 1
ls test/examples/*.bas | xargs -P "${JOBS:-8}" -I{} sh -c '
  out="${1%.bas}.json"
  [ -f "$out" ] || timeout 600 uv run tools/run_original.py "$1" "$out" >/dev/null 2>&1 || echo "failed $1"
' sh {}
