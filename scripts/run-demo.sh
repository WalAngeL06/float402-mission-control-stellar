#!/usr/bin/env bash
set -euo pipefail

# Portable 5-stage live Testnet demo runner for Float402 Mission Control v2.
# Uses local stellar-cli keyring aliases (never stores secret keys in repo).
export PATH="/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"
if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
WASM_PATH="$REPO_ROOT/contracts/mission-vault/target/wasm32v1-none/release/mission_vault.wasm"

EXPECTED_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
EXPECTED_USDC_SAC="CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"
EXPECTED_USDC_ISSUER="GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"

USDC_SAC="${USDC_SAC:-$EXPECTED_USDC_SAC}"
USDC_ISSUER="${USDC_ISSUER:-$EXPECTED_USDC_ISSUER}"
NETWORK="${STELLAR_NETWORK:-testnet}"
RPC_URL="https://soroban-testnet.stellar.org"
HORIZON_URL="https://horizon-testnet.stellar.org"
NET_FLAGS=(--rpc-url "$RPC_URL" --network-passphrase "$EXPECTED_NETWORK_PASSPHRASE")

echo "=== PREFLIGHT: VERIFY TESTNET PASSPHRASE & OFFICIAL USDC SAC BEFORE ANY SIGNATURE ==="
if [ "$NETWORK" != "testnet" ]; then
  echo "FATAL: Refusing non-testnet STELLAR_NETWORK='$NETWORK' (Mainnet NO-GO)." >&2
  exit 1
fi
if [ "$USDC_SAC" != "$EXPECTED_USDC_SAC" ]; then
  echo "FATAL: USDC_SAC='$USDC_SAC' != expected Testnet USDC SAC '$EXPECTED_USDC_SAC'." >&2
  exit 1
fi
if [ "$USDC_ISSUER" != "$EXPECTED_USDC_ISSUER" ]; then
  echo "FATAL: USDC_ISSUER='$USDC_ISSUER' != expected Testnet USDC issuer '$EXPECTED_USDC_ISSUER'." >&2
  exit 1
fi

HORIZON_ROOT=$(curl -fsS --max-time 15 "${HORIZON_URL%/}/") || {
  echo "FATAL: Failed to query Horizon at $HORIZON_URL" >&2
  exit 1
}
if ! printf '%s' "$HORIZON_ROOT" | grep -Eq '"network_passphrase"[[:space:]]*:[[:space:]]*"Test SDF Network ; September 2015"'; then
  echo "FATAL: Horizon network_passphrase does not match '$EXPECTED_NETWORK_PASSPHRASE'" >&2
  exit 1
fi

RPC_NET=$(curl -fsS --max-time 15 -X POST "$RPC_URL" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getNetwork"}') || {
  echo "FATAL: Failed to query Soroban RPC getNetwork at $RPC_URL" >&2
  exit 1
}
if ! printf '%s' "$RPC_NET" | grep -Eq '"passphrase"[[:space:]]*:[[:space:]]*"Test SDF Network ; September 2015"'; then
  echo "FATAL: Soroban RPC passphrase does not match '$EXPECTED_NETWORK_PASSPHRASE'" >&2
  exit 1
fi

HORIZON_ASSET=$(curl -fsS --max-time 15 "${HORIZON_URL%/}/assets?asset_code=USDC&asset_issuer=$EXPECTED_USDC_ISSUER") || {
  echo "FATAL: Failed to query Horizon USDC asset metadata" >&2
  exit 1
}
if ! printf '%s' "$HORIZON_ASSET" | grep -Eq "\"contract_id\"[[:space:]]*:[[:space:]]*\"$EXPECTED_USDC_SAC\""; then
  echo "FATAL: Horizon USDC ($EXPECTED_USDC_ISSUER) contract_id does not match '$EXPECTED_USDC_SAC'" >&2
  exit 1
fi

DERIVED_USDC_SAC=$(stellar contract id asset --asset "USDC:$EXPECTED_USDC_ISSUER" "${NET_FLAGS[@]}" 2>/dev/null | tr -d '[:space:]')
if [ "$DERIVED_USDC_SAC" != "$EXPECTED_USDC_SAC" ]; then
  echo "FATAL: stellar-cli derived SAC '$DERIVED_USDC_SAC' != '$EXPECTED_USDC_SAC'" >&2
  exit 1
