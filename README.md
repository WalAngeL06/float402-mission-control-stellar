# Float402 Mission Control

**Scoped spending authority and programmable treasury management for autonomous AI teams — enforced on-chain by Stellar Soroban.**

> *"Float402 Mission Control gives autonomous AI teams scoped spending authority over a shared corporate treasury, enforced by Stellar smart contracts. Companies delegate spending without handing agents unrestricted custody."*

| Quick Proof & Live Links | Details |
| :--- | :--- |
| **Public GitHub Repository** | [`WalAngeL06/float402-mission-control-stellar`](https://github.com/WalAngeL06/float402-mission-control-stellar) |
| **Live Read-Only Dashboard (Vercel)** | [`https://float402-mission-control-stellar.vercel.app`](https://float402-mission-control-stellar.vercel.app) *(Live R22+ production build — all 8 routes verified HTTP 200)* |
| **90-Second Judge Walkthrough** | [`JUDGE.md`](JUDGE.md) — step-by-step live verification on Vercel & CLI |
| **Live Contract (Stellar Testnet v2)** | [`CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ`](https://stellar.expert/explorer/testnet/contract/CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ) |
| **Verified On-Chain WASM SHA-256** | `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` (`19,235` bytes) |
| **Official Asset** | Official Testnet USDC SAC [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) (7 decimals, Testnet-only / **Mainnet NO-GO**) |
| **Verify Live On-Chain Proof** | `npm ci && npm run verify:testnet && npm run test:verifier` |
| **Run Read-Only Web App & Local Checkout** | `cd web && npm ci && npm run build && npm run start` → `http://localhost:3000` (start loopback checkout in another terminal via `npm run demo:agent-checkout`) |
| **Demo Walkthrough & Recording** | [`docs/DEMO-SCENARIO.md`](docs/DEMO-SCENARIO.md) · [`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md) · 3-min subtitle script [`docs/Float402-MissionControl-EN.srt`](docs/Float402-MissionControl-EN.srt) *(live dashboard: [float402-mission-control-stellar.vercel.app](https://float402-mission-control-stellar.vercel.app))* |

**What happens when your AI team is given access to company money?** Today, companies either split cash into fragmented standalone wallets or hand over shared keys and rely on prompt instructions. **Float402 Mission Control** locks corporate funds inside a single Soroban `MissionVault` contract with strict 3-tier role separation: **Owner** curates an on-chain `(worker, vendor)` allowlist and retains sole `revoke()`/`close()` custody; **Mission Manager** allocates budgets only to approved pairs with **zero withdraw authority**; **Worker Agents** sign directly with isolated Testnet keys and cannot exceed caps, pay wrong vendors, or replay invoices.

*(Upgraded from the earlier v1 Testnet deployment [`CAW4WZ3L3BXK7A7XAK4L3F45DO4WDZ2NUYNIDLRJ27DFNHXY4LDUHH4D`](https://stellar.expert/explorer/testnet/contract/CAW4WZ3L3BXK7A7XAK4L3F45DO4WDZ2NUYNIDLRJ27DFNHXY4LDUHH4D) to eliminate the Manager Sybil-pair delegation vector via Owner-approved `(worker, vendor)` allowlists.)*

---

## Concept Scope vs. New Stellar Hacks: Full Orbit 2026 Implementation

- **Prior Concept:** Float402's general AI-agent spend-cap and vendor-allowlist product concept.
- **New Work Built for Stellar Hacks: Full Orbit 2026:** The entire Stellar/Soroban codebase in this repository — the 3-tier `MissionVault` v2 Soroban Rust contract (Owner `(worker, vendor)` pair whitelist, zero-withdraw Manager delegation, isolated Worker `require_auth()` payments, global `BytesN<32>` invoice replay protection, 7-decimal Official Testnet USDC SAC custody, single-use `close()` sweep), `38` Rust unit/auth/rollback/TTL tests, the `@stellar/stellar-sdk` XDR/`resultMetaXdr` verifier (`19` fail-closed tests), the read-only Next.js Mission Control dashboard (`170+` web unit tests across 16 suites), and verified Stellar Testnet evidence.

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

## Unified Mission Control Panel (8 Routes — Basic/Advanced, `/learn`, EN/TR & Honest Mode Boundaries)

All 8 routes share one unified `<MissionShell>` navigation bar (`web/src/lib/navigation.ts`, `web/src/components/mission-shell.tsx`) with an explicit per-route trust badge, a **Basic / Advanced** mode switch (`default: Basic` on first visit, persisted in `localStorage` + `?mode=`), a full **`EN / TR` bilingual switcher** (`default: EN`, persisted in `localStorage` + `?lang=`, preserving domain terms like `Stellar`, `Soroban`, `USDC`, `DeFi`, `AI`, `Testnet`, `Blend`, `DeFindex`, `Float402`, `MissionVault`, `CFO`, `OCR`, `Qwen`), mobile drawer (`375x812`), and print isolation for `/panel#cfo-receipt`. Live Soroban Testnet reads are strictly separated from browser-local and loopback simulators (**zero server private keys, zero signing, explicit Mainnet NO-GO**):

| Route | Workspace | Group | Trust Mode Badge | Honest Execution & Network Boundary |
| :--- | :--- | :--- | :--- | :--- |
| `/` | **Overview** *(Basic Home / Advanced Hub)* | Hub | `Testnet Proof + Hub` | Default **Basic Mode** shows a jargon-free intro, 3 protection steps, and a local 7-decimal `bigint` **30-Second Safe Cash Check**; **Advanced Mode** reveals the verified MissionVault v2 proof (`1.00 / 0.30 / 0.70 USDC`, 11 confirmed Testnet txs) + unified 6-workspace matrix |
| `/learn` | **Learn & Guide** | Learn | `Beginner Guide` | Plain-language EN/TR guide clarifying corporate treasury & AI payment safety (not a speculative `trading` exchange), 4-step money-safety diagram, filterable 8-concept glossary, and 6-workspace Advanced roadmap. Read-only, zero keys or transfers |
| `/panel` | **Mission Control** | Operations | `Live Testnet Read-Only` | Live Soroban RPC read-only verification (`/api/mission/live`) + printable CFO Mission Receipt (`#cfo-receipt`). Zero keys or signing |
| `/reconcile` | **Payment Review** | Operations | `Live RPC + Local AI` | Historical payment evidence + opt-in live Testnet RPC hash check (`/api/mission/payments`) + browser-local PDF/OCR & optional on-device AI |
| `/treasury` | **Treasury & DeFi** | Operations | `Local Plan + Live Pool RPC` | Local 30-day 7-decimal `bigint` runway + R15 report import + 3-tier zero-setup AI (Instant Engine, optional server `GEMINI_API_KEY` `/api/treasury/ai-brief`, optional loopback Ollama/LM Studio/Jan/llama.cpp with connection test & setup guide) + live read-only Testnet Blend/DeFindex pool inspection & unsigned simulation (`Rejected during simulation`, `txHash: null`) |
| `/sandbox` | **Policy Sandbox** | Simulation | `Local Simulation` | Browser-local `policy-engine.mjs` + side-by-side Policy Compare (`#policy-compare`) + unsigned Testnet manifest export |
| `/checkout` | **Agent Checkout** | Simulation | `Local Simulation (402)` | Loopback-only (`127.0.0.1:4021`) HTTP 402 → SVG demo (`x402Compliant: false`), excluded from `/panel` CFO Receipt; hosted preview stays non-interactive |
| `/rescue` | **Mission Rescue** | Simulation | `Local Simulation` | Deterministic 9-stage (`0.32 / 0.68`) vendor failover simulation, strictly isolated from the historical `1.00 / 0.30 / 0.70` Testnet proof |

---

## Mission SDK Planner & Interactive Sandbox (`/sandbox`)

Design, preflight, inspect live read-only Soroban state, and build **unsigned** Stellar Testnet transaction envelopes locally or in the interactive browser sandbox — without private keys (`S...`), signers, or `sendTransaction`.

### 1. Quickstart Commands

- **Interactive Browser Policy Sandbox (`/sandbox` & `/sandbox#policy-compare`):**
  ```bash
  npm --prefix web ci
  npm --prefix web run dev
  # Open http://localhost:3000/sandbox
  ```
- **Local Agent Service Checkout Demo (`/checkout` — Localhost-Only Simulation, Two Terminals):**
  The `/checkout` route speaks strictly to a loopback HTTP server bound only to `127.0.0.1:4021` (with strict loopback-only CORS — hosted origins never auto-connect to your machine or weaken CORS). Run from a clean clone:
  ```bash
  # Terminal 1 (from repo root) — start local HTTP 402 -> SVG server on 127.0.0.1:4021
  npm ci
  npm run demo:agent-checkout

  # Terminal 2 (in web/) — build & serve production UI locally, then open http://localhost:3000/checkout
  cd web
  npm ci && npm run build && npm run start
  ```
  *Honesty & Session Boundaries:* Settlement in `/checkout` is an **ephemeral in-memory local policy simulation** (`policy-engine.mjs`, `settlementMode: "local_policy_simulation_only"`, `x402Compliant: false`) — zero real USDC transfers occur, restarting the server resets balances, and local checkout receipts are strictly excluded from `/panel` Testnet CFO Receipts (`localCheckoutExcluded: true`). When opened on public Vercel, `/checkout` intentionally remains in non-interactive hosted preview mode and directs you to run these two commands locally (`http://localhost:3000/checkout`).
- **CFO Mission Receipt (`/panel#cfo-receipt`):**
  Executive reconciliation of the verified Testnet mission (`1.00 USDC` funded, `0.30 USDC` realized operating spend across Research/Vision workers, `0.70 USDC` returned to treasury), keeping `2.00 USDC` gross SAC transfer volume isolated as non-expense informational movement and `5` blocked probes excluded from spend and proven savings, with receipt-only print (`Print CFO Receipt`) and secret-guarded JSON copy/download.
- **Policy Compare (`/sandbox#policy-compare`):**
  Independent side-by-side policy simulation (`MODEL / SIMULATION ONLY`) evaluating Policy A vs Policy B on fresh immutable states without mutating the active `/sandbox` session or Testnet.
- **Mission Rescue & Risk Radar (`/rescue` — Local Model Only, `0.32 / 0.68`):**
  Deterministic `9`-stage `local_missionvault_v2_simulation` showing **vendor / delivery-path failover** (re-routing the same `f402-research` worker signer to Owner-approved `f402-vendor-vision` — does **not** recover if the worker key itself goes offline). Separate from the live historical **`1.00 / 0.30 / 0.70` Testnet CFO receipt**: `1.00 USDC` funded -> `0.70` Primary / `0.30` Secondary -> `3` settled / `4` attempted payments (`0.12` Payment A `Paid · Delivery Unknown`; `0.10` Secondary local template SVG #1; same-invoice `#16` zero-debit check) -> Owner `revoke_pair()` pause (`0.58` blocked-not-refunded) -> Owner `revoke()` unlocking `0.58` -> Stage 7 `#21 PairNotApproved` gate + Owner `approve_pair()` (authorizes pair relationship only; Manager `grant()` sets `0.10 USDC` cap) -> Stage 8 `0.10` Backup local template SVG #2 showing `Actual Refund at Stage 8: 0.00 USDC` and `0.68 USDC` **projected reclaimable** -> Stage 9 Owner `close()` **realized simulation refund** **`0.68 USDC`** (**`1.00 = 0.32 + 0.68`**, while Stage 8 Artifact #2 bytes/SHA-256 stay immutable). Local generated SVG template verification is explicitly separated from browser preview decode, external vendor delivery, and on-chain receipts. Phase 1 / Phase 2 JSON manifests are **offline templates only** (the example contract ID is not deployed; standalone Phase 2 CLI against an empty vault returns `ok: false`; Phase 2 requires exact Stage 6 keystone state — see [`docs/R9-TESTNET-CHECKLIST.md`](docs/R9-TESTNET-CHECKLIST.md)). Compare table separates `0.00` spend delta vs a strong idempotent baseline from `HYPOTHETICAL COUNTERFACTUAL ONLY` (`0.44 / 0.56`).
- **Live Read-Only On-Chain Inspect + Unsigned Probe Simulation (`mission-v2-inspect.json`):**
  ```bash
  node sdk/cli.mjs --manifest sdk/examples/mission-v2-inspect.json --json
  ```
- **Offline Next-Mission Preflight Plan (`npm run --silent` for clean JSON piping):**
  ```bash
  npm run --silent sdk:plan -- --manifest sdk/examples/mission-next-plan.json --offline --json
  ```

### 2. Minimal Valid Manifest Example (`7`-Decimal Integer Stroops)

```json
{
  "schemaVersion": "1.0",
  "networkPassphrase": "Test SDF Network ; September 2015",
  "contractId": "CC6FPUHVEMPG5SF5A6WVHNW5R3GQKEOLNZHVFYJEKJWRK2DSB5KTPLKR",
  "assetContractId": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  "actors": {
    "owner": { "alias": "f402-owner", "address": "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I" },
    "manager": { "alias": "f402-manager", "address": "GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO" },
    "workers": [
      {
        "alias": "f402-research",
        "address": "GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW",
        "grantId": "research_v2",
        "vendorAlias": "f402-vendor-research",
        "vendorAddress": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
        "capStroops": "12000000",
        "maxPerPaymentStroops": "4000000",
        "expiry": "1801000000"
      }
    ]
  },
  "budgetStroops": "25000000",
  "missionExpiry": "1804000000",
  "operations": [
    {
      "opId": "op_001",
      "action": "approve_pair",
      "actorAlias": "f402-owner",
      "sourceAccount": "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I",
      "agent": "GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW",
      "vendor": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2"
    }
  ]
}
```

### 3. CLI Exit-Code Contract

| Exit Code | Meaning |
| :---: | :--- |
| **`0`** | CLI completed and inspected/planned cleanly (`--help`, valid offline preflight, non-strict `--offline` malformed JSON report, or online inspection where `onChainState.ok === true`, `timeVerified === true`, and anchor/timestamp checks pass — including closed-contract probe runs like `mission-v2-inspect.json` whose simulated operations return expected `#3`/`#4`/`#9` contract errors). Inspect `plan.ok`, `plan.onChainState.ok`, `plan.localPreflight.ok`, and `plan.rpcSimulations.summary` in JSON output. |
| **`1`** | CLI argument / file / JSON parse error; online failure (`!onChainState.ok` including `rpc_transport`, `LOCAL_WRONG_NETWORK`, or `on_chain_verification_failed`) or missing ledger `closeTime` (`timeVerified === false`); `LOCAL_STALE_STATE`, `LOCAL_INVALID_TIMESTAMP`, `LOCAL_WRONG_NETWORK`, or `LOCAL_ARITHMETIC_OVERFLOW`; or manifest validation errors with `--strict-manifest`. |

### 4. Raw vs. Prepared XDR & Independent RPC Probe Boundaries

- **`actors.workers[]` Limit Scope (`grant()` Creation Only):** Declared `capStroops`, `maxPerPaymentStroops`, and `expiry` values in `actors.workers[]` constrain **new `grant()` operations** created by the manifest; they do **not** lower or override limits already recorded on-chain for an existing grant (reducing or halting an existing on-chain grant requires an Owner `revoke(grant_id)` or `revoke_pair(agent, vendor)` transaction).
- **`rawUnsignedXdr` vs. `preparedUnsignedXdr`:** `rawUnsignedXdr` is an un-simulated envelope and never implies readiness. `preparedUnsignedXdr` is non-null (`signableReady: true`) ONLY when RPC simulation succeeds with genuine `SorobanTransactionData`, a non-empty footprint, positive `minResourceFee`, non-empty `requiredAuthAddresses`, a funded `G...` source sequence, verified `closeTime` (online), and no `restorePreamble`. Public `simulatePlannedOperation()` calls independently verify BOTH RPC network passphrase (`getNetwork()`, fail-closed if missing/mismatched/failing) and ledger `closeTime` directly via RPC, ignoring caller-asserted verification flags. A public single-probe assembled `preparedUnsignedXdr` (`readinessScope: "assembled_with_verified_ledger_time"`) is **NOT** proof of verified on-chain contract state or cryptographic authorization.
- **Simulation is Not Authorization Proof:** Unsigned Soroban RPC simulation evaluates contract logic and footprints only; cryptographic authority is enforced only when signed by real `G...` keys and settled on Stellar Testnet.
- **Independent Single-Tx Probes (`batchExecutable: false`):** Multi-operation RPC simulations in `rpcSimulations.operations` are independent single-transaction probes evaluated against one fetched chain snapshot (`executionMode: "independent_single_tx_probes"`). Operations sharing the same `sourceAccount` reuse a single account sequence (`sharesSourceAccountSequenceWith`) and **cannot** be submitted as a batch — callers must replan after each confirmed transaction (`replanRequiredAfterEachSubmission: true`).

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
3. **Local Checkout, Policy, Web Read-Only UI & Security Audits:**
   ```bash
   npm run test:checkout
   npm run test:sdk
   npm run test:verifier
   npm run security:scan
   npm audit --omit=dev && npm --prefix web audit --omit=dev
   cd web && npm ci && npm run check:no-mock && npm test && npm run lint && npx tsc --noEmit && npm run build
   ```
   `scripts/security-scan.mjs` audits `workspace` and `gitHistory` separately (`0` workspace secrets/forbidden/hygiene findings; `0` `gitHistory` secrets, while flagging dirty pre-squash refs as `publishSafeRawHistory: false`). Production dependency audits report `0` vulnerabilities (`--omit=dev`, via `axios@1.23.0` / `postcss@8.5.35` overrides). The read-only Next.js dashboard uses a per-instance serverless cache (`15s` verified / `5s` failure/fallback TTL), an `8s` SDK per-call timeout with a `12s` overall HTTP response deadline (`Promise.race`; underlying SDK requests are not aborted mid-flight via `AbortSignal`), a `12`-call budget, strict 4-state payload validation (`LIVE VERIFIED`, `CACHED VERIFIED (TTL)`, `VERIFICATION FAILED`, `CACHED SNAPSHOT`), and contains zero private keys, signers, or fund-moving endpoints.

---

## Documentation

- [`JUDGE.md`](JUDGE.md) · [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/SECURITY-MODEL.md`](docs/SECURITY-MODEL.md) · [`docs/TREASURY.md`](docs/TREASURY.md)
- [`docs/DEMO-SCENARIO.md`](docs/DEMO-SCENARIO.md) · [`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md) · [`docs/AUDIT-REPORT.md`](docs/AUDIT-REPORT.md)
- [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md) · [`docs/SUBMISSION-DRAFT.md`](docs/SUBMISSION-DRAFT.md)

## License

MIT License (`Copyright (c) 2026 Angel Dev Studio and Float402 Mission Control contributors`) — see [`LICENSE`](LICENSE). Third-party package licenses for dependencies are preserved via [`package-lock.json`](package-lock.json) and [`contracts/mission-vault/Cargo.lock`](contracts/mission-vault/Cargo.lock).

Grant timing on the dashboard uses the observation timestamp. Near expiry, the display can differ from ledger time. The contract decides spendability at execution.
