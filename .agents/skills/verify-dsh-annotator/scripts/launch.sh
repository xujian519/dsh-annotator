#!/usr/bin/env bash
# Launch an isolated real DSH instance with dsh-annotator linked from this repo.
# Usage: scripts/launch.sh <run-id> [port]
set -euo pipefail

RUN_ID="${1:?usage: launch.sh <run-id> [port]}"
PORT="${2:-3299}"
SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_ROOT="$(cd "$SKILL_DIR/../../.." && pwd)"
DSH_REPO="${DSH_REPO:-/Users/xujian/projects/deepseek-harness}"
DSH_HOME="/tmp/va-${RUN_ID}"
EVIDENCE="${REPO_ROOT}/artifacts/verify/${RUN_ID}"
PROFILE="va"

if [ ! -f "${DSH_REPO}/apps/cli/src/bin.ts" ]; then
  echo "dsh repo not found at ${DSH_REPO}; set DSH_REPO" >&2
  exit 1
fi
if [ -f "${DSH_HOME}/meta.json" ] && [ -f "${DSH_HOME}/dsh.pid" ] && kill -0 "$(cat "${DSH_HOME}/dsh.pid")" 2>/dev/null; then
  echo "instance ${RUN_ID} is already running; run cleanup.sh ${RUN_ID} first" >&2
  exit 1
fi
if [ ! -f "${REPO_ROOT}/lib/client.js" ] || [ ! -f "${REPO_ROOT}/lib/index.js" ]; then
  echo "repo lib/ is not built; run 'pnpm run build' in ${REPO_ROOT} first" >&2
  exit 1
fi

rm -rf "${DSH_HOME}"
mkdir -p "${DSH_HOME}/profiles/${PROFILE}" "${DSH_HOME}/workspace" "${EVIDENCE}"
WORKSPACE="${DSH_HOME}/workspace"

# Pre-seed the workspace registry so the isolated instance never touches the real default workspace.
mkdir -p "${DSH_HOME}/storages"
WID="$(uuidgen | tr 'A-Z' 'a-z')"
EID="$(uuidgen | tr 'A-Z' 'a-z')"
NOW="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"
python3 - "${DSH_HOME}/storages/workspace.json" "$WID" "$EID" "$WORKSPACE" "$NOW" <<'PY'
import json, sys
path, wid, eid, workspace, now = sys.argv[1:6]
data = {
    "unit": {"name": "workspace", "version": 3},
    "global": {
        "initialized": True,
        "workspaceIds": [wid],
        "archivedSessionIds": [],
        "pinnedSessionIds": [],
        "defaultWorkspaceId": wid,
    },
    "tables": {
        "workspaces": {
            wid: {
                "title": "verify-workspace",
                "defaultEnvironmentId": eid,
                "sessionIds": [],
                "createdAt": now,
                "updatedAt": now,
            }
        },
        "environments": {
            eid: {
                "resources": [{"kind": "dir", "path": workspace}],
                "createdAt": now,
                "updatedAt": now,
            }
        },
    },
}
with open(path, "w", encoding="utf-8") as handle:
    json.dump(data, handle, ensure_ascii=False, indent=2)
PY

cat > "${DSH_HOME}/profiles/${PROFILE}/package.json" <<EOF
{
  "name": "dsh-profile-${PROFILE}",
  "private": true,
  "dependencies": {
    "@xujian519/dsh-annotator": "link:${REPO_ROOT}"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@xujian519/dsh-annotator"
      ]
    }
  }
}
EOF

(cd "${DSH_HOME}/profiles/${PROFILE}" && pnpm install --silent)

# Skip the first-run welcome notice so the workspace UI is immediately usable.
cat > "${DSH_HOME}/profiles/${PROFILE}/cordis.patch.yml" <<'EOF'
- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: 2026-09-28.1
EOF

(
  cd "${DSH_REPO}"
  HOME="${DSH_HOME}/home" DSH_HOME="${DSH_HOME}" \
    nohup node --import tsx/esm apps/cli/src/bin.ts --profile "${PROFILE}" --port "${PORT}" --no-open \
    > "${DSH_HOME}/dsh.log" 2>&1 &
  echo $! > "${DSH_HOME}/dsh.pid"
)

for _ in $(seq 1 60); do
  if grep -q "dsh web: http" "${DSH_HOME}/dsh.log" 2>/dev/null; then break; fi
  if ! kill -0 "$(cat "${DSH_HOME}/dsh.pid")" 2>/dev/null; then
    echo "DSH exited during startup; log:" >&2
    cat "${DSH_HOME}/dsh.log" >&2
    exit 1
  fi
  sleep 1
done
if ! grep -q "dsh web: http" "${DSH_HOME}/dsh.log" 2>/dev/null; then
  echo "DSH did not become ready in 60s; log:" >&2
  tail -30 "${DSH_HOME}/dsh.log" >&2
  exit 1
fi

URL="$(grep -o 'http://[^[:space:]]*' "${DSH_HOME}/dsh.log" | head -1)"
printf '%s\n' "${URL}" > "${DSH_HOME}/url.txt"
cat > "${DSH_HOME}/meta.json" <<EOF
{
  "runId": "${RUN_ID}",
  "dshHome": "${DSH_HOME}",
  "workspace": "${WORKSPACE}",
  "evidence": "${EVIDENCE}",
  "url": "${URL}",
  "port": ${PORT},
  "pid": $(cat "${DSH_HOME}/dsh.pid")
}
EOF
echo "launched ${RUN_ID}: ${URL}"
echo "workspace: ${WORKSPACE}"
echo "evidence: ${EVIDENCE}"
