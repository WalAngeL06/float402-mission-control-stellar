import assert from "node:assert/strict";
import { test } from "node:test";
import { xdr } from "@stellar/stellar-sdk";
import rpc from "./payment-rpc.json" with { type: "json" };
import { decodePayment } from "./decode.ts";
import { getStaticEvidence } from "./evidence.ts";
import { snapshotPayments } from "./reconcile.ts";

const payments = snapshotPayments(getStaticEvidence());
const hash = rpc.txHash;
const expected = payments.find(payment => payment.hash === hash);
const other = payments.find(payment => payment.hash !== hash);
assert.ok(expected && other);

test("raw Testnet payment agrees with the verified snapshot", () => {
  assert.deepEqual(decodePayment(hash, rpc), expected);
  const { txHash, ...record } = rpc;
  assert.deepEqual(decodePayment(txHash.toUpperCase(), record), expected);
});

test("reject a different transaction, unsuccessful status or invalid ledger", () => {
  assert.throws(() => decodePayment(hash, { ...rpc, txHash: other.hash }));
  assert.throws(() => decodePayment(other.hash, { ...rpc, txHash: other.hash }));
  for (const status of ["FAILED", "NOT_FOUND"]) {
    assert.throws(() => decodePayment(hash, { ...rpc, status }));
  }
  for (const ledger of [0, -1, 1.5, String(rpc.ledger), undefined]) {
    assert.throws(() => decodePayment(hash, { ...rpc, ledger }));
  }
});

test("reject missing XDR, wrong XDR type and failed transaction results", () => {
  for (const field of ["envelopeXdr", "resultXdr", "resultMetaXdr"]) {
    assert.throws(() => decodePayment(hash, { ...rpc, [field]: undefined }));
    assert.throws(() => decodePayment(hash, { ...rpc, [field]: "invalid" }));
  }
  const result = xdr.TransactionResult.fromXdr(rpc.resultXdr, "base64");
  const failed = new xdr.TransactionResult({
    feeCharged: result.feeCharged,
    ext: result.ext,
    result: xdr.TransactionResultResult.txFailed([]),
  });
  assert.throws(() => decodePayment(hash, { ...rpc, resultXdr: failed.toXdr("base64") }));
});

test("reject missing, duplicate or altered transfer evidence", () => {
  const meta = xdr.TransactionMeta.fromXdr(rpc.resultMetaXdr, "base64");
  assert.equal(meta.type, "v4");
  const events = meta.v4.operations[0].events;
  const transfer = events.find(event => event.body.v0.topics[0]?.equals(xdr.ScVal.scvSymbol("transfer")));
  assert.ok(transfer);
  const remaining = events.filter(event => event !== transfer);
  const { topics, data } = transfer.body.v0;
  const reversed = new xdr.ContractEvent({
    ext: transfer.ext,
    contractId: transfer.contractId,
    type: transfer.type,
    body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({
      topics: [topics[0], topics[2], topics[1], topics[3]],
      data,
    })),
  });
  for (const changed of [remaining, [...events, transfer], [...remaining, reversed]]) {
    events.splice(0, events.length, ...changed);
    assert.throws(() => decodePayment(hash, { ...rpc, resultMetaXdr: meta.toXdr("base64") }));
  }
});
