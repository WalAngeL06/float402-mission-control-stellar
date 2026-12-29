# Limitations & Scope Boundaries

To keep claims strictly aligned with verified behavior, the following limitations and operational boundaries apply to **Float402 Mission Control v2**:

1. **Single Mission, Single Asset, Cumulative Grant Cap & Pair Cap:**
   - Each `MissionVault` instance manages one mission and one immutable SAC asset.
   - `MAX_GRANTS = 32` is a **mission lifetime cumulative cap** (`state.grant_count`): revoked or exhausted grant slots are **not** recycled.
   - `MAX_APPROVED_PAIRS = 64` caps the active `ApprovedPairs` whitelist (calling `revoke_pair()` removes an entry from `ApprovedPairs`).
   - Multi-mission factories and dynamic cross-grant reallocation are out of scope for v2.
2. **`revoke_pair` (Reversible Pause) vs `revoke(grant_id)` (Permanent Cancellation):**
   - `revoke_pair(agent, vendor)` is a **reversible pause** on the `(agent, vendor)` pair: it blocks new `grant()` calls and active `pay()` calls for that pair (`Error(Contract, #21) PairNotApproved`), while preserving `grant.revoked == false` and keeping unspent grant funds inside `active_allocated`. Re-calling `approve_pair(agent, vendor)` re-enables previously funded, unexpired, non-revoked grants for that pair.
   - **Permanent grant cancellation** requires calling `revoke(grant_id)`, which sets `grant.revoked = true` and immediately returns the grant's unspent remaining balance from `active_allocated` to `unlocked`.
3. **Invoice Replay Scope (`DataKey::Invoice(BytesN<32>)`):**
   - `DataKey::Invoice(BytesN<32>)` guarantees only on-chain uniqueness of the exact 32-byte `invoice_id` within a single `MissionVault` instance (preventing duplicate `pay()` execution for the same ID across all grants in that mission).
   - It does **not** validate commercial invoices, verify off-chain API/payment delivery, prove vendor honesty, or enforce uniqueness across separate `MissionVault` deployments.
4. **Exclusive Target Asset, Issuer Controls & No Generic Arbitrary-Token Guarantee:**
   - Built and verified exclusively for **Official Testnet USDC SAC** (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, 7 decimals `i128` stroops).
   - Subject to Stellar asset issuer / trustline authorization, freeze (`AUTH_REVOCABLE_FLAG`), and clawback (`AUTH_CLAWBACK_ENABLED_FLAG`) controls at the Stellar asset/SAC layer.
   - **No generic arbitrary-token security guarantee:** While `fund()`, `pay()`, and `close()` verify vault pre/post SAC balance deltas (`TokenTransferMismatch`), `MissionVault` provides no security guarantee for arbitrary third-party tokens, fee-on-transfer tokens, rebasing assets, malicious custom Soroban token contracts, or non-7-decimal assets.
5. **`518_400`-Ledger Target Soroban TTL & Archival Boundary:**
   - Contract instance storage and persistent entries (`ApprovedPair`, `Grant`, `Invoice`) extend TTL up to `518_400` ledgers clamped to Soroban network `max_ttl()` (renewal threshold `120_960` ledgers). Actual calendar duration depends on network TTL settings, ledger close cadence, and the most recent `extend_ttl` call (`~30` days at ~5s/ledger is an illustrative estimate, not a fixed guarantee). In unit tests, entries remain live through `seq0 + 518_400` and enter archival at `seq0 + 518_401`.
   - `close()` extends instance storage TTL to `518_400` ledgers but does **not** re-extend historical persistent `ApprovedPair`, `Grant`, or `Invoice` keys; external SAC token entries also maintain their own independent Soroban TTLs.
   - Any mission or persistent entry left idle beyond its effective TTL enters Soroban state archival and requires a permissionless `RestoreFootprintOp` (or Protocol 23+ auto-restore fee/rent bump when accessed) before reading, paying, or interacting with archived entries.
6. **Testnet-Only Deployment & Per-Instance Read-Only Web Cache — Explicit Mainnet NO-GO:**
   - All deployments, keys, and USDC SAC transfers run strictly on **Stellar Testnet**. This codebase is an **explicit Mainnet NO-GO** and must not be deployed to Stellar Mainnet or handle real funds without a dedicated production audit, key-management/multisig hardening, and issuer-freeze recovery design.
   - The web dashboard is strictly read-only (`GET /api/mission/live`) with zero private keys, zero signers, and zero fund-moving endpoints. Its in-memory cache (`15s` verified / `5s` failure/fallback TTL), single-flight coalescing, `8s` SDK per-call timeout + `12s` overall HTTP response deadline (`Promise.race`; underlying `@stellar/stellar-sdk` requests are not cancelled mid-flight via `AbortSignal`), and `12`-call budget operate **per serverless/Node instance** (different serverless workers do not share in-memory cache state).
7. **Custom Soroban Auth Flow (Not Standard x402 or OpenZeppelin Smart Accounts):**
   - Enforcement relies directly on Soroban `require_auth()`, Owner pair-whitelist checks, persistent storage invariants, and SAC `transfer()` calls. We do **not** claim x402 v2 HTTP facilitator compliance or OpenZeppelin Stellar Smart Account Kit delegation in v2.
8. **Manager Role Within Approved Pairs:**
   - In v2, the Manager can only allocate grants to Owner-approved `(agent, vendor)` pairs and cannot invent Sybil pairs (`Error(Contract, #21)`). Within approved pairs and the `unlocked` reserve, the Manager sets cap sizes and expiries; the Owner retains `revoke()`, `revoke_pair()`, and `close()` override controls. *(The preserved v1 `v1-trusted-manager` contract at `dcca4f7` did not include `approve_pair()` and relied on a trusted Manager assumption.)*
9. **Vault Custody & Untracked Direct Transfers:**
   - `MissionVault` secures only company funds deposited into the contract via `fund()`; it does not control tokens held in a worker agent's personal account.
   - Tokens sent directly to the contract address outside `fund()` appear separately under `untracked_surplus` and are intentionally excluded from `funded` and `close()` refunds so accounting invariants remain exact.
