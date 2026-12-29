# Architecture — Float402 Mission Control v2

## 1. System Overview

```text
+-------------------------------------------------------------------------+
|                  Mission Control Web UI (Next.js 15)                    |
|  1. RPC Verification Status (Read-Only GET /api/mission/live)             |
|     - States: LIVE VERIFIED | CACHED VERIFIED (TTL) | VERIFICATION FAILED |
|       CACHED SNAPSHOT (zero "LIVE" label on cache or snapshot fallback)   |
|     - Honest Ledger / Range, WASM SHA-256 Match, Whitelist, SAC Balances|
|  2. Recorded Testnet Run (Interactive 5-Stage Authority Tree)           |
|     - 11 Confirmed Txs + 5 Historical CLI Rejections (3 Contract Sim      |
|       #15/#13/#21 + 2 Missing Owner Sig) & Post-Close --send=no (#4)    |
+------------------------------------+------------------------------------+
                                     | GET /api/mission/live (read-only)
                                     v
+-------------------------------------------------------------------------+
|            Read-Only Soroban RPC Client (@stellar/stellar-sdk)          |
|  Queries https://soroban-testnet.stellar.org                            |
|  - getContractInstance(), getContractWasmByHash(), status(),            |
|    list_grants(), list_approved_pairs(), USDC_SAC.balance()             |
|  - Per-instance cache (15s verified / 5s failure TTL), single-flight    |
|    coalescing, 8s SDK call timeout / 12s HTTP deadline, 12-call budget |
+------------------------------------+------------------------------------+
                                     ^
                                     | Isolated Keypair Signers (CLI)
+------------------------------------+------------------------------------+
|          MissionVault v2 Soroban Contract (WASM on Testnet)             |
|          CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ       |
|                                                                         |
|  Instance Storage (518_400-ledger target TTL, clamped to max_ttl()):    |
|   - DataKey::Mission       -> owner, manager, asset, expiry, status,    |
|                               funded, spent, unlocked, active_allocated,|
|                               refunded, grant_count                     |
|   - DataKey::GrantIds      -> Vec<Symbol> (MAX_GRANTS = 32 cumulative)  |
|   - DataKey::ApprovedPairs -> Vec<ApprovedPair> (MAX_APPROVED_PAIRS=64) |
|                                                                         |
|  Persistent Storage (518_400-ledger target TTL, clamped to max_ttl()):  |
|   - DataKey::ApprovedPair(Address, Address) -> bool (Owner whitelist)   |
|   - DataKey::Grant(Symbol)                  -> scoped worker budget     |
|   - DataKey::Invoice(BytesN<32>)            -> 32-byte ID uniqueness    |
+------------------------------------+------------------------------------+
                                     | Stellar Asset Contract (SAC)
                                     v
+-------------------------------------------------------------------------+
|   Official Testnet USDC SAC (Exclusive Target Asset; Mainnet NO-GO)     |
|   CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA (7 decimals) |
|   Transfers directly between Owner <-> MissionVault -> Vendors          |
+-------------------------------------------------------------------------+
```

## 2. Role Matrix & Authority Separation (v2)

| Role | Stellar Address (Testnet) | Authorized Methods | Explicitly Blocked Actions |
| :--- | :--- | :--- | :--- |
| **Owner** | `GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I` | `approve_pair()`, `revoke_pair()`, `fund()`, `revoke()`, `close()` | Cannot invoke `grant()` without Manager auth; cannot forge Worker payments |
| **Mission Manager** | `GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO` | `grant()` (up to `unlocked`, ONLY for Owner-approved pairs) | Cannot call `approve_pair()`, `revoke_pair()`, `fund()`, `revoke()`, `close()`, or `pay()`; cannot grant unapproved/Sybil pairs (`#21`) |
| **Worker: Research** | `GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW` | `pay()` on `research` grant while pair remains approved | Cannot spend `vision` grant, pay non-allowlisted vendors, exceed `max_per_payment`, or pay after pair revocation |
| **Worker: Vision** | `GCONQXSRTF2IJ5SUIKDVJQWHSKPLRX7FOXUKA25OLYCOPNKKUKGBVSXE` | `pay()` on `vision` grant while pair remains approved | Cannot exceed remaining cap (`#15`), pay `vendor_research` (`#13`), or halt `Research` |
| **Vendor: Research** | `GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2` | Receives USDC from `MissionVault` | Zero contract authority; cannot pull funds from vault |
| **Vendor: Vision** | `GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL` | Receives USDC from `MissionVault` | Zero contract authority; cannot pull funds from vault |

## 3. State Transitions, Caps & Storage Boundaries

- **`revoke_pair(agent, vendor)` vs `revoke(grant_id)`:**
  - `revoke_pair(agent, vendor)` acts as a **reversible pause** on `(agent, vendor)`: it removes `DataKey::ApprovedPair(agent, vendor)` and removes the entry from `ApprovedPairs` without setting `grant.revoked = true` or moving funds out of `active_allocated`. Re-calling `approve_pair(agent, vendor)` re-enables any previously funded, unexpired, non-revoked grants for that pair.
  - **Permanent grant cancellation** requires `revoke(grant_id)`, which sets `grant.revoked = true` and returns the grant's unspent remaining balance from `active_allocated` back to `unlocked`.
- **Cumulative Grant Cap & Pair Cap:**
  - `MAX_GRANTS = 32` is a **mission lifetime cumulative cap** tracked by `state.grant_count`; revoked or exhausted grant slots are **not** recycled.
  - `MAX_APPROVED_PAIRS = 64` caps the active `ApprovedPairs` vector (`revoke_pair` removes an entry from `ApprovedPairs`).
- **Invoice Replay Scope:**
  - `DataKey::Invoice(BytesN<32>)` enforces uniqueness of the exact 32-byte `invoice_id` within a single `MissionVault` instance; it does not validate commercial invoices, off-chain payment/API delivery, or vendor honesty.
- **Asset, Issuer & Soroban TTL Boundaries:**
  - Built exclusively for **Official Testnet USDC SAC** (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`; Testnet-only, **Mainnet NO-GO**), with no generic arbitrary-token security guarantee.
  - Subject to Stellar asset issuer / trustline authorization, freeze, and clawback controls.
  - All instance and persistent storage entries call `extend_ttl` with target `518_400` ledgers (clamped to network `max_ttl()`, threshold `120_960`). Actual calendar duration depends on network TTL settings, ledger cadence, and the most recent `extend_ttl` invocation (roughly ~30 days at ~5s/ledger is an estimate only, not a fixed guarantee). `close()` does not re-extend historical persistent keys, and external SAC entries carry independent TTLs. Archived entries require `RestoreFootprintOp` (or Protocol 23+ auto-restore rent bumps) before further reads or payments.

## 4. Accounting Invariant

At every state transition across `approve_pair`, `revoke_pair`, `fund`, `grant`, `pay`, `revoke`, and `close`:

```text
funded == spent + unlocked + active_allocated + refunded
actual_token_balance == unlocked + active_allocated + untracked_surplus
```

All values use 7-decimal signed integers (`i128` stroops, checked arithmetic, `overflow-checks = true`), with zero floating-point operations.
