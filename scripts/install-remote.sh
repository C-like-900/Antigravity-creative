#!/usr/bin/env bash
# Remote one-line installer for Antigravity Creative (macOS / Linux).
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.sh | bash

set -euo pipefail

RELEASE_ZIP_URL="https://github.com/C-like-900/Antigravity-creative/releases/latest/download/antigravity-creative.zip"
MIN_NODE_MAJOR=20

if ! command -v node >/dev/null 2>&1; then
  echo "[antigravity-creative] Error: Node.js ${MIN_NODE_MAJOR}+ is required. Install it from https://nodejs.org/" >&2
  exit 1
fi

NODE_VERSION="$(node -v)"
NODE_MAJOR="$(echo "$NODE_VERSION" | sed -E 's/^v([0-9]+).*/\1/')"
if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt "$MIN_NODE_MAJOR" ]; then
  echo "[antigravity-creative] Error: Node.js ${MIN_NODE_MAJOR}+ is required, found ${NODE_VERSION}." >&2
  exit 1
fi

echo "[antigravity-creative] Using Node.js ${NODE_VERSION}"

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

ZIP_PATH="${TMP_DIR}/antigravity-creative.zip"
EXTRACT_DIR="${TMP_DIR}/extracted"
mkdir -p "$EXTRACT_DIR"

echo "[antigravity-creative] Downloading latest release from ${RELEASE_ZIP_URL}..."
if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$RELEASE_ZIP_URL" -o "$ZIP_PATH"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$ZIP_PATH" "$RELEASE_ZIP_URL"
else
  echo "[antigravity-creative] Error: curl or wget is required to download the release." >&2
  exit 1
fi

echo "[antigravity-creative] Extracting release archive..."
if command -v unzip >/dev/null 2>&1; then
  unzip -q "$ZIP_PATH" -d "$EXTRACT_DIR"
elif command -v python3 >/dev/null 2>&1; then
  python3 -m zipfile -e "$ZIP_PATH" "$EXTRACT_DIR"
else
  echo "[antigravity-creative] Error: unzip or python3 is required to extract the archive." >&2
  exit 1
fi

INSTALL_SCRIPT="${EXTRACT_DIR}/scripts/install.mjs"
if [ ! -f "$INSTALL_SCRIPT" ]; then
  INSTALL_SCRIPT="$(find "$EXTRACT_DIR" -maxdepth 3 -path '*/scripts/install.mjs' | head -n 1 || true)"
fi

if [ -z "$INSTALL_SCRIPT" ] || [ ! -f "$INSTALL_SCRIPT" ]; then
  echo "[antigravity-creative] Error: scripts/install.mjs not found inside release archive." >&2
  exit 1
fi

node "$INSTALL_SCRIPT" "$@"
