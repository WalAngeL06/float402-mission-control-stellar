# Stellar Testnet Evidence Pack (v2 — Owner Allowlist)

- **Network:** Stellar Testnet (`Test SDF Network ; September 2015`, Protocol `30`)
- **Soroban RPC:** `https://soroban-testnet.stellar.org`
- **Active v2 Contract ID:** [`CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ`](https://stellar.expert/explorer/testnet/contract/CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ)
- **Asset Contract ID:** [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) (Official Testnet `USDC`, issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, 7 decimals)
- **Verification Timestamp (UTC):** `2026-12-29T10:02:41.803Z` (verified on live RPC at Ledger `6502978`, `closeTime: 1798538551`; dated Post-Close `--send=no` simulation logs captured at Ledger `6502208` on `2026-12-29T08:58:24Z`)

---

## 1. Source Commit <-> WASM SHA-256 <-> Live Contract Verification

| Artifact | Value | Verification |
| :--- | :--- | :--- |
| **Contract Source Commit** | `a632f96` (`feat/owner-allowlist-v2`, verified unchanged through `HEAD`) | Built with `stellar contract build --locked` (`stellar-cli 30.1.0`, `wasm32v1-none`) |
| **Local `mission_vault.wasm` SHA-256** | `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` (`19,235` bytes) | Computed via `shasum -a 256` during deploy & `--locked` rebuild |
| **Live On-Chain WASM SHA-256** | `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` (`19,235` bytes) | Fetched live from `CCDEJY...TOBQ` via `server.getContractWasmByContractId()` & SHA-256 hashed (`wasmHashMatches: true`) |
| **Preserved v1 Fallback Reference** | Tag `v1-trusted-manager` (`dcca4f7`) · Contract `CAW4WZ3L3BXK7A7XAK4L3F45DO4WDZ2NUYNIDLRJ27DFNHXY4LDUHH4D` · WASM `deac71e988976dd3a5165fa7cd7898592e8df854481cd041d5ca5d0735b2dbd1` | Retained untouched on git tag `v1-trusted-manager` |

---

## 2. Confirmed On-Chain Transactions (11 / 11 `SUCCESS`)

| Stage | Operation | Signer | Amount (USDC / Stroops) | Ledger | Transaction Hash | Result |
| :--- | :--- | :--- | :--- | ---: | :--- | :--- |
| **0** | Upload `mission_vault.wasm` (`19,235 B`) | `owner` | — | `6494323` | [`fcd47c2d...dffad9`](https://stellar.expert/explorer/testnet/tx/fcd47c2dbabed3c8c586413926f0b311dbad140e420eed762008574c13dffad9) | `SUCCESS` |
| **0** | Deploy `MissionVault` v2 instance | `owner` | — | `6494325` | [`7eaf1618...2ebde2`](https://stellar.expert/explorer/testnet/tx/7eaf1618f2879b38f68cf46e35fb80dce268478c6b3c02533aba4705a12ebde2) | `SUCCESS` |
| **1A** | `approve_pair(research, vendor_research)` | `owner` | — | `6494326` | [`2e71beb2...56191db`](https://stellar.expert/explorer/testnet/tx/2e71beb28581fe7722fffcee6d066497be1d8789a418b60915907251556191db) | `SUCCESS` |
| **1A** | `approve_pair(vision, vendor_vision)` | `owner` | — | `6494327` | [`e49c770d...088d7ab`](https://stellar.expert/explorer/testnet/tx/e49c770d344e860407ba4f61fe840dbdf47e4403cf9b8a47f712be5a7088d7ab) | `SUCCESS` |
| **1B** | `fund` MissionVault v2 | `owner` | `1.00 USDC` (`10000000`) | `6494328` | [`34bbdfb3...d24163`](https://stellar.expert/explorer/testnet/tx/34bbdfb3a2f99a58c959e95b44deb604bb630a51137ceaf6569bfc1fd6d24163) | `SUCCESS` |
| **1C** | `grant("research")` (`0.20` max/tx) | `manager` | `0.40 USDC` (`4000000`) | `6494329` | [`615eac48...a0528f7`](https://stellar.expert/explorer/testnet/tx/615eac486fc71d6264a4f58afa68ed8492e3b5433bed2a69e9457d008a0528f7) | `SUCCESS` |
| **1C** | `grant("vision")` (`0.25` max/tx) | `manager` | `0.30 USDC` (`3000000`) | `6494330` | [`de20f416...4a1a137`](https://stellar.expert/explorer/testnet/tx/de20f4162cb0721523e1e6b6cf80b60b5ac03724d3596633ca160d7594a1a137) | `SUCCESS` |
| **2A** | `pay("research", inv1)` -> Research Vendor | `research` | `0.12 USDC` (`1200000`) | `6494331` | [`04794d86...25ae36`](https://stellar.expert/explorer/testnet/tx/04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36) | `SUCCESS` |
| **2B** | `pay("vision", inv2)` -> Vision Vendor | `vision` | `0.10 USDC` (`1000000`) | `6494332` | [`24280e2f...399fb9`](https://stellar.expert/explorer/testnet/tx/24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9) | `SUCCESS` |
| **4** | `pay("research", inv5)` -> Research Vendor | `research` | `0.08 USDC` (`800000`) | `6494334` | [`31c1ca57...908619`](https://stellar.expert/explorer/testnet/tx/31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619) | `SUCCESS` |
| **5** | `close()` -> Refund unused + reserve | `owner` | `0.70 USDC` (`7000000`) | `6494335` | [`6c72d953...202e16b`](https://stellar.expert/explorer/testnet/tx/6c72d953e4abee2c4551c1c4c4b184e11f3d6529bc3339f6d7b84c1d4202e16b) | `SUCCESS` |

---

## 3. Historical Stage-3 Rejections (Active-Mission CLI Logs — Zero Tx Hash)

Every violating probe failed prior to submission with **zero** funds moved and **no** transaction hash (`txHash: null`). These fall into two distinct categories:
- **Contract Simulation Rejections** (`3A`, `3B`, `3D`): Rejected by `MissionVault` contract logic during Soroban RPC simulation (`Error(Contract, #15)`, `#13`, `#21`).
- **Dated Local CLI Signer Failures — Missing Owner Signing Key (Not Contract Rejections)** (`3C`, `3E`): Halted locally in `stellar-cli` before simulation/submission because `close()` and `approve_pair()` require the Owner signing key (`GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I`), which `f402-manager` lacks. Contract-level authorization enforcement on `close()` and `approve_pair()` is proven in `contracts/mission-vault/src/test.rs` via non-`mock_all_auths` tests (`test_auth_manager_cannot_close_and_drain_owner_funds` and `test_auth_manager_cannot_approve_pair`).

> **Historical CLI Context:** All five commands below reflect what was executed while the mission was `ACTIVE` (the original active-mission runner did **not** pass `--send=no`; `--send=no` and explicit `--rpc-url` / `--network-passphrase` flags were added afterward in `scripts/run-demo.sh`). Re-running `pay` or `grant` on the closed contract returns `#4 MissionNotActive` (see Section 3.5 below).

### 3A. Vision Over-Cap Payment (`0.25 USDC` vs `0.20 USDC` Remaining) — Contract Simulation Rejection
- **Rejection Kind:** `contract_simulation` (`evidenceNature: "historical_cli_log"`, no tx hash)
- **Verbatim CLI Output:**
  ```text
  ❌ error: transaction simulation failed: HostError: Error(Contract, #15)
  Error(Contract, #15): escalating Ok(ScErrorType::Contract) frame-exit to Err
  ```
- **Historical Stage-3 CLI Command (while mission was `ACTIVE`, without `--send=no`):**
  ```bash
  stellar contract invoke --id CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ --source-account f402-vision --network testnet -- pay --grant_id vision --invoice_id eb51b69848516bf4896f70e8400df46b1d689253a8a9bf32062374628f35eb36 --vendor GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL --amount 2500000
  ```

### 3B. Vision Wrong Vendor Payment (`vendor_research`) — Contract Simulation Rejection
- **Rejection Kind:** `contract_simulation` (`evidenceNature: "historical_cli_log"`, no tx hash)
- **Verbatim CLI Output:**
  ```text
  ❌ error: transaction simulation failed: HostError: Error(Contract, #13)
  Error(Contract, #13): escalating Ok(ScErrorType::Contract) frame-exit to Err
  ```
- **Historical Stage-3 CLI Command (while mission was `ACTIVE`, without `--send=no`):**
  ```bash
  stellar contract invoke --id CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ --source-account f402-vision --network testnet -- pay --grant_id vision --invoice_id 66333edc37f96468326e76d5e7e20b2917cab39f0c83e333219c8f7e5dcb34a0 --vendor GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2 --amount 500000
  ```

### 3C. Manager Unauthorized `close()` Attempt — Dated Local CLI Signer Failure (Missing Owner Signing Key, Not a Contract Rejection)
- **Rejection Kind:** `missing_owner_signature` (`evidenceNature: "historical_cli_log"`, no tx hash — local CLI halted before submission; contract auth proven separately by Rust non-`mock_all_auths` test `test_auth_manager_cannot_close_and_drain_owner_funds`)
- **Verbatim CLI Output:**
  ```text
  ℹ️  Simulating transaction…
  ❌ error: Missing signing key for account GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I
  ```
- **Historical Stage-3 CLI Command (while mission was `ACTIVE`, without `--send=no`):**
  ```bash
  stellar contract invoke --id CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ --source-account f402-manager --network testnet -- close
  ```

### 3D. Manager Unapproved Cross-Pair Delegation (`grant("sybil", research, vendor_vision, ...)`) — Contract Simulation Rejection
- **Rejection Kind:** `contract_simulation` (`evidenceNature: "historical_cli_log"`, no tx hash)
- **Verbatim CLI Output:**
  ```text
  ❌ error: transaction simulation failed: HostError: Error(Contract, #21)
  Error(Contract, #21): escalating Ok(ScErrorType::Contract) frame-exit to Err
  ```
- **Historical Stage-3 CLI Command (while mission was `ACTIVE`, without `--send=no`):**
  ```bash
  stellar contract invoke --id CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ --source-account f402-manager --network testnet -- grant --grant_id sybil --agent GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW --vendor GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL --cap 1000000 --max_per_payment 500000 --expiry 1798581679
  ```

### 3E. Manager Unauthorized `approve_pair()` Attempt — Dated Local CLI Signer Failure (Missing Owner Signing Key, Not a Contract Rejection)
- **Rejection Kind:** `missing_owner_signature` (`evidenceNature: "historical_cli_log"`, no tx hash — local CLI halted before submission; contract auth proven separately by Rust non-`mock_all_auths` test `test_auth_manager_cannot_approve_pair`)
- **Verbatim CLI Output:**
  ```text
  ℹ️  Simulating transaction…
  ❌ error: Missing signing key for account GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I
  ```
- **Historical Stage-3 CLI Command (while mission was `ACTIVE`, without `--send=no`):**
  ```bash
  stellar contract invoke --id CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ --source-account f402-manager --network testnet -- approve_pair --agent GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW --vendor GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL
  ```

---

## 3.5. Dated Post-Close Unsigned (`--send=no`) Simulation Logs (`Error(Contract, #4)` — Not Live Tx Proof)

Captured directly against `CCDEJY...TOBQ` after mission close at Ledger `6502208` (`2026-12-29T08:58:24Z–26Z`) using explicit `--rpc-url`, `--network-passphrase`, and `--send=no` (`evidenceNature: "dated_simulation_log"` — dated simulation logs with zero transactions submitted, not independent live tx proof):

- **Post-Close `pay` Probe (`PAY_RC=1`):**
  ```bash
  stellar contract invoke --id CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ \
    --source-account GCONQXSRTF2IJ5SUIKDVJQWHSKPLRX7FOXUKA25OLYCOPNKKUKGBVSXE \
    --rpc-url https://soroban-testnet.stellar.org \
    --network-passphrase "Test SDF Network ; September 2015" \
    --send=no -- pay --grant_id vision --invoice_id eb51b69848516bf4896f70e8400df46b1d689253a8a9bf32062374628f35eb36 --vendor GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL --amount 2500000
  ```
  Output: `❌ error: transaction simulation failed: HostError: Error(Contract, #4)` (`MissionNotActive`)

- **Post-Close `grant` Probe (`GRANT_RC=1`):**
  ```bash
  stellar contract invoke --id CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ \
    --source-account GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO \
    --rpc-url https://soroban-testnet.stellar.org \
    --network-passphrase "Test SDF Network ; September 2015" \
    --send=no -- grant --grant_id sybil --agent GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW --vendor GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL --cap 1000000 --max_per_payment 500000 --expiry 1798581679
  ```
  Output: `❌ error: transaction simulation failed: HostError: Error(Contract, #4)` (`MissionNotActive`)

---

## 4. Final Verified On-Chain Balances & Cryptographic Proof Verification

### Historical SAC Transfer Deltas (Derived from `resultMetaXdr` Events)

| Account / Contract | Address | Pre-Demo SAC | Post-Demo SAC | Net Delta (`stroops` / `USDC`) |
| :--- | :--- | ---: | ---: | ---: |
| `MissionVault` v2 | `CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ` | `0` | `0` | `0` (`0.00 USDC`) |
| `f402-vendor-research` | `GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2` | `2_000_000` | `4_000_000` | `+2_000_000` (`+0.20 USDC`) |
| `f402-vendor-vision` | `GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL` | `1_000_000` | `2_000_000` | `+1_000_000` (`+0.10 USDC`) |
| `f402-owner` | `GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I` | `47_000_000` | `44_000_000` | `-3_000_000` (`-0.30 USDC`) |

- **Accounting Invariant:** `funded (10_000_000) == spent (3_000_000) + unlocked (0) + active_allocated (0) + refunded (7_000_000)` -> **PASS**
- **Historical SAC Transfers Verified (`resultMetaXdr`):** **`11` confirmed transactions** produced **`5` USDC SAC `transfer` events** totaling **`2.00 USDC` (`20_000_000` stroops) aggregate transfer volume** (`fund` `10_000_000` + `pay` R1 `1_200_000` + `pay` V1 `1_000_000` + `pay` R2 `800_000` + `close` `7_000_000`), yielding net deltas `historicalTransferDeltasStroops` (`vault: 0`, `owner: -3_000_000`, `vendor_research: 2_000_000`, `vendor_vision: 1_000_000`).

### Independent Verification (`scripts/verify-testnet.mjs`)

Run `npm run verify:testnet` (`node scripts/verify-testnet.mjs`) and `npm run test:verifier` (fail-closed mutation tests) to independently verify against explicit `https://soroban-testnet.stellar.org` (`Test SDF Network ; September 2015`) and update [`evidence/verified-rpc-snapshot.json`](../evidence/verified-rpc-snapshot.json):
1. **Canonical Config, Historical Stage-3 & Dated Post-Close Log Checks:** Enforces exact `rpcUrl`, Official Testnet USDC SAC metadata (`symbol`, `code`, `issuer`, `decimals`, `stroopsPerUnit`, `contractId`), 6 actor addresses, all 5 unique `historical_cli_log` Stage-3 actions (without false `--send=no` claims), and both mandatory unique `dated_simulation_log` `postCloseUnsignedProbes`.
2. **11 Unique Transaction Envelopes (`envelopeXdr`):** Enforces exact uniqueness (`Set.size === 11`), decodes every `envelopeXdr` via `@stellar/stellar-sdk` (`TransactionBuilder.fromXDR(..., Networks.TESTNET)`), and verifies Testnet passphrase, target contract ID `CCDEJY...TOBQ`, source signer addresses, operation type (`uploadContractWasm`, `createContractV2`, `invokeContractFunction`), method (`__constructor`, `approve_pair`, `fund`, `grant`, `pay`, `close`), and decoded XDR arguments.
3. **Strict Ascending Ledger Ordering:** Confirms strictly ascending ledger sequence across all 11 lifecycle steps (`6494323` -> `6494335`).
4. **`resultMetaXdr` SAC Transfer Events:** Extracts and verifies all 5 Official Testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`) `transfer` events directly from `resultMetaXdr` rather than relying on mutable current wallet balances.
5. **Live WASM, Expiry & Contract State Readback:** Verifies live contract WASM bytecode SHA-256 `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` (`19,235` bytes), checks `status.mission_expiry === 1799100079`, compares `typeof status.expired === "boolean"` against `ledgerCloseTime >= mission_expiry` (preserving compatibility past the Jan 5, 2027 01:01:19 TSİ expiry boundary), asserts exact closed `status()` (`status=2`, `grant_count=2`, `refunded=7000000`, `actual_token_balance=0`), exact `list_grants()` IDs/actors/caps, exact `list_approved_pairs()` entries, tracks `ledgerRange` / `atomicLedgerRead` across all 7 RPC reads, and records observational current SAC balances separately.
