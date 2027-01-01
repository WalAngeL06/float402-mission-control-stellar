import { decodePayment } from "./decode.ts";
import type { Payment } from "./reconcile.ts";

type LookupResult = {
  hash: string;
  status: "verified" | "not_found" | "failed" | "unavailable" | "invalid";
  payment?: Payment;
  latestLedger?: number;
};

function isLedger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 0xffffffff;
}

async function readRpc(response: Response) {
  if (!response.ok || !response.body) throw Error("RPC unavailable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 1024 * 1024) {
      await reader.cancel();
      throw Error("RPC response too large");
    }
    body += decoder.decode(value, { stream: true });
  }
  return JSON.parse(body + decoder.decode());
}

async function lookupOne(hash: string, request: typeof fetch, signal: AbortSignal): Promise<LookupResult> {
  const unavailable: LookupResult = { hash, status: "unavailable" };
  try {
    const response = await request("https://soroban-testnet.stellar.org", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: hash, method: "getTransaction", params: { hash } }),
      redirect: "error",
      cache: "no-store",
      credentials: "omit",
      signal,
    });
    const rpc = await readRpc(response);
    if (rpc?.jsonrpc !== "2.0" || rpc.id !== hash || "error" in rpc) return unavailable;
    const record = rpc.result;
    const latestLedger = record?.latestLedger;
    if (!isLedger(latestLedger) || record.txHash !== hash) return unavailable;
    if (record.oldestLedger !== undefined &&
        (!isLedger(record.oldestLedger) || record.oldestLedger > latestLedger)) return unavailable;

    if (record.status === "NOT_FOUND") {
      if (record.ledger !== undefined && record.ledger !== 0) return unavailable;
      return { hash, status: "not_found", latestLedger };
    }
    if (record.status !== "SUCCESS" && record.status !== "FAILED") return unavailable;
    if (!isLedger(record.ledger) || record.ledger > latestLedger ||
        record.ledger < record.oldestLedger) return unavailable;
    if (record.status === "FAILED") return { hash, status: "failed", latestLedger };
    try {
      const payment = decodePayment(hash, record);
      return { hash, status: "verified", payment, latestLedger };
    } catch {
      return { hash, status: "invalid", latestLedger };
    }
  } catch {
    return unavailable;
  }
}

export async function lookup(hashes: unknown, request: typeof fetch = fetch) {
  if (!Array.isArray(hashes) || hashes.length < 1 || hashes.length > 12) {
    throw Error("Expected 1–12 transaction hashes.");
  }
  const unique = new Set<string>();
  for (const hash of hashes) {
    if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash) || unique.has(hash)) {
      throw Error("Expected unique lowercase transaction hashes.");
    }
    unique.add(hash);
  }
  const signal = AbortSignal.timeout(5000);
  const results = await Promise.all(Array.from(unique, hash => lookupOne(hash, request, signal)));
  return { checkedAt: new Date().toISOString(), results };
}
