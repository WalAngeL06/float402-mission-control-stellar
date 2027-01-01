# DoraHacks BUIDL Submission Draft — Float402 Mission Control v2

## 90-Second Judge Walkthrough (Live Production Build)

See [`JUDGE.md`](../JUDGE.md) for the complete 90-second judge guide on the live R22+ production dashboard ([`https://float402-mission-control-stellar.vercel.app`](https://float402-mission-control-stellar.vercel.app) — all 8 routes verified HTTP 200, Basic/Advanced modes, EN/TR bilingual switcher):

1. **Live On-Chain Proof & CFO Receipt** ([`/panel`](https://float402-mission-control-stellar.vercel.app/panel) · [`/panel#cfo-receipt`](https://float402-mission-control-stellar.vercel.app/panel#cfo-receipt)) — verify live Soroban RPC against `MissionVault v2` (`1.00 USDC` funded = `0.30` spent + `0.70` reclaimed on `close()`, `0.00` gap, printable receipt & secret-guarded JSON export).
2. **Live Invoice & Payment Review** ([`/reconcile`](https://float402-mission-control-stellar.vercel.app/reconcile)) — toggle live Testnet RPC verification (`3/3` confirmed worker payments) and test browser-local PDF/image/CSV mismatch & duplicate flagging.
3. **30-Day Liquidity Guard, Zero-Setup AI & Live Testnet DeFi Guardrails** ([`/treasury`](https://float402-mission-control-stellar.vercel.app/treasury)) — 7-decimal `bigint` runway (`1,995.00 USDC` safe cap), 3-tier zero-setup AI (Instant Engine, optional server `GEMINI_API_KEY` `/api/treasury/ai-brief`, optional loopback Ollama/LM Studio/Jan/llama.cpp with connection test & setup guide), and live Testnet Blend v2 (`~94%+` utilization + `ASSET_MISMATCH`) + DeFindex (`6/6` sampled archived vaults rejected during simulation) failing closed.
4. **Isolated Local Simulators & Beginner Guide** ([`/sandbox`](https://float402-mission-control-stellar.vercel.app/sandbox), [`/rescue`](https://float402-mission-control-stellar.vercel.app/rescue), [`/checkout`](https://float402-mission-control-stellar.vercel.app/checkout), [`/learn`](https://float402-mission-control-stellar.vercel.app/learn)) — strictly separated from the `1.00 / 0.30 / 0.70` Testnet proof (`/checkout` is a simulation: it runs inside the browser on the hosted site and against a local server via `npm run demo:agent-checkout` on `127.0.0.1:4021`).


*(Ready for Owner review prior to submitting on DoraHacks. Do not submit without explicit repository owner approval. Testnet-only release — explicit **Mainnet NO-GO**.)*

## 1. DoraHacks Form Fields

- **Project Name:** `Float402 Mission Control`
- **Tagline (Short Pitch):** `Scoped spending authority and programmable corporate treasury for autonomous AI teams, enforced on Stellar Soroban.`
- **Track / Category:** AI Agents / Payments & Programmable Treasury (Open Track — Stellar Hacks: Full Orbit 2026)
- **Closed Historical Contract (Stellar Testnet v2):** `CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ` *(permanently `CLOSED` at Ledger `6494335`; read-only verifiable)*
- **Verified WASM SHA-256:** `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` (`19,235` bytes)
- **Token Used:** Official Testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, 7 decimals)
- **Public Source Repository:** `https://github.com/WalAngeL06/float402-mission-control-stellar`
- **Live Read-Only Dashboard:** `https://float402-mission-control-stellar.vercel.app` *(Live R22+ production build — all 8 routes verified HTTP 200)*
- **90-Second Judge Walkthrough:** [`JUDGE.md`](../JUDGE.md)

### Long Description (Paste into DoraHacks BUIDL)

**What happens when your AI team is given access to company money?**

Today, companies giving AI agents paid API access either hand over shared corporate cards/API keys or spin up fragmented standalone wallets and hope prompt instructions prevent overspending.

**Float402 Mission Control** solves this with a **3-tier programmable corporate treasury** enforced directly inside a Stellar Soroban smart contract (`MissionVault` v2):

1. **Corporate Treasury (`Owner`):** Curates an on-chain `(worker, vendor)` allowlist via `approve_pair()` / `revoke_pair()` (reversible pair pause), funds the mission (`1.00 USDC`), holds exclusive `revoke(grant_id)` (permanent cancellation returning unspent balance to `unlocked`) and `close()` rights, and reclaims all unallocated reserve plus unused agent caps.
2. **Mission Manager (`Delegator`):** Slices unlocked treasury reserve into scoped worker grants (`Research: 0.40 USDC`, `Vision: 0.30 USDC`, leaving `0.30 USDC` unallocated, up to `MAX_GRANTS = 32` cumulative lifetime slots) **strictly limited to Owner-approved pairs** (`MAX_APPROVED_PAIRS = 64`). The Manager has **zero withdrawal, whitelist, or close authority**.
3. **Worker Agents (`Research` & `Vision`):** Sign directly with their own isolated Stellar Testnet keys without ever holding corporate custody. Each worker can only pay its allowlisted vendor up to its per-transaction ceiling, cumulative cap, and expiry — with global `BytesN<32>` invoice ID uniqueness (`DataKey::Invoice`) preventing duplicate on-chain payments.

**Verified End-to-End on Stellar Testnet (`11` Confirmed Txs · `5` USDC SAC `transfer` Events · `2.00 USDC` Total Movement Volume):**
- Owner approved `(research, vendor_research)` and `(vision, vendor_vision)` and funded `1.00 USDC` (`10,000,000` stroops); Manager delegated `0.40` and `0.30 USDC` (`0.30` unallocated).
- Research paid `0.12 USDC` and Vision paid `0.10 USDC` directly from the vault to real Testnet vendor accounts.
- Five direct historical Stage-3 CLI policy-bypass probes failed prior to submission with zero funds moved and zero tx hashes: three **Contract Simulation Rejections** — Vision `0.25 USDC` over-cap (`Error(Contract, #15)`), Vision wrong-vendor (`Error(Contract, #13)`), and Manager delegating unapproved cross-pair `(research, vendor_vision)` (`Error(Contract, #21)`) — plus two **Dated Local CLI Signer Failures (Not Contract Rejections)** where `f402-manager` lacked the Owner signing key locally on `close()` and `approve_pair()`. Contract-level authorization enforcement on `close()` and `approve_pair()` is verified directly by the Rust non-`mock_all_auths` tests (`test_auth_manager_cannot_close_and_drain_owner_funds` and `test_auth_manager_cannot_approve_pair`). *(Historical active-mission logs ran without `--send=no`; separate dated unsigned `--send=no` simulation logs captured on the closed contract return `Error(Contract, #4) MissionNotActive` at Ledger `6502208` and are not independent live tx proof.)*
- Research remained isolated and completed another `0.08 USDC` payment (`0.20` total).
- Owner called `close()`, reclaiming `0.70 USDC` (`0.30` reserve + `0.40` unused grants) back to treasury (`0.00 USDC` left in vault). Across all `11` transactions and `5` actual USDC SAC `transfer` events, total transferred volume equals **`2.00 USDC` (`20,000,000` stroops)** (`1.00` funding + `0.30` payments + `0.70` refund). Because MissionVault v2 `CCDEJY...TOBQ` is permanently **`CLOSED`**, all on-chain balances and history remain immutably auditable read-only via `npm run verify:testnet` and `npm run --silent sdk:plan -- --manifest sdk/examples/mission-v2-inspect.json --json`.

**Unified 8-Route Corporate Treasury Console (Live on Vercel — Basic/Advanced + EN/TR):**
- **Operations (Live Testnet Read-Only + Local Planning):** `/panel` (live Soroban RPC proof + printable `#cfo-receipt`), `/reconcile` (opt-in live Testnet RPC check for `3/3` worker payments + browser-local PDF/image/CSV mismatch/duplicate review), and `/treasury` (7-decimal `bigint` 30-day liquidity guard, 3-tier zero-setup AI — Instant Engine, optional server `GEMINI_API_KEY` `/api/treasury/ai-brief`, optional loopback Ollama/LM Studio/Jan/llama.cpp — and live read-only Testnet Blend v2 + DeFindex guardrails failing closed).
- **Isolated Local Simulators & Beginner Onboarding:** `/` (Basic Mode with live proof CTA + 30-second cash check / Advanced Hub), `/learn` (plain-language EN/TR guide), `/sandbox` (local `policy-engine.mjs` + `#policy-compare` + unsigned Testnet manifest export), `/rescue` (deterministic 9-stage `1.00 = 0.32 + 0.68` vendor/delivery-path failover model, strictly isolated from the `1.00 / 0.30 / 0.70` Testnet proof), and `/checkout` (simulated HTTP 402 → SVG demo, in-browser on the hosted site or local server on `127.0.0.1:4021`, `x402Compliant: false`, excluded from `/panel` CFO receipts).
- **Honest Differentiation (No Overclaims):** Float402 does not claim to be the "first x402 limit" or "first invoice matching tool." Its specific contribution is unifying a 3-role shared corporate Soroban vault (Owner `(worker, vendor)` allowlist + zero-withdraw Manager + isolated Worker invoice-replay lock + atomic `close()` reclaim) with CFO receipt audit, live Soroban RPC invoice reconciliation, and fail-closed Testnet DeFi guardrails in one verifiable end-to-end console. Video walkthrough is **optional**.

*(Scope Note: Built exclusively for Official Testnet USDC SAC; subject to Stellar asset issuer freeze/clawback and `518_400`-ledger target Soroban TTL extensions clamped to network `max_ttl()` — calendar lifetime depends on network TTL settings, ledger cadence, and most recent `extend_ttl` call rather than a fixed ~30-day guarantee — plus `RestoreFootprintOp` / auto-restore on archived entries; **Mainnet NO-GO**.)*

---

## 2. 3-Minute Demo Video Script (Turkish Narration + English Subtitles)

*(Optional walkthrough script aligned with `docs/Float402-MissionControl-EN.srt` — no video recorded yet; video is optional for submission)*

- `[0:00–0:25]` **Problem:** Şirket parasına sınırsız erişen AI ajanları ve prompt tabanlı kontrollerin kırılganlığı.
- `[0:25–0:55]` **Owner Whitelist & Grant Kurulumu (Stage 1):** Owner'ın `(worker, vendor)` çiftlerini onaylaması, `1.00 USDC` fonlaması; Manager'ın yetkisiz para çekemeden `0.40` ve `0.30 USDC` bütçe ayırması (`0.30` rezerv).
- `[0:55–1:25]` **Gerçek Testnet Ödemeleri (Stage 2):** `Research` (`0.12 USDC`) ve `Vision` (`0.10 USDC`) imzalarıyla doğrudan SAC transferleri.
- `[1:25–2:05]` **Kritik An — 5 Simülasyon / Yetki Reddi (Stage 3):** Doğrudan CLI'dan `0.25` limit aşımı (`#15`), yanlış satıcı (`#13`), onaysız çapraz çift (`#21 PairNotApproved`) kontrat simülasyon retleri ve Manager `close()` / `approve_pair()` Owner imza retleri; sahte hash yok.
- `[2:05–2:30]` **İzolasyon ve İade (Stages 4–5):** `Research`'ün `0.08 USDC` ile devam etmesi; `Owner` `close()` çağrısıyla `0.70 USDC`'nin şirkete geri dönmesi.
- `[2:30–3:00]` **Canlı RPC & Denetim Özeti:** `RPC Verification` (`WASM SHA-256 Match`, `11/11` confirmed XDR txs / `5` USDC SAC transfers = `2.00 USDC` movement volume, `38` contract tests, verifier mutation suite, web tests, `0` prod dependency advisories, independent Testnet verification pass).

---

## 3. Final Submission Checklist & Owner Approval Gates

- **Deadline:** `2027-01-01 20:00 TSİ` (`17:00 UTC`) — Testnet-only release (**Explicit Mainnet NO-GO**).

| Deliverable | Status / Value | Verification & Notes |
| :--- | :--- | :--- |
| **1. 3-Minute Demo Video (Optional)** | Optional / Ready to record | Record live walkthrough following Section 2 & [`docs/DEMO-SCENARIO.md`](DEMO-SCENARIO.md) (optional for submission) |
| **2. English Subtitle File** | Ready | [`docs/Float402-MissionControl-EN.srt`](Float402-MissionControl-EN.srt) |
| **3. Public GitHub Repository** | Live / Verified | [`https://github.com/WalAngeL06/float402-mission-control-stellar`](https://github.com/WalAngeL06/float402-mission-control-stellar) (`main`, includes `JUDGE.md` and full 8-route R22+ codebase) |
| **4. Vercel Read-Only Dashboard** | Live / Verified (R22+ · 8/8 HTTP 200) | [`https://float402-mission-control-stellar.vercel.app`](https://float402-mission-control-stellar.vercel.app) (all 8 routes verified HTTP 200; zero server private keys, zero signing) |
| **5. Independent Verifier Command** | Verified (`19/19` fail-closed tests PASS) | `npm ci && npm run verify:testnet && npm run test:verifier` |
| **6. Closed Historical Testnet Contract (v2)** | Permanently `CLOSED` · Verified on live Soroban RPC | [`CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ`](https://stellar.expert/explorer/testnet/contract/CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ) *(immutable `1.00 / 0.30 / 0.70` history)* |
| **7. Compiled & Live WASM SHA-256** | Bit-identical (`19,235` bytes) | `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` |
| **8. Official Testnet USDC SAC** | Verified (`7` decimals, `Testnet-only`) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) (Issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) |
| **9. License & Third-Party Notices** | Preserved | MIT License ([`LICENSE`](../LICENSE)) · lockfile dependency notices preserved in `package-lock.json` & `Cargo.lock` |
| **10. DoraHacks BUIDL Submit** | Pending `Owner Approval Gate #3` | Final submit only after Owner approves GitHub push, Vercel URL, and (optional) video |

### Verified 11 Confirmed Testnet Transactions (`CCDEJY...TOBQ`)

| Stage | Operation | Signer | Ledger | Transaction Hash & Stellar Expert Link |
| :--- | :--- | :--- | ---: | :--- |
| **0** | Upload `mission_vault.wasm` (`19,235 B`) | `owner` | `6494323` | [`fcd47c2dbabed3c8c586413926f0b311dbad140e420eed762008574c13dffad9`](https://stellar.expert/explorer/testnet/tx/fcd47c2dbabed3c8c586413926f0b311dbad140e420eed762008574c13dffad9) |
| **0** | Deploy `MissionVault` v2 instance | `owner` | `6494325` | [`7eaf1618f2879b38f68cf46e35fb80dce268478c6b3c02533aba4705a12ebde2`](https://stellar.expert/explorer/testnet/tx/7eaf1618f2879b38f68cf46e35fb80dce268478c6b3c02533aba4705a12ebde2) |
| **1A** | `approve_pair(research, vendor_research)` | `owner` | `6494326` | [`2e71beb28581fe7722fffcee6d066497be1d8789a418b60915907251556191db`](https://stellar.expert/explorer/testnet/tx/2e71beb28581fe7722fffcee6d066497be1d8789a418b60915907251556191db) |
| **1A** | `approve_pair(vision, vendor_vision)` | `owner` | `6494327` | [`e49c770d344e860407ba4f61fe840dbdf47e4403cf9b8a47f712be5a7088d7ab`](https://stellar.expert/explorer/testnet/tx/e49c770d344e860407ba4f61fe840dbdf47e4403cf9b8a47f712be5a7088d7ab) |
| **1B** | `fund` (`1.00 USDC` / `10_000_000` stroops) | `owner` | `6494328` | [`34bbdfb3a2f99a58c959e95b44deb604bb630a51137ceaf6569bfc1fd6d24163`](https://stellar.expert/explorer/testnet/tx/34bbdfb3a2f99a58c959e95b44deb604bb630a51137ceaf6569bfc1fd6d24163) |
| **1C** | `grant("research")` (`0.40 USDC` cap, `0.20` max/tx) | `manager` | `6494329` | [`615eac486fc71d6264a4f58afa68ed8492e3b5433bed2a69e9457d008a0528f7`](https://stellar.expert/explorer/testnet/tx/615eac486fc71d6264a4f58afa68ed8492e3b5433bed2a69e9457d008a0528f7) |
| **1C** | `grant("vision")` (`0.30 USDC` cap, `0.25` max/tx) | `manager` | `6494330` | [`de20f4162cb0721523e1e6b6cf80b60b5ac03724d3596633ca160d7594a1a137`](https://stellar.expert/explorer/testnet/tx/de20f4162cb0721523e1e6b6cf80b60b5ac03724d3596633ca160d7594a1a137) |
| **2A** | `pay("research", inv1)` (`0.12 USDC`) | `research` | `6494331` | [`04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36`](https://stellar.expert/explorer/testnet/tx/04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36) |
| **2B** | `pay("vision", inv2)` (`0.10 USDC`) | `vision` | `6494332` | [`24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9`](https://stellar.expert/explorer/testnet/tx/24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9) |
| **4** | `pay("research", inv5)` (`0.08 USDC`) | `research` | `6494334` | [`31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619`](https://stellar.expert/explorer/testnet/tx/31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619) |
| **5** | `close()` -> Refund `0.70 USDC` to `owner` | `owner` | `6494335` | [`6c72d953e4abee2c4551c1c4c4b184e11f3d6529bc3339f6d7b84c1d4202e16b`](https://stellar.expert/explorer/testnet/tx/6c72d953e4abee2c4551c1c4c4b184e11f3d6529bc3339f6d7b84c1d4202e16b) |
