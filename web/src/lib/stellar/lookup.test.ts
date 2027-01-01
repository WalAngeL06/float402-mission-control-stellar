import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getStaticEvidence } from "./evidence.ts";
import { lookup } from "./lookup.ts";
import { snapshotPayments } from "./reconcile.ts";

const payments = snapshotPayments(getStaticEvidence());
const record = JSON.parse(readFileSync(new URL("./payment-rpc.json", import.meta.url), "utf8"));
const payment = payments.find(item => item.hash === record.txHash);
assert.ok(payment);
const { hash } = payment;
const { latestLedger, oldestLedger, ledger } = record;
const missing = { status: "NOT_FOUND", txHash: hash, latestLedger, oldestLedger };

function reply(result: unknown, id = hash) {
  return Response.json({ jsonrpc: "2.0", id, result });
}

test("rejects the entire invalid list before contacting Testnet", async () => {
  let calls = 0;
  const request = async () => {
    calls++;
    return reply(missing);
  };
  for (const input of [null, hash, [], [hash, hash], [hash, hash.toUpperCase()], [hash, null],
    [hash + "\n"], [hash.slice(1)], Array(1), Array(13).fill(hash)]) {
    await assert.rejects(lookup(input, request));
  }
  assert.equal(calls, 0);
});

test("only the requested Testnet payment and its ledger are returned", async () => {
  const result = await lookup([hash], async (url, options) => {
    assert.equal(url, "https://soroban-testnet.stellar.org");
    assert.equal(options?.method, "POST");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.credentials, "omit");
    assert.equal(options?.cache, "no-store");
    assert.ok(options?.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(String(options.body)), {
      jsonrpc: "2.0", id: hash, method: "getTransaction", params: { hash },
    });
    return reply(record);
  });
  assert.equal(new Date(result.checkedAt).toISOString(), result.checkedAt);
  assert.deepEqual(result.results, [{ hash, status: "verified", payment, latestLedger }]);
});

test("one unreachable request leaves the other results in input order", async () => {
  const [first, second, third] = payments.map(item => item.hash);
  const { results } = await lookup([first, second, third], async (_, options) => {
    const { id } = JSON.parse(String(options?.body));
    if (id === second) throw Error("Internal transport detail");
    const result = id === first
      ? { ...missing, txHash: id }
      : { ...missing, txHash: id, status: "FAILED", ledger };
    return reply(result, id);
  });
  assert.deepEqual(results, [
    { hash: first, status: "not_found", latestLedger },
    { hash: second, status: "unavailable" },
    { hash: third, status: "failed", latestLedger },
  ]);
});

test("a successful transaction with incomplete payment evidence is invalid", async () => {
  const { results } = await lookup([hash], async () => reply({ ...record, resultMetaXdr: "" }));
  assert.deepEqual(results, [{ hash, status: "invalid", latestLedger }]);
});

test("malformed or mismatched responses never establish a transaction status", async () => {
  const other = payments.find(item => item.hash !== hash)!.hash;
  for (const response of [
    new Response("bad JSON"),
    new Response("RPC error", { status: 503 }),
    new Response(" ".repeat(1024 * 1024) + "{}"),
    Response.json({ jsonrpc: "2.0", id: hash, error: {}, result: missing }),
    reply(missing, other),
    reply({ ...missing, txHash: other }),
    reply({ ...missing, latestLedger: 0 }),
    reply({ ...missing, ledger }),
    reply({ ...missing, status: "FAILED" }),
    reply({ ...missing, status: "UNKNOWN" }),
    reply({ ...record, latestLedger: oldestLedger }),
  ]) {
    const { results } = await lookup([hash], async () => response);
    assert.deepEqual(results, [{ hash, status: "unavailable" }]);
  }
});
