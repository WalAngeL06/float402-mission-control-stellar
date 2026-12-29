# Float402 Mission Control

**Scoped spending authority and programmable treasury management for autonomous AI teams — enforced on-chain by Stellar Soroban.**

> *"Float402 Mission Control gives autonomous AI teams scoped spending authority over a shared corporate treasury, enforced by Stellar smart contracts. Companies delegate spending without handing agents unrestricted custody."*

| Quick Proof & Live Links | Details |
| :--- | :--- |
| **Public GitHub Repository** | [`WalAngeL06/float402-mission-control-stellar`](https://github.com/WalAngeL06/float402-mission-control-stellar) |
| **Live Read-Only Dashboard (Vercel)** | [`https://float402-mission-control-stellar.vercel.app`](https://float402-mission-control-stellar.vercel.app) |
| **Live Contract (Stellar Testnet v2)** | [`CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ`](https://stellar.expert/explorer/testnet/contract/CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ) |
| **Verified On-Chain WASM SHA-256** | `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` (`19,235` bytes) |
| **Official Asset** | Official Testnet USDC SAC [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) (7 decimals, Testnet-only / **Mainnet NO-GO**) |
| **Verify Live On-Chain Proof** | `npm ci && npm run verify:testnet && npm run test:verifier` |
| **Run Read-Only Mission Control UI** | `cd web && npm ci && npm run build && npm run start` → `http://localhost:3000` |
| **Demo Walkthrough & Recording** | [`docs/DEMO-SCENARIO.md`](docs/DEMO-SCENARIO.md) · [`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md) · 3-min subtitle script [`docs/Float402-MissionControl-EN.srt`](docs/Float402-MissionControl-EN.srt) *(live dashboard: [float402-mission-control-stellar.vercel.app](https://float402-mission-control-stellar.vercel.app))* |

**What happens when your AI team is given access to company money?** Today, companies either split cash into fragmented standalone wallets or hand over shared keys and rely on prompt instructions. **Float402 Mission Control** locks corporate funds inside a single Soroban `MissionVault` contract with strict 3-tier role separation: **Owner** curates an on-chain `(worker, vendor)` allowlist and retains sole `revoke()`/`close()` custody; **Mission Manager** allocates budgets only to approved pairs with **zero withdraw authority**; **Worker Agents** sign directly with isolated Testnet keys and cannot exceed caps, pay wrong vendors, or replay invoices.

*(Upgraded from the earlier v1 Testnet deployment [`CAW4WZ3L3BXK7A7XAK4L3F45DO4WDZ2NUYNIDLRJ27DFNHXY4LDUHH4D`](https://stellar.expert/explorer/testnet/contract/CAW4WZ3L3BXK7A7XAK4L3F45DO4WDZ2NUYNIDLRJ27DFNHXY4LDUHH4D) to eliminate the Manager Sybil-pair delegation vector via Owner-approved `(worker, vendor)` allowlists.)*

---

## Concept Scope vs. New Stellar Hacks: Full Orbit 2026 Implementation

- **Prior Concept:** Float402's general AI-agent spend-cap and vendor-allowlist product concept.
- **New Work Built for Stellar Hacks: Full Orbit 2026:** The entire Stellar/Soroban codebase in this repository — the 3-tier `MissionVault` v2 Soroban Rust contract (Owner `(worker, vendor)` pair whitelist, zero-withdraw Manager delegation, isolated Worker `require_auth()` payments, global `BytesN<32>` invoice replay protection, 7-decimal Official Testnet USDC SAC custody, single-use `close()` sweep), `38` Rust unit/auth/rollback/TTL tests, the `@stellar/stellar-sdk` XDR/`resultMetaXdr` verifier (`19` fail-closed tests), the read-only Next.js Mission Control dashboard (`20` tests), and verified Stellar Testnet evidence.

---

## 3-Tier Corporate Treasury Architecture

```text
Corporate Treasury (Owner: GD6G27...LO5I)
  │  approve_pair() whitelist · revoke_pair() pause · fund(1.00 USDC) · revoke() · close() -> reclaims 0.70 USDC
  ▼
MissionVault v2 Contract (CCDEJY...TOBQ)
  │  Holds all treasury funds in USDC SAC; enforces every invariant & pair whitelist on-chain
  │
  ├── Mission Manager (GDBRVE...VPGO) — 0 Withdraw / 0 Whitelist / 0 Close Authority
  │     └── Delegates scoped grants ONLY to Owner-approved (agent, vendor) pairs (0.30 USDC reserve kept)
  │
  ├── Research Worker Agent (GBPEYT...RTFGW) — Owner-Approved Pair -> Research API Vendor (GBA4UH...BXE2)
  │     └── Grant: 0.40 USDC cap · 0.20 USDC max/tx · Spent: 0.12 + 0.08 = 0.20 USDC
  │
  └── Vision Worker Agent (GCONQX...VSXE) — Owner-Approved Pair -> Vision API Vendor (GBNEQU...YJCL)
        └── Grant: 0.30 USDC cap · 0.25 USDC max/tx · Spent: 0.10 USDC · Rejected on 0.25 over-cap & wrong vendor
```

---

## Verified 5-Stage Testnet Run (11 Confirmed Txs + 5 Historical Stage-3 Rejections)

| Stage | Operation / Historical Stage-3 CLI Probe | Result | Amount |
| :--- | :--- | :--- | ---: |
| **0** | Upload `mission_vault.wasm` (`19,235 B`) & deploy v2 instance | `SUCCESS` (`fcd47c2d...`, `7eaf1618...`) | — |
| **1A** | Owner approves `(research, vendor_research)` & `(vision, vendor_vision)` | `SUCCESS` (`2e71beb2...`, `e49c770d...`) | — |
| **1B–1C** | Owner funds `1.00 USDC`; Manager grants `0.40` (Research) & `0.30` (Vision) | `SUCCESS` (`34bbdfb3...`, `615eac48...`, `de20f416...`) | `1.00 USDC` |
| **2** | Research pays `0.12 USDC` (`inv1`); Vision pays `0.10 USDC` (`inv2`) | `SUCCESS` (`04794d86...`, `24280e2f...`) | `0.22 USDC` |
| **3A** | Vision simulates `pay` for `0.25` with `0.20` left *(Historical Stage-3 CLI)* | **Contract Simulation Rejection** (`Error(Contract, #15)`) | `0.00 USDC` |
| **3B** | Vision simulates `pay` targeting Research Vendor *(Historical Stage-3 CLI)* | **Contract Simulation Rejection** (`Error(Contract, #13)`) | `0.00 USDC` |
| **3C** | Manager invokes `close()` without Owner key *(Dated Local CLI Signer Failure)* | **Dated Local CLI Signer Failure** (Missing Owner key — not a contract rejection) | `0.00 USDC` |
| **3D** | Manager simulates `grant` for unapproved `(research, vendor_vision)` *(Historical Stage-3 CLI)* | **Contract Simulation Rejection** (`Error(Contract, #21)`) | `0.00 USDC` |
| **3E** | Manager invokes `approve_pair()` without Owner key *(Dated Local CLI Signer Failure)* | **Dated Local CLI Signer Failure** (Missing Owner key — not a contract rejection) | `0.00 USDC` |
| **4** | Research stays isolated and pays `0.08 USDC` (`inv5`) | `SUCCESS` (`31c1ca57...`) | `0.08 USDC` |
| **5** | Owner calls `close()` -> sweeps `0.30` reserve + `0.40` unused caps | `SUCCESS` (`6c72d953...`) | `0.70 USDC` |

*(Historical Stage-3 CLI logs were captured while the mission was `ACTIVE` without `--send=no`: `3A`, `3B`, and `3D` are contract simulation rejections aborted by Soroban RPC prior to submission, whereas `3C` and `3E` are **dated local CLI signer failures — not contract rejections** — because `f402-manager` lacked the Owner signing key locally before submission. Contract-level authorization enforcement on `close()` and `approve_pair()` is proven directly in [`contracts/mission-vault/src/test.rs`](contracts/mission-vault/src/test.rs) via non-`mock_all_auths` unit tests `test_auth_manager_cannot_close_and_drain_owner_funds` and `test_auth_manager_cannot_approve_pair`. On the now-`CLOSED` contract, unsigned `--send=no` simulations captured as dated simulation logs — not independent live tx proof — in [`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md) return `Error(Contract, #4) MissionNotActive`. The hardened `scripts/run-demo.sh` now adds `--send=no` and explicit `--rpc-url`/`--network-passphrase` flags for future reproducible runs.)*

**Verified Final Invariant:** `funded (10_000_000) == spent (3_000_000) + unlocked (0) + active_allocated (0) + refunded (7_000_000)` · `actual_token_balance == 0` · `untracked_surplus == 0`.
**Verified On-Chain Movement Summary (`resultMetaXdr`):** **`11` confirmed transactions** produced **`5` USDC SAC `transfer` events** totaling **`2.00 USDC` (`20_000_000` stroops) aggregate movement volume** (`1.00 USDC` incoming Owner funding + `0.30 USDC` Worker payments + `0.70 USDC` Owner close refund), giving net deltas `Owner -0.30 USDC`, `Research Vendor +0.20 USDC`, `Vision Vendor +0.10 USDC`, `Vault 0.00 USDC`.

---

## Security & Operational Boundaries (Summary)

- **`revoke_pair` vs `revoke(grant_id)`:** `revoke_pair(agent, vendor)` is a **reversible pause** on `(agent, vendor)` — re-calling `approve_pair` re-enables previously funded active grants for that pair. **Permanent grant cancellation** requires `revoke(grant_id)`, which returns unspent grant balance to `unlocked`.
- **Cumulative Grant Cap & Pair Cap:** `MAX_GRANTS = 32` is a **mission lifetime cumulative cap** (revoked or exhausted grant slots are **not** recycled); `MAX_APPROVED_PAIRS = 64` caps concurrently approved pairs.
- **Invoice Replay Scope:** `DataKey::Invoice(BytesN<32>)` guarantees only on-chain uniqueness of the exact 32-byte `invoice_id` within a single `MissionVault` instance; it does not validate commercial invoices, off-chain payment delivery, or vendor honesty.
- **Asset, Freeze/Clawback, TTL & Environment Boundaries:** Built exclusively for Official Testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, 7 decimals); subject to Stellar asset issuer / trustline authorization, freeze, and clawback controls; `518_400`-ledger target Soroban persistent/instance TTL extension clamped to network `max_ttl()` (actual calendar duration depends on network TTL configuration, ledger cadence, and most recent extension call — ~30 days at ~5s/ledger is an estimate only, not a fixed guarantee; archived entries require `RestoreFootprintOp` or Protocol 23+ auto-restore rent bumps); **NO generic arbitrary-token security guarantee** and explicit **Mainnet NO-GO**.

---

## Independent Verification & Security Checks

1. **Cryptographic On-Chain RPC & XDR Verification (Fail-Closed Mutation Suite):**
   ```bash
   npm ci && npm run verify:testnet && npm run test:verifier
   ```
   Verifies all `11` unique transaction hashes (`SUCCESS`), decodes all `11` `envelopeXdr` and `resultMetaXdr` payloads via `@stellar/stellar-sdk`, enforces strict ascending ledger order (`6494323..6494335`), extracts and sums all `5` USDC SAC `transfer` events (`2.00 USDC` / `20_000_000` stroops total movement volume) directly from `resultMetaXdr`, validates all `5` unique historical Stage-3 log entries, `2` unique dated Post-Close simulation logs (`--send=no`), exact closed-contract state/grant/pair readback, ledger-time-aware `expired === (ledgerCloseTime >= mission_expiry)` checks (valid past Jan 5, 2027 expiry), fetches live contract WASM from explicit `https://soroban-testnet.stellar.org` (`d4470ebb...`, `19,235` bytes), and runs fail-closed verifier mutation tests (`npm run test:verifier`).
2. **Soroban Smart Contract Tests (`38/38` Passing):**
   ```bash
   cd contracts/mission-vault
   cargo test --locked
   cargo clippy --locked --tests -- -D warnings
   stellar contract build --locked
   ```
   Includes `8` non-`mock_all_auths` granular `MockAuth` cross-role tests (`try_*`), Owner pair whitelist & revocation pause/kill-switch tests, `MockFlakyToken` atomic rollback tests (`fund`, `pay`, `close`), `MAX_GRANTS = 32` & `MAX_APPROVED_PAIRS = 64` boundary tests, `518_400`-ledger TTL/archival tests (including first-access archived invoice replay block), and untracked direct-transfer isolation.
3. **Web Read-Only UI, Production Advisory Audit & Publication Security Scan:**
   ```bash
   npm run security:scan
   npm audit --omit=dev && npm --prefix web audit --omit=dev
   cd web && npm ci && npm run check:no-mock && npm test && npm run lint && npx tsc --noEmit && npm run build
   ```
   `scripts/security-scan.mjs` audits `workspace` and `gitHistory` separately (`0` workspace secrets/forbidden/hygiene findings; `0` `gitHistory` secrets, while flagging dirty pre-squash refs as `publishSafeRawHistory: false`). Production dependency audits report `0` vulnerabilities (`--omit=dev`, via `axios@1.23.0` / `postcss@8.5.35` overrides). The read-only Next.js dashboard uses a per-instance serverless cache (`15s` verified / `5s` failure/fallback TTL), an `8s` SDK per-call timeout with a `12s` overall HTTP response deadline (`Promise.race`; underlying SDK requests are not aborted mid-flight via `AbortSignal`), a `12`-call budget, strict 4-state payload validation (`LIVE VERIFIED`, `CACHED VERIFIED (TTL)`, `VERIFICATION FAILED`, `CACHED SNAPSHOT`), and contains zero private keys, signers, or fund-moving endpoints.

---

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/SECURITY-MODEL.md`](docs/SECURITY-MODEL.md)
- [`docs/DEMO-SCENARIO.md`](docs/DEMO-SCENARIO.md) · [`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md) · [`docs/AUDIT-REPORT.md`](docs/AUDIT-REPORT.md)
- [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md) · [`docs/SUBMISSION-DRAFT.md`](docs/SUBMISSION-DRAFT.md)

## License

MIT License (`Copyright (c) 2026 Angel Dev Studio and Float402 Mission Control contributors`) — see [`LICENSE`](LICENSE). Third-party package licenses for dependencies are preserved via [`package-lock.json`](package-lock.json) and [`contracts/mission-vault/Cargo.lock`](contracts/mission-vault/Cargo.lock).