fi
echo "Preflight PASS: passphrase='$EXPECTED_NETWORK_PASSPHRASE', USDC_SAC='$USDC_SAC' (issuer '$USDC_ISSUER')."

OWNER=$(stellar keys address f402-owner 2>/dev/null)
MANAGER=$(stellar keys address f402-manager 2>/dev/null)
RESEARCH=$(stellar keys address f402-research 2>/dev/null)
VISION=$(stellar keys address f402-vision 2>/dev/null)
VENDOR_R=$(stellar keys address f402-vendor-research 2>/dev/null)
VENDOR_V=$(stellar keys address f402-vendor-vision 2>/dev/null)

for addr_var in OWNER MANAGER RESEARCH VISION VENDOR_R VENDOR_V; do
  if [ -z "${!addr_var:-}" ]; then
    echo "FATAL: Missing stellar-cli keyring address for $addr_var" >&2
    exit 1
  fi
done

extract_tx() {
  grep -Eo '[0-9a-f]{64}' | head -n 1
}

read_balance() {
  stellar contract invoke --id "$USDC_SAC" --source-account f402-owner "${NET_FLAGS[@]}" --send=no -- balance --id "$1" 2>/dev/null | tr -d '" \r\n'
}

assert_no_transport_error() {
  local label="$1"
  local out="$2"
  if printf '%s' "$out" | grep -qiE 'timed out|timeout|error sending request|connection refused|connection reset|could not resolve|failed to lookup|HTTP status|502 Bad Gateway|503 Service|504 Gateway|transport error'; then
    echo "FATAL: Network/RPC transport failure during $label — aborting!" >&2
    exit 1
  fi
}

run_contract_sim_rejection() {
  local label="$1"
  local expected_err="$2"
  local source_alias="$3"
  shift 3

  set +e
  local out
  out=$(stellar contract invoke --id "$CONTRACT_ID" --source-account "$source_alias" "${NET_FLAGS[@]}" --send=no -- "$@" 2>&1)
  local code=$?
  set -e
  echo "Exit=$code"
  echo "$out"
  assert_no_transport_error "$label" "$out"

  if [ "$code" -eq 0 ]; then
    echo "FATAL: $label unexpectedly succeeded during --send=no simulation" >&2
    exit 1
  fi
  if ! printf '%s' "$out" | grep -Fq "$expected_err"; then
    echo "FATAL: $label did not match expected error '$expected_err'" >&2
    exit 1
  fi
  echo "[CONTRACT SIMULATION REJECTION] $label matched $expected_err (unsigned --send=no simulation, 0 stroops moved)"
}

