import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
  canRunIdempotentRetry,
  canRunTamperedConflict,
  doesQuoteMatchForm,
  isLoopbackBrowserHostname,
  markRecordSettled,
  parseStoredRecoveryRecord,
  prepareAmbiguousAuthorizeRecord,
  reconcileRecoveryWithServerState,
  resolveLocalCheckoutOrigin,
  type QuoteLike,
  type ReceiptLike,
} from "./checkout-state.ts";
import { createBrowserCheckout, selectCheckoutFetch } from "./browser-checkout.ts";
import { sha256Hex } from "./sha256.ts";

const SAMPLE_QUOTE: QuoteLike = {
  jobId: "job_0001_ab12cd34",
  invoiceId: "a".repeat(64),
  vendorAddress: "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
  vendorAlias: "f402-vendor-research",
  currency: "USDC",
  decimals: 7,
  amountStroops: "1200000",
  requestFingerprint: "f".repeat(64),
  datasetId: "q4-agent-spend",
};

const SAMPLE_RECEIPT: ReceiptLike = {
  receiptId: "rcpt_job_0001_ab12cd34",
  jobId: SAMPLE_QUOTE.jobId,
  invoiceId: SAMPLE_QUOTE.invoiceId,
  grantId: "research",
  agentAlias: "f402-research",
  vendorAlias: SAMPLE_QUOTE.vendorAlias,
  vendorAddress: SAMPLE_QUOTE.vendorAddress,
  datasetId: SAMPLE_QUOTE.datasetId,
  currency: "USDC",
  amountStroops: SAMPLE_QUOTE.amountStroops,
  amountFormatted: "0.12",
  requestFingerprint: SAMPLE_QUOTE.requestFingerprint,
  settledAtUtc: "2026-12-30T00:00:00.000Z",
  verificationLayer: "local_preflight",
  settlementMode: "local_policy_simulation_only",
  x402Compliant: false,
  sessionPersistence: "in_memory_ephemeral_session",
};

