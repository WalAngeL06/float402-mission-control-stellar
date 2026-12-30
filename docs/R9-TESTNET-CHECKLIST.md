# Float402 Mission Rescue (R9) — Read-Only & Unsigned Testnet Execution Checklist

*(Planning template only — zero live signing, zero Testnet transactions, and zero contract deployment performed in R9.1. Requires explicit Owner approval before running any signed Testnet step. **Mainnet NO-GO**.)*

## 1. Strict Separation Guarantees

- Historical closed Testnet v2 contract [`CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ`](https://stellar.expert/explorer/testnet/contract/CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ) and verified `1.00 funded / 0.30 spent / 0.70 refunded` CFO receipt stay **permanently frozen and unchanged**.
- Example `plannedContractId` (`CC6FPUHVEMPG5SF5A6WVHNW5R3GQKEOLNZHVFYJEKJWRK2DSB5KTPLKR`) in offline R9 manifests is an **un-deployed planning placeholder** and confers **zero live execution authority**.
- R9 does not change Rust contracts (`contracts/` stays byte-identical to `ecefb37`) — any future live run deploys a fresh isolated instance of frozen WASM `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` (`19,235` bytes).

## 2. Offline / Read-Only Pre-Flight Checks (Zero Keys Needed)

1. Verify historical Testnet v2 proof read-only (ensuring zero unintended drift):
   ```bash
   npm run verify:testnet
   ```
2. Validate Phase 1 allocation & containment manifest offline:
   ```bash
   npm run --silent sdk:plan -- --manifest phase1-rescue-manifest.json --offline --json
   ```
   Confirm exit code `0` and `localPreflight.ok === true`.
3. **Important Limitation of Offline Helpers & Generic Phase 2 CLI:**
   - Generic standalone Phase 2 CLI (`sdk:plan -- --manifest phase2-rescue-manifest.json --offline --json`) validates `C` operations (`approve_pair` / `grant` / `pay` / `close`) only and returns **`ok: false`** against an empty initial state.
   - `validateStage6KeystoneForPhase2()` / `simulateIsolatedPhase2Failover()` is an offline planning helper only and **grants zero signing authority**. Moreover, `SandboxState.paidInvoices` checks paid 32-byte invoice ID membership only — it **cannot cryptographically prove that A (`0.12`) and B (`0.10`) were not swapped** across grants/vendors in prior history.

## 3. Exact Stage 6 Keystone Gate + Separate Live A/B Verification Before Phase 2

Before any future Owner-approved Phase 2 live execution (`approve_pair(f402-research, f402-vendor-vision)` -> `grant("backup_rescue", 0.10)` -> `pay(0.10)` -> `close()`), verify **both**:
1. **Separate Live Read-Only Proof of Transaction A and Transaction B:** Inspect real confirmed Stellar transactions for `A` and `B` directly via Soroban RPC / `getTransaction` XDR decode to prove exact `txHash`, `source` signer, `vendor`, `grantId`, `amount` (`1_200_000` / `1_000_000` stroops), and Official USDC SAC `asset` transfer events (ruling out swapped A/B history).
2. **Current Atomic Chain State Readback:** Verify all Stage 6 state values cleanly on the same latest ledger via read-only RPC (`sdk:plan --manifest ... --json`):

| Field | Required Stage 6 Value |
| :--- | :--- |
| `status` | `1` (`ACTIVE`, `invariantOk === true`) |
| `funded` | `10_000_000` stroops (`1.00 USDC`) |
| `spent` | `2_200_000` stroops (`0.22 USDC`: A `0.12` + B `0.10`) |
| `unlocked` | `5_800_000` stroops (`0.58 USDC` returned from `revoke("primary_research")`) |
| `activeAllocated` | `2_000_000` stroops (`0.20 USDC` on `secondary_vision`) |
| `refunded` | `0` stroops |
| `primary_research` | `revoked: true`, `spent: 1_200_000`, pair `(f402-research, f402-vendor-research)` disabled |
| `secondary_vision` | `revoked: false`, `remaining: 2_000_000`, pair `(f402-vision, f402-vendor-vision)` approved |
| `paidInvoices` | Contains both `INVOICE_A` (`0.12`) and `INVOICE_B` (`0.10`) |

## 4. Human Owner Approval Gates Required for Live Action

- Explicit Owner approval required for: fresh contract deployment on Stellar Testnet, Testnet USDC funding, Phase 1/2 key signing, GitHub public branch/tag push, Vercel production deployment, and DoraHacks BUIDL submission.
