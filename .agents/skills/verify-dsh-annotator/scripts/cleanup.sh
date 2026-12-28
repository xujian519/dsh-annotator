#!/usr/bin/env bash
# Tear down a verification instance. Evidence under artifacts/verify/<run-id>/ is never touched.
# Usage: scripts/cleanup.sh <run-id>
set -euo pipefail

RUN_ID="${1:?usage: cleanup.sh <run-id>}"
SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_ROOT="$(cd "$SKILL_DIR/../../.." && pwd)"
DSH_HOME="/tmp/va-${RUN_ID}"
EVIDENCE="${REPO_ROOT}/artifacts/verify/${RUN_ID}"

if [ -f "${DSH_HOME}/dsh.pid" ]; then
  PID="$(cat "${DSH_HOME}/dsh.pid")"
  if kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    for _ in $(seq 1 20); do kill -0 "$PID" 2>/dev/null || break; sleep 0.25; done
    kill -0 "$PID" 2>/dev/null && kill -9 "$PID" 2>/dev/null || true
  fi
fi

if [ -d "$EVIDENCE" ] && [ -f "${DSH_HOME}/dsh.log" ]; then
  cp "${DSH_HOME}/dsh.log" "${EVIDENCE}/dsh.log"
fi
rm -rf "$DSH_HOME"
echo "cleaned instance ${RUN_ID}; evidence kept at ${EVIDENCE}"