describe("A1/A2/A3 Checkout Recovery, Stale Quote Guard & Loopback Origin Helpers", () => {
  it("A1: reconciles ambiguous authorize after dropped response using exact same job/invoice", () => {
    const ambiguous = prepareAmbiguousAuthorizeRecord("sess_aaa", SAMPLE_QUOTE);
    assert.equal(ambiguous.phase, "ambiguous");

    // Round-trip through JSON sessionStorage serializer
    const parsed = parseStoredRecoveryRecord(JSON.stringify(ambiguous));
    assert.deepEqual(parsed?.job, SAMPLE_QUOTE);

    const wrongInvoice = reconcileRecoveryWithServerState({
      saved: parsed,
      serverSessionId: "sess_aaa",
      serverJobs: [
        {
          jobId: SAMPLE_QUOTE.jobId,
          invoiceId: SAMPLE_QUOTE.invoiceId,
          datasetId: SAMPLE_QUOTE.datasetId,
          amountStroops: SAMPLE_QUOTE.amountStroops,
          vendorAddress: SAMPLE_QUOTE.vendorAddress,
          vendorAlias: SAMPLE_QUOTE.vendorAlias,
          status: "settled",
          createdAtUtc: "2026-12-30T00:00:00.000Z",
          settledAtUtc: "2026-12-30T00:00:01.000Z",
          artifactUrl: `/api/jobs/${SAMPLE_QUOTE.jobId}/artifact.svg`,
          receipt: { ...SAMPLE_RECEIPT, invoiceId: "b".repeat(64) },
        },
      ],
    });
    assert.equal(wrongInvoice.activeReceipt, null);
    assert.equal(wrongInvoice.activeQuote, null);

    // Case 1: server actually settled the dropped authorize -> reconcile without minting/re-paying
    const settledReconcile = reconcileRecoveryWithServerState({
      saved: parsed,
      serverSessionId: "sess_aaa",
      serverJobs: [
        {
          jobId: SAMPLE_QUOTE.jobId,
          invoiceId: SAMPLE_QUOTE.invoiceId,
          datasetId: SAMPLE_QUOTE.datasetId,
          amountStroops: SAMPLE_QUOTE.amountStroops,
          vendorAddress: SAMPLE_QUOTE.vendorAddress,
          vendorAlias: SAMPLE_QUOTE.vendorAlias,
          status: "settled",
          createdAtUtc: "2026-12-30T00:00:00.000Z",
          settledAtUtc: "2026-12-30T00:00:01.000Z",
          artifactUrl: `/api/jobs/${SAMPLE_QUOTE.jobId}/artifact.svg`,
          receipt: SAMPLE_RECEIPT,
        },
      ],
    });
    assert.equal(settledReconcile.outcome, "reconciled_settled");
    assert.equal(settledReconcile.activeQuote?.jobId, SAMPLE_QUOTE.jobId);
    assert.equal(settledReconcile.activeReceipt?.invoiceId, SAMPLE_QUOTE.invoiceId);
    assert.equal(settledReconcile.needsArtifactFetch, true);

    // Case 2: dropped before server processed -> keeps exact quote/invoice for retry
    const quotedReconcile = reconcileRecoveryWithServerState({
      saved: parsed,
      serverSessionId: "sess_aaa",
      serverJobs: [
        {
          jobId: SAMPLE_QUOTE.jobId,
          invoiceId: SAMPLE_QUOTE.invoiceId,
          datasetId: SAMPLE_QUOTE.datasetId,
          amountStroops: SAMPLE_QUOTE.amountStroops,
          vendorAddress: SAMPLE_QUOTE.vendorAddress,
          vendorAlias: SAMPLE_QUOTE.vendorAlias,
          status: "quoted",
          createdAtUtc: "2026-12-30T00:00:00.000Z",
          settledAtUtc: null,
        },
      ],
    });
    assert.equal(quotedReconcile.outcome, "ambiguous_still_unsettled");
    assert.equal(quotedReconcile.activeQuote?.invoiceId, SAMPLE_QUOTE.invoiceId);
    assert.equal(quotedReconcile.activeReceipt, null);
  });

  it("A1: distinguishes reload in same session from server restart / session reset", () => {
    const settledRec = markRecordSettled("sess_aaa", SAMPLE_QUOTE, SAMPLE_RECEIPT, true);
    const afterRestart = reconcileRecoveryWithServerState({
      saved: settledRec,
      serverSessionId: "sess_new_after_reset",
      serverJobs: [],
    });
    assert.equal(afterRestart.outcome, "session_changed");
    assert.equal(afterRestart.clearStorage, true);
    assert.equal(afterRestart.activeQuote, null);
    assert.match(afterRestart.notice ?? "", /restarted or session was reset/i);
  });

  it("A1: prevents Idempotent Retry & 409 Tamper probes from silently spending on clean session or ambiguous state", () => {
    // Clean session: neither retry nor tamper may mint/debit a fresh 0.12 job
    const cleanRetry = canRunIdempotentRetry(null, null, null);
    assert.equal(cleanRetry.allowed, false);
    const cleanTamper = canRunTamperedConflict(null, null, null);
    assert.equal(cleanTamper.allowed, false);

    // Ambiguous state: Retry uses ambiguous exact quote; Tamper refuses until resolved
    const ambiguous = prepareAmbiguousAuthorizeRecord("sess_aaa", SAMPLE_QUOTE);
    const ambigRetry = canRunIdempotentRetry(SAMPLE_QUOTE, null, ambiguous);
    assert.equal(ambigRetry.allowed, true);
    assert.equal(ambigRetry.targetQuote.jobId, SAMPLE_QUOTE.jobId);
    const ambigTamper = canRunTamperedConflict(SAMPLE_QUOTE, null, ambiguous);
    assert.equal(ambigTamper.allowed, false);

    // Settled state: both target existing settled job (0 debit)
    const settledRec = markRecordSettled("sess_aaa", SAMPLE_QUOTE, SAMPLE_RECEIPT, true);
    const settledRetry = canRunIdempotentRetry(SAMPLE_QUOTE, SAMPLE_RECEIPT, settledRec);
    assert.equal(settledRetry.allowed, true);
    const settledTamper = canRunTamperedConflict(SAMPLE_QUOTE, SAMPLE_RECEIPT, settledRec);
    assert.equal(settledTamper.allowed, true);
  });

  it("A2: detects stale quote when form edits (amount=0, dataset, vendor) diverge from activeQuote", () => {
    assert.equal(
      doesQuoteMatchForm(SAMPLE_QUOTE, {
        datasetId: "q4-agent-spend",
        amountStroops: "1200000",
        vendorAddress: SAMPLE_QUOTE.vendorAddress,
      }),
      true,
    );
    assert.equal(
      doesQuoteMatchForm(SAMPLE_QUOTE, {
        datasetId: "q4-agent-spend",
        amountStroops: "0",
        vendorAddress: SAMPLE_QUOTE.vendorAddress,
      }),
      false,
    );
    assert.equal(
      doesQuoteMatchForm(SAMPLE_QUOTE, {
        datasetId: "q4-vendor-mix",
        amountStroops: "1200000",
        vendorAddress: SAMPLE_QUOTE.vendorAddress,
      }),
      false,
    );
  });

  it("A3: detects loopback vs hosted browser hostnames strictly", () => {
    assert.equal(isLoopbackBrowserHostname("localhost"), true);
    assert.equal(isLoopbackBrowserHostname("127.0.0.1"), true);
    assert.equal(isLoopbackBrowserHostname("[::1]"), true);
    assert.equal(
      isLoopbackBrowserHostname("float402-mission-control-stellar.vercel.app"),
      false,
    );
    assert.equal(isLoopbackBrowserHostname(""), false);
  });
});

