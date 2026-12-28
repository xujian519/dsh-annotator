#!/usr/bin/env bash
# Read-only health check for an isolated verification instance.
# Usage: scripts/doctor.sh <run-id>
set -uo pipefail

RUN_ID="${1:?usage: doctor.sh <run-id>}"
SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_ROOT="$(cd "$SKILL_DIR/../../.." && pwd)"
DSH_HOME="/tmp/va-${RUN_ID}"
FAIL=0

check() {
  local name="$1" ok="$2" detail="$3"
  if [ "$ok" = "1" ]; then echo "PASS ${name}: ${detail}"; else echo "FAIL ${name}: ${detail}"; FAIL=1; fi
}

META="${DSH_HOME}/meta.json"
if [ -f "$META" ]; then check meta 1 "$META"; else check meta 0 "missing $META"; fi

if [ -f "${DSH_HOME}/dsh.pid" ]; then
  PID="$(cat "${DSH_HOME}/dsh.pid")"
  if kill -0 "$PID" 2>/dev/null; then check process 1 "pid $PID alive"; else check process 0 "pid $PID not running"; fi
else
  check process 0 "missing dsh.pid"
fi

if [ -f "${DSH_HOME}/url.txt" ]; then
  URL="$(cat "${DSH_HOME}/url.txt")"
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$URL" || true)"
  if [ "$CODE" = "200" ] || [ "$CODE" = "303" ]; then check http 1 "GET $URL -> $CODE (token handshake)"; else check http 0 "GET $URL -> $CODE"; fi
else
  check http 0 "missing url.txt"
fi

if [ -f "${REPO_ROOT}/lib/client.js" ] && [ -f "${REPO_ROOT}/lib/index.js" ]; then
  check build 1 "lib/client.js and lib/index.js present"
else
  check build 0 "lib/ missing; run pnpm run build"
fi

PROFILE_PKG="${DSH_HOME}/profiles/va/package.json"
if [ -f "$PROFILE_PKG" ] && grep -q "link:${REPO_ROOT}" "$PROFILE_PKG"; then
  check profile 1 "profile links ${REPO_ROOT}"
else
  check profile 0 "profile does not link ${REPO_ROOT}"
fi

if [ -f "${DSH_HOME}/dsh.log" ] && grep -q "dsh web: http" "${DSH_HOME}/dsh.log"; then
  check log 1 "dsh web ready line present"
else
  check log 0 "no 'dsh web: http' line in dsh.log"
fi

exit "$FAIL"
