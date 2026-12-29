# Security Model — Float402 Mission Control v2

## 1. Enforcement Mechanism (Honest Protocol Statement)

Float402 Mission Control enforces spending authority natively inside the `MissionVault` Soroban smart contract using:
1. **Soroban Native Authorization (`Address::require_auth()`):** Role checks on `owner`, `manager`, and `grant.agent` verify cryptographic authorization directly in the Stellar protocol host environment.
2. **Owner-Curated `(worker, vendor)` Whitelist (`approve_pair` / `revoke_pair`):** In v2, the Owner explicitly approves authorized `(agent, vendor)` pairs on-chain before the Manager can delegate any budget (`grant()`) or a Worker can execute any payment (`pay()`). This closes the v1 Manager Sybil-pair delegation vector.
3. **Contract State & Accounting Checks:** Every call verifies lifecycle status, timestamps, vendor bindings, per-payment ceilings, remaining cap balances, cumulative grant limits, and global `BytesN<32>` invoice replay protection.
4. **Stellar Asset Contract (`USDC SAC`) Transfers:** Token custody lives inside `MissionVault`'s contract address (`C...`), and transfers execute atomically via `token::Client` on Official Testnet USDC SAC.

*(Note: We do **not** claim standard x402 HTTP facilitator verification or OpenZeppelin Stellar Smart Account Kit delegation in this release.)*

## 2. Threat Matrix & Implemented Controls

| Threat | Contract Defense | Verification |
| :--- | :--- | :--- |
| **Manager delegates to colluding/Sybil pair** | `grant()` & `pay()` require `DataKey::ApprovedPair(agent, vendor)` set exclusively by `owner` (`PairNotApproved #21`) | Unit tests (`test_unauthorized_pair_grant_rejected_closing_manager_sybil_vector`) + Historical Stage 3D Testnet simulation (`Error(Contract, #21)`) |
| **Manager bypasses whitelist via `approve_pair()`** | `approve_pair()` & `revoke_pair()` enforce `state.owner.require_auth()` | Non-`mock_all_auths` test (`test_auth_manager_cannot_approve_pair`) + Historical Stage 3E Testnet authorization rejection (missing Owner sig) |
| **Mid-mission pair compromise (reversible pause) vs permanent grant cancellation** | `revoke_pair(agent, vendor)` **reversibly pauses** the pair (`pay()` & new `grant()` fail with `#21`; re-calling `approve_pair` re-enables active grants). **Permanent cancellation** uses `revoke(grant_id)`, setting `grant.revoked = true` and returning unspent allocation to `unlocked`. | Unit tests `test_owner_approve_and_revoke_pair_blocks_grant_and_active_pay` & `test_revoked_grant_blocks_payment_and_returns_remaining_to_unlocked` |
| **Worker spends past grant cap** | `amount > grant.cap - grant.spent` returns `ExceedsGrantRemaining (#15)` | Unit test `test_sequential_cap_exhaustion_prevents_overdraw` + Historical Stage 3A Testnet simulation (`Error(Contract, #15)`) |
| **Worker sends oversized single tx** | `amount > grant.max_per_payment` returns `ExceedsMaxPerPayment (#14)` | Unit test `test_exceeds_max_per_payment_is_rejected` |
| **Worker pays unapproved vendor** | `vendor != grant.vendor` returns `InvalidVendor (#13)` | Unit test `test_full_end_to_end_demo_and_invariants` + Historical Stage 3B Testnet simulation (`Error(Contract, #13)`) |
| **Worker uses another worker's grant** | `pay()` loads `Grant` first and calls `grant.agent.require_auth()` | Non-`mock_all_auths` test `test_auth_worker_cannot_pay_another_workers_grant` |
| **Manager drains treasury via `close()`** | `close()` enforces `state.owner.require_auth()` | Non-`mock_all_auths` test `test_auth_manager_cannot_close_and_drain_owner_funds` + Historical Stage 3C Testnet authorization rejection (missing Owner sig) |
| **Manager self-grants or over-allocates reserve** | Rejects `agent/vendor == manager`, `agent == owner`, and `cap > state.unlocked` (`#7`); `MAX_GRANTS = 32` cumulative lifetime cap; `MAX_APPROVED_PAIRS = 64` | Unit tests `test_grant_exceeding_unlocked_is_rejected`, `test_concurrent_grants_enforce_aggregate_cap`, `test_max_grants_limit_enforced_at_32`, `test_max_approved_pairs_limit_enforced_at_64` |
| **Invoice replay (same or cross-grant)** | Global persistent `DataKey::Invoice(BytesN<32>)` checked before debit | Unit test `test_invoice_replay_blocked_same_and_cross_grant` |
| **Zero / negative / overflow inputs** | `<= 0` rejected (`InvalidAmount (#6)`); `.checked_add/sub` + `overflow-checks = true` | Unit test `test_zero_and_negative_amounts_are_rejected` |
| **Failed / partial SAC transfer** | Vault balance delta verified before & after `transfer` (`fund`, `pay`, `close`); Soroban rolls back all writes on error/panic | `MockFlakyToken` rollback unit tests (`pay`, `fund`, `close`) |
| **External direct SAC transfer inflation** | `close()` refunds only `unlocked + active_allocated`; `status()` isolates `untracked_surplus` | Unit test `test_untracked_direct_transfer_not_treated_as_funded_or_refunded` |
| **Web / Repo / Build / Git History leaks** | Strictly read-only web app (no signers, no owner keys); `scripts/security-scan.mjs` audits `workspace` and `gitHistory` separately | `node scripts/security-scan.mjs` (0 workspace secrets/forbidden/hygiene findings; 0 gitHistory secrets) |