run_missing_owner_auth_probe() {
  local label="$1"
  shift 1

  # 1. Execute non-submitting simulation via --send=no (must succeed in recording mode while mission is ACTIVE, and never timeout)
  set +e
  local sim_cli_out
  sim_cli_out=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-manager "${NET_FLAGS[@]}" --send=no -- "$@" 2>&1)
  local sim_cli_code=$?
  set -e
  echo "SimExit=$sim_cli_code"
  echo "$sim_cli_out"
  assert_no_transport_error "$label" "$sim_cli_out"
  if [ "$sim_cli_code" -ne 0 ]; then
    echo "FATAL: $label --send=no simulation failed unexpectedly (expected recording auth check while mission ACTIVE)" >&2
    exit 1
  fi

  # 2. Build unsigned XDR (--send=no --build-only) and verify Soroban RPC records required Owner auth that Manager cannot sign
  local tx_xdr
  tx_xdr=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-manager "${NET_FLAGS[@]}" --send=no --build-only -- "$@" 2>/dev/null | tr -d '\r\n')
  if [ -z "$tx_xdr" ]; then
    echo "FATAL: Failed to build unsigned XDR for $label" >&2
    exit 1
  fi

  local rpc_resp
  rpc_resp=$(curl -fsS --max-time 15 -X POST "$RPC_URL" \
    -H "Content-Type: application/json" \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"simulateTransaction\",\"params\":{\"transaction\":\"$tx_xdr\"}}") || {
    echo "FATAL: RPC simulateTransaction transport failure during $label" >&2
    exit 1
  }
  assert_no_transport_error "$label" "$rpc_resp"
  if printf '%s' "$rpc_resp" | grep -Eq '"error"[[:space:]]*:'; then
    echo "FATAL: RPC simulateTransaction returned error during $label: $rpc_resp" >&2
    exit 1
  fi

  local auth_b64
  auth_b64=$(printf '%s' "$rpc_resp" | grep -Eo '"auth":\["[^"]+"' | head -n 1 | sed -E 's/"auth":\["//;s/"$//')
  if [ -z "$auth_b64" ]; then
    echo "FATAL: Expected SorobanAuthorizationEntry in simulation result for $label" >&2
    exit 1
  fi

  local decoded_auth
  decoded_auth=$(printf '%s' "$auth_b64" | stellar xdr decode --type SorobanAuthorizationEntry --input single-base64 --output json 2>/dev/null) || {
    echo "FATAL: Failed to decode SorobanAuthorizationEntry for $label" >&2
    exit 1
  }
  echo "RequiredAuth=$decoded_auth"

  if ! printf '%s' "$decoded_auth" | grep -Fq "\"address\":\"$OWNER\""; then
    echo "FATAL: $label did not require Owner ($OWNER) authorization" >&2
    exit 1
  fi
  if ! printf '%s' "$decoded_auth" | grep -Fq '"signature":"void"'; then
    echo "FATAL: $label expected unsigned Owner auth entry" >&2
    exit 1
  fi
  echo "[AUTHORIZATION REJECTION - MISSING OWNER SIGNATURE] $label requires unsigned Owner ($OWNER) auth unavailable to f402-manager (--send=no)"
}

echo "=== 0A. BUILD & UPLOAD MISSIONVAULT V2 WASM ==="
cd "$REPO_ROOT/contracts/mission-vault"
stellar contract build >/dev/null
LOCAL_WASM_SHA256=$(shasum -a 256 "$WASM_PATH" | awk '{print $1}')
echo "LOCAL_WASM_SHA256=$LOCAL_WASM_SHA256"

