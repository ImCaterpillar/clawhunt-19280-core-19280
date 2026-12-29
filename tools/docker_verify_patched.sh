#!/bin/sh
# Apply a reference solution patch to a clean copy of workspace and verify it.
# Usage inside container: sh tools/docker_verify_patched.sh reference|alternative
set -eu

PATCH_NAME="${1:-reference}"
PATCH_FILE="/app/solution/${PATCH_NAME}.patch"
if [ ! -f "$PATCH_FILE" ]; then
  echo "Patch not found: $PATCH_FILE" >&2
  exit 2
fi

TMP_DIR="$(mktemp -d)"
cp -r /app/workspace "$TMP_DIR/workspace"
cd "$TMP_DIR"
# Apply unified diff with paths a/workspace/... b/workspace/...
if command -v git >/dev/null 2>&1; then
  git apply "$PATCH_FILE"
else
  patch -p1 < "$PATCH_FILE"
fi
WORKSPACE_DIR="$TMP_DIR/workspace" node /app/verifier/run_all.js
