#!/usr/bin/env bash
# Launch an isolated real DSH instance with dsh-annotator linked from this repo.
# Usage: scripts/launch.sh <run-id> [port]
# DSH_TARGET=upstream (default) runs the DSH source checkout at $DSH_REPO through tsx;
# DSH_TARGET=patent runs the installed DSH Patent backend (~/.local/lib/dsh) instead.
set -euo pipefail

RUN_ID="${1:?usage: launch.sh <run-id> [port]}"
PORT="${2:-3299}"
DSH_TARGET="${DSH_TARGET:-upstream}"
SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_ROOT="$(cd "$SKILL_DIR/../../.." && pwd)"
DSH_REPO="${DSH_REPO:-/Users/xujian/projects/deepseek-harness}"
DSH_BACKEND="${DSH_BACKEND:-$HOME/.local/lib/dsh/backend}"
DSH_HOME="/tmp/va-${RUN_ID}"
EVIDENCE="${REPO_ROOT}/artifacts/verify/${RUN_ID}"
PROFILE="va"

case "${DSH_TARGET}" in
  upstream)
    if [ ! -f "${DSH_REPO}/apps/cli/src/bin.ts" ]; then
      echo "dsh repo not found at ${DSH_REPO}; set DSH_REPO" >&2
      exit 1
    fi
    ;;
  patent)
    if [ ! -f "${DSH_BACKEND}/lib/bin.js" ]; then
      echo "installed DSH backend not found at ${DSH_BACKEND}; set DSH_BACKEND" >&2
      exit 1
    fi
    # The installed backend ships the Node it was validated with; fall back to the PATH one.
    DSH_NODE="${DSH_NODE:-$(dirname "${DSH_BACKEND}")/node/bin/node}"
    [ -x "${DSH_NODE}" ] || DSH_NODE="$(command -v node)"
    ;;
  *)
    echo "unknown DSH_TARGET '${DSH_TARGET}'; use upstream or patent" >&2
    exit 1
    ;;
esac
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
# The real path, not the /tmp symlink: DSH Patent refuses a workspace whose cwd resolves
# to something other than the registered path.
WORKSPACE="$(cd "${DSH_HOME}/workspace" && pwd -P)"

# Pre-seed the workspace registry so the isolated instance never touches the real default workspace.
mkdir -p "${DSH_HOME}/storages"
WID="$(uuidgen | tr 'A-Z' 'a-z')"
EID="$(uuidgen | tr 'A-Z' 'a-z')"
NOW="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"
python3 - "${DSH_HOME}/storages/workspace.json" "$WID" "$EID" "$WORKSPACE" "$NOW" "${DSH_TARGET}" <<'PY'
import json, sys
path, wid, eid, workspace, now, target = sys.argv[1:7]
global_ = {
    "initialized": True,
    "workspaceIds": [wid],
    "archivedSessionIds": [],
    "pinnedSessionIds": [],
    "defaultWorkspaceId": wid,
}
if target == "patent":
    # DSH Patent 0.2.x: registry v2, the workspace's path lives on the workspace itself.
    data = {
        "unit": {"name": "workspace", "version": 2},
        "global": global_,
        "tables": {
            "workspaces": {
                wid: {
                    "path": workspace,
                    "title": "verify-workspace",
                    "sessionIds": [],
                    "createdAt": now,
                    "updatedAt": now,
                }
            }
        },
    }
else:
    data = {
        "unit": {"name": "workspace", "version": 3},
        "global": global_,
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

if [ "${DSH_TARGET}" = "patent" ]; then
  (
    cd "${DSH_HOME}"
    HOME="${DSH_HOME}/home" DSH_HOME="${DSH_HOME}" DSH_TELEMETRY_DISABLED=1 \
      nohup "${DSH_NODE}" "${DSH_BACKEND}/lib/bin.js" --profile "${PROFILE}" --port "${PORT}" --no-open \
      > "${DSH_HOME}/dsh.log" 2>&1 &
    echo $! > "${DSH_HOME}/dsh.pid"
  )
else
  (
    cd "${DSH_REPO}"
    HOME="${DSH_HOME}/home" DSH_HOME="${DSH_HOME}" \
      nohup node --import tsx/esm apps/cli/src/bin.ts --profile "${PROFILE}" --port "${PORT}" --no-open \
      > "${DSH_HOME}/dsh.log" 2>&1 &
    echo $! > "${DSH_HOME}/dsh.pid"
  )
fi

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
  "target": "${DSH_TARGET}",
  "dshHome": "${DSH_HOME}",
  "workspace": "${WORKSPACE}",
  "evidence": "${EVIDENCE}",
  "url": "${URL}",
  "port": ${PORT},
  "pid": $(cat "${DSH_HOME}/dsh.pid")
}
EOF
echo "launched ${RUN_ID} (${DSH_TARGET}): ${URL}"
echo "workspace: ${WORKSPACE}"
echo "evidence: ${EVIDENCE}"