UPLOAD_OUT=$(stellar contract upload --wasm "$WASM_PATH" --source-account f402-owner "${NET_FLAGS[@]}" 2>&1)
echo "$UPLOAD_OUT"
WASM_HASH=$(echo "$UPLOAD_OUT" | grep -Eo '[0-9a-f]{64}' | tail -n 1)
WASM_UPLOAD_TX=$(echo "$UPLOAD_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

PRE_OWNER=$(read_balance "$OWNER")
PRE_VR=$(read_balance "$VENDOR_R")
PRE_VV=$(read_balance "$VENDOR_V")
echo "PRE_BALANCES owner=$PRE_OWNER vendor_research=$PRE_VR vendor_vision=$PRE_VV"

NOW=$(date +%s)
MISSION_EXPIRY=$((NOW + 604800))
GRANT_EXPIRY=$((NOW + 86400))

INV1=$(printf "float402:stellar:v2:research:01" | shasum -a 256 | awk '{print $1}')
INV2=$(printf "float402:stellar:v2:vision:01" | shasum -a 256 | awk '{print $1}')
INV3=$(printf "float402:stellar:v2:vision:overcap" | shasum -a 256 | awk '{print $1}')
INV4=$(printf "float402:stellar:v2:vision:wrongvendor" | shasum -a 256 | awk '{print $1}')
INV5=$(printf "float402:stellar:v2:research:02" | shasum -a 256 | awk '{print $1}')

echo "=== 0B. DEPLOY MISSIONVAULT V2 TO TESTNET ==="
DEPLOY_OUT=$(stellar contract deploy \
  --wasm-hash "$WASM_HASH" \
  --source-account f402-owner \
  "${NET_FLAGS[@]}" \
  -- \
  --owner "$OWNER" \
  --manager "$MANAGER" \
  --asset "$USDC_SAC" \
  --mission_expiry "$MISSION_EXPIRY" 2>&1)
echo "$DEPLOY_OUT"
CONTRACT_ID=$(echo "$DEPLOY_OUT" | grep -Eo 'C[A-Z2-7]{55}' | tail -n 1)
DEPLOY_TX=$(echo "$DEPLOY_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)
echo "CONTRACT_ID=$CONTRACT_ID"

echo "=== STAGE 1A-1: OWNER APPROVES (research, vendor_research) ==="
AP1_OUT=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-owner "${NET_FLAGS[@]}" -- approve_pair --agent "$RESEARCH" --vendor "$VENDOR_R" 2>&1)
echo "$AP1_OUT"
AP1_TX=$(echo "$AP1_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

echo "=== STAGE 1A-2: OWNER APPROVES (vision, vendor_vision) ==="
AP2_OUT=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-owner "${NET_FLAGS[@]}" -- approve_pair --agent "$VISION" --vendor "$VENDOR_V" 2>&1)
echo "$AP2_OUT"
AP2_TX=$(echo "$AP2_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

echo "=== STAGE 1B: OWNER FUNDS 1.00 USDC (10000000) ==="
FUND_OUT=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-owner "${NET_FLAGS[@]}" -- fund --amount 10000000 2>&1)
echo "$FUND_OUT"
FUND_TX=$(echo "$FUND_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

echo "=== STAGE 1C-1: MANAGER GRANTS RESEARCH 0.40 USDC ==="
GR_OUT=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-manager "${NET_FLAGS[@]}" -- grant \
  --grant_id research \
  --agent "$RESEARCH" \
  --vendor "$VENDOR_R" \
  --cap 4000000 \
  --max_per_payment 2000000 \
  --expiry "$GRANT_EXPIRY" 2>&1)
echo "$GR_OUT"
GR_TX=$(echo "$GR_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

echo "=== STAGE 1C-2: MANAGER GRANTS VISION 0.30 USDC ==="
GV_OUT=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-manager "${NET_FLAGS[@]}" -- grant \
  --grant_id vision \
  --agent "$VISION" \
  --vendor "$VENDOR_V" \
  --cap 3000000 \
  --max_per_payment 2500000 \
  --expiry "$GRANT_EXPIRY" 2>&1)
echo "$GV_OUT"
GV_TX=$(echo "$GV_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

echo "=== STAGE 2A: RESEARCH PAYS 0.12 USDC (1200000) ==="
PAY_R1_OUT=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-research "${NET_FLAGS[@]}" -- pay \
  --grant_id research \
  --invoice_id "$INV1" \
  --vendor "$VENDOR_R" \
  --amount 1200000 2>&1)
echo "$PAY_R1_OUT"
PAY_R1_TX=$(echo "$PAY_R1_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

echo "=== STAGE 2B: VISION PAYS 0.10 USDC (1000000) ==="
PAY_V1_OUT=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-vision "${NET_FLAGS[@]}" -- pay \
  --grant_id vision \
  --invoice_id "$INV2" \
  --vendor "$VENDOR_V" \
  --amount 1000000 2>&1)
echo "$PAY_V1_OUT"
PAY_V1_TX=$(echo "$PAY_V1_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

echo "=== STAGE 3A: VISION OVER-CAP ATTEMPT 0.25 USDC ==="
run_contract_sim_rejection "Stage 3A (Over-Cap)" "Error(Contract, #15)" f402-vision \
  pay --grant_id vision --invoice_id "$INV3" --vendor "$VENDOR_V" --amount 2500000

echo "=== STAGE 3B: VISION WRONG VENDOR ATTEMPT ==="
run_contract_sim_rejection "Stage 3B (Wrong Vendor)" "Error(Contract, #13)" f402-vision \
  pay --grant_id vision --invoice_id "$INV4" --vendor "$VENDOR_R" --amount 500000

echo "=== STAGE 3C: MANAGER UNAUTHORIZED CLOSE ATTEMPT ==="
run_missing_owner_auth_probe "Stage 3C (Unauthorized close)" close

echo "=== STAGE 3D: MANAGER UNAPPROVED CROSS-PAIR GRANT ATTEMPT ==="
run_contract_sim_rejection "Stage 3D (Unapproved Pair)" "Error(Contract, #21)" f402-manager \
  grant --grant_id sybil --agent "$RESEARCH" --vendor "$VENDOR_V" \
  --cap 1000000 --max_per_payment 500000 --expiry "$GRANT_EXPIRY"

echo "=== STAGE 3E: MANAGER UNAUTHORIZED APPROVE_PAIR ATTEMPT ==="
run_missing_owner_auth_probe "Stage 3E (Unauthorized approve_pair)" \
  approve_pair --agent "$RESEARCH" --vendor "$VENDOR_V"

echo "=== STAGE 4: RESEARCH PAYS 0.08 USDC (800000) ==="
PAY_R2_OUT=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-research "${NET_FLAGS[@]}" -- pay \
  --grant_id research \
  --invoice_id "$INV5" \
  --vendor "$VENDOR_R" \
  --amount 800000 2>&1)
echo "$PAY_R2_OUT"
PAY_R2_TX=$(echo "$PAY_R2_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

echo "=== STAGE 5: OWNER CLOSES MISSION -> REFUNDS 0.70 USDC (7000000) ==="
CLOSE_OUT=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-owner "${NET_FLAGS[@]}" -- close 2>&1)
echo "$CLOSE_OUT"
CLOSE_TX=$(echo "$CLOSE_OUT" | grep -E 'Signing transaction:|stellar\.expert/explorer/testnet/tx/' | extract_tx)

echo "=== FINAL ON-CHAIN READBACK ==="
FINAL_STATUS=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-owner "${NET_FLAGS[@]}" --send=no -- status 2>/dev/null)
FINAL_GRANTS=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-owner "${NET_FLAGS[@]}" --send=no -- list_grants 2>/dev/null)
FINAL_PAIRS=$(stellar contract invoke --id "$CONTRACT_ID" --source-account f402-owner "${NET_FLAGS[@]}" --send=no -- list_approved_pairs 2>/dev/null)
POST_VAULT=$(read_balance "$CONTRACT_ID")
POST_OWNER=$(read_balance "$OWNER")
POST_VR=$(read_balance "$VENDOR_R")
POST_VV=$(read_balance "$VENDOR_V")

