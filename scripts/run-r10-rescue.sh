#!/usr/bin/env bash
set -euo pipefail

# Float402 Mission Control — R10 Live Testnet Mission Rescue Entrypoint
# SAFETY GATE: Refuses execution unless explicit --confirm-owner-approved-testnet-write flag is passed.
# Orchestrates via pure Node ESM runner (scripts/r10-runner.mjs) with atomic O_EXCL locking,
# pre-broadcast checkpoints, strict exact-XDR inspection, and JSON-serialized output.

if [ "${1:-}" != "--confirm-owner-approved-testnet-write" ]; then
  echo "ABORTED: Refusing to sign or submit Stellar Testnet transactions without explicit --confirm-owner-approved-testnet-write approval." >&2
  exit 2
fi

export PATH="/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"
if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$SCRIPT_DIR/r10-runner.mjs" "$@"
