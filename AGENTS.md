# AGENTS.md — Float402 Mission Control (Stellar Hacks: Full Orbit 2026)

Instructions for coding and security agents working in this repository.

## Core Principles

1. **Zero Secrets in Repo or Client Bundle:** Never commit Stellar secret keys (`S...`), seed phrases, `.env` files, or `.stellar-keys/`. Never embed Owner, Manager, or Worker secret keys in `web/` browser code.
2. **Integer Base Units Only (7 Decimals):** Stellar assets (USDC SAC and native XLM SAC) use 7 decimal places (`1 unit = 10_000_000 stroops`). Never use floating-point math for token balances, caps, payments, or invariants.
3. **Real On-Chain Evidence Only:** Never fabricate transaction hashes, contract IDs, ledger numbers, or test outputs. Calls rejected during Soroban simulation have NO transaction hash and MUST be explicitly labeled `"Rejected during simulation"`.
4. **Pure Stellar/Soroban Codebase:** Keep the repository strictly Stellar/Soroban-native. Do not introduce `viem`, EVM addresses, Solidity contracts, EIP-712, or 6-decimal assumptions.
5. **Honest Claims:** Only claim standard x402 or OpenZeppelin Stellar Smart Account integration if genuinely implemented and verified. Otherwise describe the exact mechanism used (`require_auth` + Soroban state checks + Stellar Asset Contract transfers).
6. **Windows Tooling Constraint:** Do not use shell heredocs (`<<`), `python -c`, or `python -`. Write scripts to files first and run them cleanly. Keep Rust/Soroban builds on a dedicated build host or external disk to preserve Windows `C:` disk space.
7. **Human Owner Approval Required For:** Pushing to GitHub, changing repo visibility, deploying publicly (e.g. Vercel), submitting DoraHacks BUIDL forms, or touching mainnet.
