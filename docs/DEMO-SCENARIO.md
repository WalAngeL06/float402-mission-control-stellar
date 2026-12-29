# Demo Scenario — 5-Stage Stellar Testnet v2 Walkthrough

This document describes the reproducible 5-stage live Testnet demo scripted in [`scripts/run-demo.sh`](../scripts/run-demo.sh).

## Cast of Isolated Stellar Testnet Identities

| Alias | Public Address | Role |
| :--- | :--- | :--- |
| `f402-owner` | `GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I` | Corporate Treasury Owner (curates pair whitelist, funds, closes) |
| `f402-manager` | `GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO` | Mission Manager (delegates grants only to Owner-approved pairs) |
| `f402-research` | `GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW` | Worker Agent (`research`) |
| `f402-vision` | `GCONQXSRTF2IJ5SUIKDVJQWHSKPLRX7FOXUKA25OLYCOPNKKUKGBVSXE` | Worker Agent (`vision`) |
| `f402-vendor-research` | `GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2` | Approved Research API Vendor |
| `f402-vendor-vision` | `GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL` | Approved Vision Inference Vendor |

All secret keys reside strictly in the deployer's local `stellar-cli` keyring and are **never** stored in the repository or web bundle. Before signing any transaction, `scripts/run-demo.sh` verifies that `STELLAR_NETWORK=testnet`, Horizon `/` and Soroban RPC `getNetwork` match `"Test SDF Network ; September 2015"`, and Horizon `/assets` plus `stellar contract id asset` match Official Testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`).

## Stage-by-Stage Execution

1. **Deployment (`Stage 0`)**
   - `f402-owner` uploads `mission_vault.wasm` (`19,235` bytes, SHA-256 `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f`) and deploys `MissionVault` v2 (`CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ`).
2. **Owner Pair Whitelist, Treasury Funding & Scoped Grants (`Stage 1`)**
   - `f402-owner` calls `approve_pair(research, vendor_research)` and `approve_pair(vision, vendor_vision)`.
   - `f402-owner` calls `fund(10_000_000)` (`1.00 USDC`).
   - `f402-manager` calls `grant("research", research, vendor_research, 4_000_000, 2_000_000, expiry)` (`0.40 USDC` cap, `0.20` max/tx).
   - `f402-manager` calls `grant("vision", vision, vendor_vision, 3_000_000, 2_500_000, expiry)` (`0.30 USDC` cap, `0.25` max/tx).
   - Unallocated reserve remaining in `unlocked`: `0.30 USDC` (`3_000_000` stroops).
3. **Authorized Worker Payments (`Stage 2`)**
   - `f402-research` calls `pay("research", inv1, vendor_research, 1_200_000)` (`0.12 USDC`).
   - `f402-vision` calls `pay("vision", inv2, vendor_vision, 1_000_000)` (`0.10 USDC`).
4. **Stage-3 Boundary Probes (`Stage 3`)**
   Historical active-mission CLI logs executed without `--send=no`: `3A`, `3B`, `3D` aborted during Soroban simulation prior to submission (`Error(Contract, #15)`, `#13`, `#21`), while `3C` and `3E` stopped in the CLI because `f402-manager` lacks the Owner signing key. Afterward, `scripts/run-demo.sh` was hardened with explicit `--rpc-url`, `--network-passphrase`, and non-submitting `--send=no` simulation flags; re-running `pay` or `grant` unsigned (`--send=no`) on the now-`CLOSED` contract `CCDEJY...TOBQ` returns `Error(Contract, #4) MissionNotActive` (captured separately at Ledger `6502208`).
   - **Contract Simulation Rejections:**
     - **3A (Over-Cap):** `f402-vision` calls `pay` for `2_500_000` (`0.25 USDC` against `0.20` remaining) -> **Contract Simulation Rejection** (`Error(Contract, #15) ExceedsGrantRemaining`).
     - **3B (Wrong Vendor):** `f402-vision` calls `pay` targeting `vendor_research` -> **Contract Simulation Rejection** (`Error(Contract, #13) InvalidVendor`).
     - **3D (Unapproved Cross-Pair Grant):** `f402-manager` calls `grant("sybil", research, vendor_vision, ...)` -> **Contract Simulation Rejection** (`Error(Contract, #21) PairNotApproved`).
   - **Dated Local CLI Signer Failures — Missing Owner Signing Key (Not Contract Rejections):**
     - **3C (Manager `close()`):** `f402-manager` invokes `close()` (`--send=no --build-only` + `simulateTransaction` + `stellar xdr decode` in the hardened runner; local missing-signing-key halt in the historical CLI capture, not a contract rejection — contract-level enforcement proven by Rust non-`mock_all_auths` test `test_auth_manager_cannot_close_and_drain_owner_funds`).
     - **3E (Manager `approve_pair()`):** `f402-manager` invokes `approve_pair(...)` -> local missing-signing-key halt (`GD6G27...LO5I` Owner key unavailable to `f402-manager`, not a contract rejection — contract-level enforcement proven by Rust non-`mock_all_auths` test `test_auth_manager_cannot_approve_pair`).
5. **Fault Isolation (`Stage 4`)**
   - `f402-research` remains unaffected and calls `pay("research", inv5, vendor_research, 800_000)` (`0.08 USDC`), bringing Research total spend to `0.20 USDC` and total mission spend to `0.30 USDC`.
6. **Close & Refund (`Stage 5`)**
   - `f402-owner` calls `close()`. The contract sweeps `0.30` (`unlocked`) + `0.20` (Research unused) + `0.20` (Vision unused) = `0.70 USDC` (`7_000_000` stroops) back to `f402-owner`, closing the vault permanently (`actual_token_balance = 0`).
