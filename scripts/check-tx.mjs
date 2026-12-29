import { rpc } from "@stellar/stellar-sdk";

const txHash = process.argv[2];
if (!txHash) {
  console.error("Usage: node scripts/check-tx.mjs <txHash>");
  process.exit(1);
}

const server = new rpc.Server("https://soroban-testnet.stellar.org");
const tx = await server.getTransaction(txHash);
console.log(
  JSON.stringify(
    {
      txHash,
      status: tx.status,
      ledger: tx.ledger,
      createdAt: tx.createdAt,
    },
    null,
    2,
  ),
);
if (tx.status !== "SUCCESS") {
  process.exit(1);
}