## 3. Semantics, Custody Scope & Environment Boundaries

1. **`revoke_pair` vs `revoke(grant_id)` Semantics:**
   - `revoke_pair(agent, vendor)` is a **reversible pause** on `(agent, vendor)`: it removes `DataKey::ApprovedPair(agent, vendor)` (and removes the pair from `ApprovedPairs`) without modifying `grant.revoked` or moving `active_allocated` back to `unlocked`. While paused, `pay()` and new `grant()` calls fail with `Error(Contract, #21)` (`PairNotApproved`), while `revoke(grant_id)` and `close()` still operate normally on the allocation. Re-calling `approve_pair(agent, vendor)` re-enables previously funded, unexpired, non-revoked grants for that pair.
   - **Permanent grant cancellation** requires `revoke(grant_id)`, which marks `grant.revoked = true`, returns `grant.cap - grant.spent` from `active_allocated` back to `unlocked`, and permanently blocks further payments on that grant ID.
2. **Cumulative Grant Cap & Pair Cap:**
   - `MAX_GRANTS = 32` is a **mission lifetime cumulative cap** (`state.grant_count` is never decremented when a grant is revoked or exhausted; slots are **not** recycled).
   - `MAX_APPROVED_PAIRS = 64` caps the active `ApprovedPairs` list (`revoke_pair` removes an entry from `ApprovedPairs`).
3. **Invoice Replay Scope:**
   - `DataKey::Invoice(BytesN<32>)` guarantees only on-chain uniqueness of the exact 32-byte `invoice_id` within a single `MissionVault` instance. It does **not** validate commercial invoices, verify off-chain payment/API delivery, prove vendor honesty, or enforce uniqueness across separate contract deployments.
4. **Asset, Freeze/Clawback & Generic-Token Boundary:**
   - Built and verified exclusively for **Official Testnet USDC SAC** (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, 7 decimals).
   - Subject to Stellar asset issuer / trustline authorization, freeze (`AUTH_REVOCABLE_FLAG`), and clawback (`AUTH_CLAWBACK_ENABLED_FLAG`) controls at the asset/SAC layer.
   - **No generic arbitrary-token security guarantee:** `TokenTransferMismatch` validates vault SAC balance delta equality, but `MissionVault` offers no safety guarantee for arbitrary third-party tokens, fee-on-transfer assets, rebasing tokens, or non-7-decimal tokens.
5. **Storage TTL Target & Archival (`518_400` Ledgers, Network-Dependent):**
   - Instance storage and persistent `ApprovedPair`, `Grant`, and `Invoice` entries call `extend_ttl` targeting `518_400` ledgers clamped to Soroban network `max_ttl()` (renewal threshold `120_960` ledgers). Actual calendar duration depends on network TTL settings, ledger cadence, and the most recent extension call (`~30` days at ~5s/ledger is an estimate only, not a fixed guarantee).
   - `close()` extends instance TTL to `518_400` ledgers but does **not** re-extend historical persistent keys (`ApprovedPair`, `Grant`, `Invoice`), and external SAC token entries carry independent Soroban TTLs.
   - Missions or individual entries left dormant beyond their effective TTL enter Soroban state archival and require a permissionless `RestoreFootprintOp` (or Protocol 23+ auto-restore rent bump on access); archived entries cannot be overwritten as missing (`InvoiceAlreadyPaid #16` remains enforced once restored).
6. **Vault Custody & Environment Boundary (Mainnet NO-GO):**
   - `MissionVault` secures only company funds deposited inside the contract (`MissionVault` SAC balance); it does not restrict tokens held in a worker agent's personal account.
   - Within Owner-approved `(worker, vendor)` pairs and the `unlocked` reserve, the Manager decides grant sizing and deadlines; Owner retains `revoke()`, `revoke_pair()`, and `close()` controls. *(Preserved v1 `v1-trusted-manager` lacked `approve_pair()` and trusted the Manager not to invent Sybil pairs.)*
   - **Explicit Mainnet NO-GO:** Deployed strictly on Stellar Testnet. Do not deploy with Mainnet funds without an external production audit, operational multisig/HSM custody, and issuer-freeze contingency planning.