echo "STATUS=$FINAL_STATUS"
echo "GRANTS=$FINAL_GRANTS"
echo "PAIRS=$FINAL_PAIRS"
echo "POST_BALANCES vault=$POST_VAULT owner=$POST_OWNER vendor_research=$POST_VR vendor_vision=$POST_VV"

echo "=== SUMMARY IDS ==="
printf "CONTRACT_ID=%s\nWASM_HASH=%s\nLOCAL_WASM_SHA256=%s\nWASM_UPLOAD_TX=%s\nDEPLOY_TX=%s\nAP1_TX=%s\nAP2_TX=%s\nFUND_TX=%s\nGR_TX=%s\nGV_TX=%s\nPAY_R1_TX=%s\nPAY_V1_TX=%s\nPAY_R2_TX=%s\nCLOSE_TX=%s\nMISSION_EXPIRY=%s\nGRANT_EXPIRY=%s\nPRE_OWNER=%s\nPRE_VR=%s\nPRE_VV=%s\nPOST_VAULT=%s\nPOST_OWNER=%s\nPOST_VR=%s\nPOST_VV=%s\nINV1=%s\nINV2=%s\nINV3=%s\nINV4=%s\nINV5=%s\n" \
  "$CONTRACT_ID" "$WASM_HASH" "$LOCAL_WASM_SHA256" "$WASM_UPLOAD_TX" "$DEPLOY_TX" \
  "$AP1_TX" "$AP2_TX" "$FUND_TX" "$GR_TX" "$GV_TX" \
  "$PAY_R1_TX" "$PAY_V1_TX" "$PAY_R2_TX" "$CLOSE_TX" \
  "$MISSION_EXPIRY" "$GRANT_EXPIRY" \
  "$PRE_OWNER" "$PRE_VR" "$PRE_VV" \
  "$POST_VAULT" "$POST_OWNER" "$POST_VR" "$POST_VV" \
  "$INV1" "$INV2" "$INV3" "$INV4" "$INV5"
