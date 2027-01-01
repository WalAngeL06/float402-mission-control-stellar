# R15 · Verify MissionVault payments

Open /reconcile, load an invoice batch or the example and select Live Testnet verification. After a check, the review queue is recomputed automatically. Refresh manually or enable the 30 second timer while the page is visible. A live result expires after 60 seconds. Switching tabs pauses the check. Editing or replacing rows returns the desk to historical mode. Export includes the last check and a partial result flag.

## Scope

The server reads transactions by hash from the public Stellar Testnet RPC. It does not scan all accounts, discover arbitrary transfers, sign payments, change the vault or post accounting entries. This deployment uses a closed test mission. Its three historical payments may eventually fall outside the RPC retention window. An unknown result is not evidence of nonpayment. The system does not substitute stored evidence when live mode is active.

Only transaction hashes are sent to the payment endpoint. No invoice content, references, amounts or addresses from the uploaded documents are required. Supplied hashes and mission IDs linked to known hashes are prioritized. All three known payment hashes are included when the batch fits the 12-hash ceiling. Incomplete batches are flagged. Sending the entire file to a network service is unnecessary.

## Checks

A successful transaction alone cannot establish payment. The decoder checks the Testnet envelope hash, successful transaction and operation results, a single pay invocation on the configured contract, configured worker and recipient, a 32-byte mission invoice ID, positive amount and a matching USDC transfer event. The host result must agree with the recorded return value and events. The public RPC remains the source of ledger data. A review match requires the two identifiers, recipient and exact amount. Repeated claims require review. A human confirms the external invoice.

## Reproduction

From web, run npm test, npm run lint, npm run check:no-mock and npm run build. Run npm run start -- -H 127.0.0.1 -p 3285 and then python scripts/qa-payments.py with Playwright and Edge. This live test needs the original payments to still be visible to Testnet RPC. The offline test fixture src/lib/stellar/payment-rpc.json is a captured public getTransaction result for ledger 6494331, used only by tests. The browser test checks the three known transactions, JSON export, timer, mobile width, a non-payment transaction, offline handling and stale timestamps.
