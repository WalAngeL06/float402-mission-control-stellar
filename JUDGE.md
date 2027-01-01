# Float402 Mission Control — 90-Second Judge Walkthrough

**Live Read-Only Dashboard:** [`https://float402-mission-control-stellar.vercel.app`](https://float402-mission-control-stellar.vercel.app)  
**Testnet Contract (`MissionVault` v2):** [`CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ`](https://stellar.expert/explorer/testnet/contract/CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ)  
**Verified On-Chain WASM SHA-256:** `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` (`19,235` bytes)  
**Network Scope:** Stellar Testnet only (Official Testnet USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, 7 decimals) — explicit **Mainnet NO-GO**, zero server private keys, zero browser signing.

---

## 0:00–0:25 — Live On-Chain Proof & CFO Receipt (`/panel`)

1. Open [`/panel`](https://float402-mission-control-stellar.vercel.app/panel) (or click **Inspect Live On-Chain Proof →** on the home hero).
2. Confirm live Soroban RPC verification against `MissionVault v2` (`CCDEJY...TOBQ`) and WASM SHA-256 `d4470ebb...`:
   - **`1.00 USDC`** funded by Owner (`10,000,000` stroops)
   - **`0.30 USDC`** paid to Owner-approved `(worker, vendor)` pairs (`Research: 0.12 + 0.08`, `Vision: 0.10`)
   - **`0.70 USDC`** reclaimed atomically by Owner on `close()` (`0.30` unallocated reserve + `0.40` unused worker caps)
   - **`0.00 USDC`** unaccounted gap (`actual_token_balance == 0`, `untracked_surplus == 0`)
3. Scroll to [`#cfo-receipt`](https://float402-mission-control-stellar.vercel.app/panel#cfo-receipt) for the printable executive receipt and secret-guarded JSON export.
4. **Honest Rejection Accounting:** The 5 recorded Stage-3 rejections are **NOT** broadcast failed transactions and carry **no tx hashes** — they consist of **3 Soroban contract simulation rejections** (`#15` over-cap, `#13` wrong vendor, `#21` unapproved cross-pair) plus **2 dated local CLI signer failures** (`close()` and `approve_pair()` invoked by `f402-manager` without the Owner key locally; contract-level auth enforcement is proven in Rust non-`mock_all_auths` unit tests).

## 0:25–0:50 — Live Invoice & Payment Review (`/reconcile`)

1. Open [`/reconcile`](https://float402-mission-control-stellar.vercel.app/reconcile).
2. Toggle **Live Testnet verification** to query Soroban RPC live and confirm **3/3 confirmed worker payments** (`inv1`, `inv2`, `inv5`) directly against on-chain transaction hashes.
3. Test browser-local PDF/image/CSV upload to see automatic mismatch and duplicate-invoice flagging with zero server upload of corporate documents.

## 0:50–1:15 — 30-Day Liquidity Guard, Zero-Setup AI & Live Testnet DeFi Guardrails (`/treasury`)

1. Open [`/treasury`](https://float402-mission-control-stellar.vercel.app/treasury).
2. Inspect the 7-decimal integer (`bigint`) 30-day runway comparing zero-inflow stress vs. expected receivables (default **`1,995.00 USDC`** safe cap).
3. Click **Get Answer** in the Treasury AI assistant: works immediately via the zero-setup **Instant Engine**, with optional server-side `GEMINI_API_KEY` (`/api/treasury/ai-brief`) or optional loopback local LLMs (`Ollama`, `LM Studio`, `Jan`, `llama.cpp`) with a live connection test and setup guide.
4. Switch to the **DeFi Pool Guardrails** tab and click **Inspect Live Pool** to verify live read-only Testnet pools failing closed before any funds move:
   - **Blend v2:** live utilization (`~94%+`) + mock USDC `ASSET_MISMATCH` guard.
   - **DeFindex:** `6/6` sampled archived vaults rejected during Soroban simulation (`Rejected during simulation`, `txHash: null`).

## 1:15–1:30 — Isolated Local Simulators & Honest Scope (`/sandbox`, `/rescue`, `/checkout`, `/learn`)

- [`/sandbox`](https://float402-mission-control-stellar.vercel.app/sandbox): Browser-local policy engine (`policy-engine.mjs`), side-by-side `#policy-compare`, and unsigned Testnet manifest export.
- [`/rescue`](https://float402-mission-control-stellar.vercel.app/rescue): Deterministic 9-stage (`0.32 / 0.68`) vendor/delivery-path failover model, strictly isolated from the `1.00 / 0.30 / 0.70` Testnet proof.
- [`/checkout`](https://float402-mission-control-stellar.vercel.app/checkout): Simulated HTTP 402 → SVG demo (`x402Compliant: false`). It runs inside the browser on hosted Vercel (no server, no real funds) or against a local server (`127.0.0.1:4021`), and is excluded from `/panel` CFO Receipts.
- [`/learn`](https://float402-mission-control-stellar.vercel.app/learn): Plain-language EN/TR beginner guide clarifying corporate treasury & AI payment safety.
- **Security Posture:** Zero server private keys, zero client signing, explicit **Mainnet NO-GO**.

---

## Honest Differentiation (No Overclaims)

Float402 does **not** claim to be the "first x402 spend limit" or "first invoice matching tool." Its specific engineering contribution is unifying a **3-role shared corporate Soroban vault** — Owner `(worker, vendor)` allowlist + zero-withdraw Manager delegation + isolated Worker `BytesN<32>` invoice-replay lock + atomic `close()` reclaim — with **CFO receipt audit, live Soroban RPC invoice reconciliation, and fail-closed Testnet DeFi guardrails** in one verifiable end-to-end corporate treasury console (with Basic/Advanced modes and EN/TR bilingual support).

---

## 1-Command Independent Verification (CLI)

```bash
# 1. Verify all 11 Testnet txs, 5 USDC SAC transfer events, live WASM SHA-256 & fail-closed verifier mutation tests
npm ci && npm run verify:testnet && npm run test:verifier

# 2. Run the full web unit test suite (170+ tests across 16 suites)
npm --prefix web test
```