describe("local checkout origin shown on hosted previews", () => {
  it("never presents a hosted origin as the local run address", () => {
    for (const hosted of [
      "https://float402.vercel.app",
      "https://float402-mission-control-stellar.vercel.app",
      "https://localhost.example.com",
      "http://192.168.1.20:3000",
      "",
      null,
      undefined,
    ]) {
      assert.equal(resolveLocalCheckoutOrigin(hosted), "http://127.0.0.1:3000", String(hosted));
    }
  });

  it("keeps the real loopback origin, including a custom port", () => {
    for (const local of [
      "http://127.0.0.1:3000",
      "http://localhost:3000",
      "http://127.0.0.1:3107",
      "http://[::1]:3000",
    ]) {
      assert.equal(resolveLocalCheckoutOrigin(local), local);
    }
  });

  it("wires the checkout screen through the resolver", () => {
    const src = fs.readFileSync(
      new URL("../../components/agent-checkout-demo.tsx", import.meta.url),
      "utf8",
    );
    assert.match(src, /setOrigin\(resolveLocalCheckoutOrigin\(/);
    assert.doesNotMatch(src, /setOrigin\(currentOrigin\)/);
  });
});

describe("hosted checkout runs the same engine inside the browser", () => {
  const actorsConfig = JSON.parse(
    fs.readFileSync(new URL("../../../../config/testnet-actors.json", import.meta.url), "utf8"),
  );
  const run = JSON.parse(
    fs.readFileSync(new URL("../../data/testnet-run.json", import.meta.url), "utf8"),
  );
  const config = {
    contractId: run.contractId,
    assetContractId: actorsConfig.asset.contractId,
    assetSymbol: "USDC",
    actors: actorsConfig.actors,
  };
  const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
  const withoutNetwork = async (work: () => Promise<void>) => {
    const original = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = ((input: unknown) => {
      calls.push(String(input));
      return Promise.reject(new Error("network must not be used"));
    }) as typeof fetch;
    try {
      await work();
    } finally {
      globalThis.fetch = original;
    }
    assert.deepEqual(calls, []);
  };

  it("hashes exactly like the local server", () => {
    for (const text of ["", "abc", "Türkçe ₺ 🚀", "a".repeat(55), "a".repeat(56), "a".repeat(64), "b".repeat(1000)]) {
      assert.equal(sha256Hex(text), crypto.createHash("sha256").update(text).digest("hex"));
    }
  });

  it("completes quote, payment, replay, tampering and SVG delivery with zero network calls", async () => {
    await withoutNetwork(async () => {
      const call = selectCheckoutFetch("float402.vercel.app", "http://127.0.0.1:4021", config);
      const quoteRes = await call("/api/jobs/chart", post({ datasetId: "q4-agent-spend" }));
      assert.equal(quoteRes.status, 402);
      const quote = await quoteRes.json();
      assert.equal(quote.x402Compliant, false);
      const q = quote.quote ?? quote;
      const pay = post({
        invoiceId: q.invoiceId,
        datasetId: q.datasetId,
        amountStroops: q.amountStroops,
        vendorAddress: q.vendorAddress,
      });

      const paid = await call(`/api/jobs/${q.jobId}/authorize`, pay);
      assert.equal(paid.status, 200);
      const first = await (await call("/api/state")).json();
      const replay = await call(`/api/jobs/${q.jobId}/authorize`, pay);
      assert.equal(replay.status, 200);
      const second = await (await call("/api/state")).json();
      assert.equal(first.state.spentStroops, "1200000");
      assert.equal(second.state.spentStroops, "1200000"); // replay never debits twice

      const tampered = await call(
        `/api/jobs/${q.jobId}/authorize`,
        post({ ...JSON.parse(String(pay.body)), amountStroops: "1300000" }),
      );
      assert.equal(tampered.status, 409);

      const svg = await call(`/api/jobs/${q.jobId}/artifact.svg`);
      assert.match(svg.headers.get("content-type") ?? "", /^image\/svg\+xml/);
      assert.match(await svg.text(), /<svg/);
    });
  });

  it("answers malformed and unknown requests like the server does", async () => {
    const call = createBrowserCheckout(config);
    assert.equal((await call("/api/jobs/chart", { method: "POST", body: "{" })).status, 400);
    assert.equal((await call("/api/unknown")).status, 404);
  });

  it("keeps using the real local server on loopback hosts, without falling back to the simulation", async () => {
    const original = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = ((input: unknown) => {
      calls.push(String(input));
      return Promise.reject(new Error("offline"));
    }) as typeof fetch;
    try {
      const call = selectCheckoutFetch("127.0.0.1", "http://127.0.0.1:4021", config);
      await assert.rejects(call("/api/health"), /offline/);
    } finally {
      globalThis.fetch = original;
    }
    assert.deepEqual(calls, ["http://127.0.0.1:4021/api/health"]);
  });
});
