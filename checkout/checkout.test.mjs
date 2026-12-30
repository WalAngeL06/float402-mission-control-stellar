import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { renderChartSvg } from "./chart-renderer.mjs";
import { createCheckoutServer } from "./server.mjs";
import { createCheckoutService } from "./service.mjs";

const actorsConfig = JSON.parse(
  fs.readFileSync(new URL("../config/testnet-actors.json", import.meta.url), "utf8"),
);

async function startTestServer(serviceOptions = {}) {
  const service = createCheckoutService(serviceOptions);
  const srv = createCheckoutServer({ host: "127.0.0.1", port: 0, service });
  const info = await srv.start();
  return info;
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  return { res, data };
}

test("server refuses non-loopback bind hosts", () => {
  assert.throws(
    () => createCheckoutServer({ host: "0.0.0.0", port: 0 }),
    /REFUSED_NON_LOOPBACK_HOST/,
  );
  assert.throws(
    () => createCheckoutServer({ host: "192.168.1.50", port: 0 }),
    /REFUSED_NON_LOOPBACK_HOST/,
  );
});

test("chart renderer generates pure escaped SVG and rejects unknown datasetId", () => {
  const svg = renderChartSvg("q4-agent-spend", {
    jobId: 'job_<script>alert("xss")</script>',
    invoiceId: "a".repeat(64),
    amountStroops: "1200000",
    vendorAlias: "vendor&research",
  });
  assert.ok(svg.includes("<svg "));
  assert.ok(!svg.includes("<script>"));
  assert.ok(svg.includes("&lt;script&gt;"));
  assert.ok(svg.includes("vendor&amp;research"));

  assert.throws(() => renderChartSvg("unknown-dataset"), /UNKNOWN_DATASET/);
});

test("CORS allowlist, security headers, health, and initial Active Mission state", async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  const { res: healthRes, data: health } = await fetchJson(`${srv.baseUrl}/api/health`, {
    headers: { Origin: "http://localhost:3000" },
  });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get("access-control-allow-origin"), "http://localhost:3000");
  assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(healthRes.headers.get("cache-control"), "no-store");
  assert.equal(health.loopbackOnly, true);
  assert.equal(health.settlementMode, "local_policy_simulation_only");
  assert.equal(health.x402Compliant, false);
  assert.equal(health.sessionPersistence, "in_memory_ephemeral_session");
  assert.equal(health.defaultPriceStroops, "1200000");

  const { res: badOriginRes } = await fetchJson(`${srv.baseUrl}/api/health`, {
    headers: { Origin: "https://evil.example" },
  });
  assert.equal(badOriginRes.status, 403);
  assert.equal(badOriginRes.headers.get("access-control-allow-origin"), null);

  const { res: stateRes, data: statePayload } = await fetchJson(`${srv.baseUrl}/api/state`, {
    headers: { Origin: "http://127.0.0.1:3000" },
  });
  assert.equal(stateRes.status, 200);
  assert.equal(stateRes.headers.get("access-control-allow-origin"), "http://127.0.0.1:3000");
  assert.equal(statePayload.state.fundedStroops, "10000000");
  assert.equal(statePayload.state.spentStroops, "0");
  assert.equal(statePayload.state.activeAllocatedStroops, "7000000");
  assert.equal(statePayload.state.unlockedStroops, "3000000");
  assert.equal(statePayload.state.invariantOk, true);
});

test("full 402 -> authorize -> SVG -> artifact.svg -> idempotent retry -> tampered 409 flow", async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  // 1. Unknown artifact -> 404
  const unknownArt = await fetch(`${srv.baseUrl}/api/jobs/job_missing/artifact.svg`);
  assert.equal(unknownArt.status, 404);

  // 2. Quote -> real HTTP 402
  const { res: quoteRes, data: quote } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend" }),
  });
  assert.equal(quoteRes.status, 402);
  assert.equal(quote.ok, false);
  assert.equal(quote.paymentRequired, true);
  assert.match(quote.invoiceId, /^[0-9a-f]{64}$/);
  assert.equal(quote.amountStroops, "1200000");
  assert.equal(quote.currency, "USDC");
  assert.equal(quote.decimals, 7);
  assert.equal(quote.vendorAddress, actorsConfig.actors.vendor_research.address);
  assert.equal(quote.settlementMode, "local_policy_simulation_only");
  assert.equal(quote.x402Compliant, false);
  assert.equal(quote.sessionPersistence, "in_memory_ephemeral_session");

  // 3. Unpaid artifact -> 402
  const unpaidArt = await fetch(`${srv.baseUrl}/api/jobs/${quote.jobId}/artifact.svg`);
  assert.equal(unpaidArt.status, 402);

  // 4. Authorize -> 200 with 1 debit and valid <svg>
  const authBody = {
    invoiceId: quote.invoiceId,
    datasetId: quote.datasetId,
    amountStroops: quote.amountStroops,
    vendorAddress: quote.vendorAddress,
    requestFingerprint: quote.requestFingerprint,
  };
  const { res: authRes, data: auth } = await fetchJson(
    `${srv.baseUrl}/api/jobs/${quote.jobId}/authorize`,
    { method: "POST", body: JSON.stringify(authBody) },
  );
  assert.equal(authRes.status, 200);
  assert.equal(auth.ok, true);
  assert.equal(auth.debited, true);
  assert.equal(auth.idempotentReplay, false);
  assert.ok(auth.svg.includes("<svg "));
  assert.equal(auth.state.spentStroops, "1200000");
  assert.equal(auth.state.activeAllocatedStroops, "5800000");
  assert.equal(auth.state.invariantOk, true);

  // 5. Fetch artifact.svg -> 200 image/svg+xml + strict CSP (exposed via CORS)
  const artRes = await fetch(`${srv.baseUrl}/api/jobs/${quote.jobId}/artifact.svg`, {
    headers: { Origin: "http://localhost:3000" },
  });
  assert.equal(artRes.status, 200);
  assert.equal(artRes.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  assert.equal(
    artRes.headers.get("content-security-policy"),
    "default-src 'none'; style-src 'unsafe-inline'",
  );
  assert.equal(
    artRes.headers.get("access-control-expose-headers"),
    "Content-Security-Policy",
  );
  assert.equal(artRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(artRes.headers.get("cache-control"), "no-store");
  const artSvg = await artRes.text();
  assert.equal(artSvg, auth.svg);

  // 6. Identical retry -> 200 idempotent replay (1 debit total, same receipt + SVG)
  const { res: retryRes, data: retry } = await fetchJson(
    `${srv.baseUrl}/api/jobs/${quote.jobId}/authorize`,
    { method: "POST", body: JSON.stringify(authBody) },
  );
  assert.equal(retryRes.status, 200);
  assert.equal(retry.ok, true);
  assert.equal(retry.idempotentReplay, true);
  assert.equal(retry.debited, false);
  assert.deepEqual(retry.receipt, auth.receipt);
  assert.equal(retry.svg, auth.svg);
  assert.equal(retry.state.spentStroops, "1200000");

  // 7. Tampered payload on settled job/invoice -> 409 Conflict & zero debit
  const { res: conflictRes, data: conflict } = await fetchJson(
    `${srv.baseUrl}/api/jobs/${quote.jobId}/authorize`,
    {
      method: "POST",
      body: JSON.stringify({
        ...authBody,
        datasetId: "q4-vendor-mix",
      }),
    },
  );
  assert.equal(conflictRes.status, 409);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.debited, false);
  assert.equal(conflict.state.spentStroops, "1200000");

  // 8. Different job reusing settled invoiceId -> #16 InvoiceAlreadyPaid (409) & zero debit
  const { data: quote2 } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-vendor-mix", invoiceId: quote.invoiceId }),
  });
  const { res: invReplayRes, data: invReplay } = await fetchJson(
    `${srv.baseUrl}/api/jobs/${quote2.jobId}/authorize`,
    { method: "POST", body: JSON.stringify({}) },
  );
  assert.equal(invReplayRes.status, 409);
  assert.equal(invReplay.debited, false);
  assert.equal(invReplay.contractError.code, 16);
  assert.equal(invReplay.contractError.name, "InvoiceAlreadyPaid");
});

test("Promise.all parallel concurrent retries serialize via in-flight lock and debit once", async (t) => {
  let renderCalls = 0;
  const srv = await startTestServer({
    renderChart: async (datasetId, context) => {
      renderCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return renderChartSvg(datasetId, context);
    },
  });
  t.after(() => srv.close());

  const { data: quote } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-vendor-mix" }),
  });

  const payload = {
    invoiceId: quote.invoiceId,
    datasetId: quote.datasetId,
    amountStroops: quote.amountStroops,
    vendorAddress: quote.vendorAddress,
    requestFingerprint: quote.requestFingerprint,
  };

  const parallelResponses = await Promise.all(
    Array.from({ length: 6 }, () =>
      fetchJson(`${srv.baseUrl}/api/jobs/${quote.jobId}/authorize`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    ),
  );

  for (const { res, data } of parallelResponses) {
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
  }

  const debitedCount = parallelResponses.filter((r) => r.data.debited === true).length;
  const replayCount = parallelResponses.filter((r) => r.data.idempotentReplay === true).length;
  assert.equal(debitedCount, 1);
  assert.equal(replayCount, 5);
  assert.equal(renderCalls, 1);

  const { data: statePayload } = await fetchJson(`${srv.baseUrl}/api/state`);
  assert.equal(statePayload.state.spentStroops, "1200000");
  assert.equal(statePayload.state.invariantOk, true);
});

test("forged client proofs (paid:true, receipt, approvalToken, bypassPolicy) return 403 & zero debit", async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  const { data: quote } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend" }),
  });

  const forgedPayloads = [
    { datasetId: "q4-agent-spend", paid: true },
    { datasetId: "q4-agent-spend", receipt: { fake: true } },
    { datasetId: "q4-agent-spend", approvalToken: "token-123" },
    { datasetId: "q4-agent-spend", bypassPolicy: true },
  ];

  for (const payload of forgedPayloads) {
    const qRes = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    assert.equal(qRes.res.status, 403);
    assert.equal(qRes.data.debited, false);

    const aRes = await fetchJson(`${srv.baseUrl}/api/jobs/${quote.jobId}/authorize`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    assert.equal(aRes.res.status, 403);
    assert.equal(aRes.data.debited, false);
  }

  const { data: statePayload } = await fetchJson(`${srv.baseUrl}/api/state`);
  assert.equal(statePayload.state.spentStroops, "0");
});

test("malformed datasetId and invalid amounts return 400 & zero debit", async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  const badInputs = [
    { datasetId: "nonexistent-dataset" },
    { datasetId: 42 },
    { datasetId: "q4-agent-spend", amountStroops: "0" },
    { datasetId: "q4-agent-spend", amountStroops: "-1000" },
    { datasetId: "q4-agent-spend", amountStroops: 0.12 },
    { datasetId: "q4-agent-spend", amountStroops: "1.5" },
    { datasetId: "q4-agent-spend", amountStroops: "not-a-number" },
  ];

  for (const bad of badInputs) {
    const { res, data } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
      method: "POST",
      body: JSON.stringify(bad),
    });
    assert.equal(res.status, 400);
    assert.equal(data.ok, false);
    assert.equal(data.debited, false);
  }
});

test("policy enforcement: InvalidVendor, ExceedsMaxPerPayment, ExceedsGrantRemaining, WrongActor, RevokedGrant, RevokedPair", async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  // #13 InvalidVendor
  const { data: qVendor } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({
      datasetId: "q4-agent-spend",
      vendorAddress: actorsConfig.actors.vendor_vision.address,
    }),
  });
  const badVendorRes = await fetchJson(`${srv.baseUrl}/api/jobs/${qVendor.jobId}/authorize`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(badVendorRes.res.status, 403);
  assert.equal(badVendorRes.data.debited, false);
  assert.equal(badVendorRes.data.contractError.code, 13);
  assert.equal(badVendorRes.data.svg, undefined);

  // LOCAL_WRONG_ACTOR (Manager trying to pay Research grant)
  const { data: qActor } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend" }),
  });
  const wrongActorRes = await fetchJson(`${srv.baseUrl}/api/jobs/${qActor.jobId}/authorize`, {
    method: "POST",
    body: JSON.stringify({ sourceAccount: actorsConfig.actors.manager.address }),
  });
  assert.equal(wrongActorRes.res.status, 403);
  assert.equal(wrongActorRes.data.debited, false);
  assert.equal(wrongActorRes.data.localErrorCode, "LOCAL_WRONG_ACTOR");

  // #14 ExceedsMaxPerPayment (0.25 USDC > 0.20 max/tx)
  const { data: qMax } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend", amountStroops: "2500000" }),
  });
  const overMaxRes = await fetchJson(`${srv.baseUrl}/api/jobs/${qMax.jobId}/authorize`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(overMaxRes.res.status, 403);
  assert.equal(overMaxRes.data.debited, false);
  assert.equal(overMaxRes.data.contractError.code, 14);

  // #15 ExceedsGrantRemaining: 3 x 0.12 = 0.36 OK, 4th 0.12 (> 0.04 remaining) rejected
  for (let i = 0; i < 3; i += 1) {
    const { data: qOk } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
      method: "POST",
      body: JSON.stringify({ datasetId: "q4-agent-spend", amountStroops: "1200000" }),
    });
    const okRes = await fetchJson(`${srv.baseUrl}/api/jobs/${qOk.jobId}/authorize`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    assert.equal(okRes.res.status, 200);
    assert.equal(okRes.data.debited, true);
  }
  const { data: qOverCap } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend", amountStroops: "1200000" }),
  });
  const overCapRes = await fetchJson(`${srv.baseUrl}/api/jobs/${qOverCap.jobId}/authorize`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(overCapRes.res.status, 403);
  assert.equal(overCapRes.data.debited, false);
  assert.equal(overCapRes.data.contractError.code, 15);
  assert.equal(overCapRes.data.state.spentStroops, "3600000");

  // Reset and test #21 PairNotApproved
  await fetchJson(`${srv.baseUrl}/api/policy/reset`, { method: "POST", body: "{}" });
  const revokePairRes = await fetchJson(`${srv.baseUrl}/api/policy/revoke-pair`, {
    method: "POST",
    body: "{}",
  });
  assert.equal(revokePairRes.res.status, 200);

  const { data: qPaused } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend" }),
  });
  const pausedRes = await fetchJson(`${srv.baseUrl}/api/jobs/${qPaused.jobId}/authorize`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(pausedRes.res.status, 403);
  assert.equal(pausedRes.data.debited, false);
  assert.equal(pausedRes.data.contractError.code, 21);

  // Reset and test #10 GrantRevoked
  await fetchJson(`${srv.baseUrl}/api/policy/reset`, { method: "POST", body: "{}" });
  const revokeGrantRes = await fetchJson(`${srv.baseUrl}/api/policy/revoke-grant`, {
    method: "POST",
    body: "{}",
  });
  assert.equal(revokeGrantRes.res.status, 200);

  const { data: qRevoked } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend" }),
  });
  const revokedRes = await fetchJson(`${srv.baseUrl}/api/jobs/${qRevoked.jobId}/authorize`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(revokedRes.res.status, 403);
  assert.equal(revokedRes.data.debited, false);
  assert.equal(revokedRes.data.contractError.code, 10);
});

test("two-phase atomic commit: failed SVG render returns 500 and leaves debit unchanged", async (t) => {
  const srv = await startTestServer({
    renderChart: () => {
      throw new Error("SIMULATED_SVG_FAILURE");
    },
  });
  t.after(() => srv.close());

  const { data: quote } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend" }),
  });

  const { res: authRes, data: auth } = await fetchJson(
    `${srv.baseUrl}/api/jobs/${quote.jobId}/authorize`,
    { method: "POST", body: JSON.stringify({}) },
  );
  assert.equal(authRes.status, 500);
  assert.equal(auth.ok, false);
  assert.equal(auth.error, "CHART_RENDER_FAILED");
  assert.equal(auth.debited, false);
  assert.equal(auth.ledgerStateUnchanged, true);
  assert.equal(auth.state.spentStroops, "0");
  assert.equal(auth.state.activeAllocatedStroops, "7000000");
  assert.equal(auth.state.paidInvoices.length, 0);
  assert.equal(auth.state.invariantOk, true);

  // Artifact must still be 402 (not settled)
  const artRes = await fetch(`${srv.baseUrl}/api/jobs/${quote.jobId}/artifact.svg`);
  assert.equal(artRes.status, 402);
});

test("distinct concurrent jobs serialize globally so Research 0.40 cap cannot be bypassed", async (t) => {
  const srv = await startTestServer({
    renderChart: async (datasetId, context) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return renderChartSvg(datasetId, context);
    },
  });
  t.after(() => srv.close());

  const quotes = await Promise.all(
    [0, 1, 2].map(() =>
      fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
        method: "POST",
        body: JSON.stringify({ datasetId: "q4-agent-spend", amountStroops: "2000000" }),
      }),
    ),
  );
  for (const q of quotes) {
    assert.equal(q.res.status, 402);
  }

  const results = await Promise.all(
    quotes.map((q) =>
      fetchJson(`${srv.baseUrl}/api/jobs/${q.data.jobId}/authorize`, {
        method: "POST",
        body: JSON.stringify({}),
      }),
    ),
  );

  const okResults = results.filter((r) => r.res.status === 200);
  const rejectedResults = results.filter((r) => r.res.status === 403);
  assert.equal(okResults.length, 2);
  assert.equal(rejectedResults.length, 1);
  assert.equal(okResults.filter((r) => r.data.debited === true).length, 2);
  assert.equal(rejectedResults[0].data.debited, false);
  assert.equal(rejectedResults[0].data.contractError.code, 15);
  assert.equal(rejectedResults[0].data.contractError.name, "ExceedsGrantRemaining");

  const { data: statePayload } = await fetchJson(`${srv.baseUrl}/api/state`);
  assert.equal(statePayload.state.spentStroops, "4000000");
  assert.equal(statePayload.state.paidInvoices.length, 2);
  assert.equal(statePayload.state.invariantOk, true);
});

test("B1: immutable 402 quote binding rejects first authorize with modified amount, invoiceId, vendor, or grantId", async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  const { res: qRes, data: quote } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend", amountStroops: "1200000" }),
  });
  assert.equal(qRes.status, 402);

  const tamperedAttempts = [
    { name: "higher amount", patch: { amountStroops: "2000000" } },
    { name: "different invoiceId", patch: { invoiceId: "b".repeat(64) } },
    { name: "different vendor", patch: { vendorAddress: actorsConfig.actors.vendor_vision.address } },
    { name: "different grantId", patch: { grantId: "vision" } },
    { name: "different datasetId", patch: { datasetId: "q4-vendor-mix" } },
  ];

  for (const attempt of tamperedAttempts) {
    const { res, data } = await fetchJson(`${srv.baseUrl}/api/jobs/${quote.jobId}/authorize`, {
      method: "POST",
      body: JSON.stringify(attempt.patch),
    });
    assert.equal(res.status, 409, `Expected 409 QUOTE_MISMATCH for ${attempt.name}`);
    assert.equal(data.debited, false);
    assert.equal(data.state.spentStroops, "0");
  }

  // Original untouched quote terms still settle cleanly
  const { res: okRes, data: okData } = await fetchJson(
    `${srv.baseUrl}/api/jobs/${quote.jobId}/authorize`,
    {
      method: "POST",
      body: JSON.stringify({
        invoiceId: quote.invoiceId,
        datasetId: quote.datasetId,
        amountStroops: quote.amountStroops,
        vendorAddress: quote.vendorAddress,
        requestFingerprint: quote.requestFingerprint,
      }),
    },
  );
  assert.equal(okRes.status, 200);
  assert.equal(okData.debited, true);
  assert.equal(okData.state.spentStroops, "1200000");
});

test("B2: monotonic injected clock & advance-clock enforce grant/mission expiry + sessionId rotation & job readback", async (t) => {
  let mockNowSec = 1_800_000_000;
  const srv = await startTestServer({ nowFn: () => mockNowSec });
  t.after(() => srv.close());

  const { data: s1 } = await fetchJson(`${srv.baseUrl}/api/state`);
  const initialSessionId = s1.sessionId;
  assert.match(initialSessionId, /^[0-9a-f]{32}$/);
  assert.equal(s1.state.currentNowSec, String(mockNowSec));

  // Backward system clock jump must NEVER rewind monotonic simulation clock
  mockNowSec -= 500;
  const { data: qPre } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend" }),
  });
  const { data: afterBack } = await fetchJson(`${srv.baseUrl}/api/jobs/${qPre.jobId}/authorize`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(afterBack.debited, true);
  assert.equal(afterBack.state.currentNowSec, "1800000000");

  // GET /api/jobs/:jobId supports reload/dropped-response reconciliation
  const { res: jobGetRes, data: jobGet } = await fetchJson(`${srv.baseUrl}/api/jobs/${qPre.jobId}`);
  assert.equal(jobGetRes.status, 200);
  assert.equal(jobGet.ok, true);
  assert.equal(jobGet.sessionId, initialSessionId);
  assert.equal(jobGet.job.status, "settled");
  assert.equal(jobGet.job.receipt.invoiceId, qPre.invoiceId);

  // Reject negative/zero clock rewind
  const { res: badAdvRes } = await fetchJson(`${srv.baseUrl}/api/policy/advance-clock`, {
    method: "POST",
    body: JSON.stringify({ seconds: -10 }),
  });
  assert.equal(badAdvRes.status, 400);

  // Advance clock past grant expiry (+86400 + 1s) -> #11 GrantExpired, zero debit
  const { res: advRes, data: advData } = await fetchJson(`${srv.baseUrl}/api/policy/advance-clock`, {
    method: "POST",
    body: JSON.stringify({ seconds: 86401 }),
  });
  assert.equal(advRes.status, 200);
  assert.equal(advData.state.currentNowSec, "1800086401");

  const { data: qExpired } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend" }),
  });
  const { res: expRes, data: expData } = await fetchJson(
    `${srv.baseUrl}/api/jobs/${qExpired.jobId}/authorize`,
    { method: "POST", body: JSON.stringify({}) },
  );
  assert.equal(expRes.status, 403);
  assert.equal(expData.debited, false);
  assert.equal(expData.contractError.code, 11);
  assert.equal(expData.contractError.name, "GrantExpired");
  assert.equal(expData.state.spentStroops, "1200000");

  // Advance clock +8 days via injected nowFn past mission expiry -> rejected, zero debit
  mockNowSec = 1_800_000_000 + 8 * 86_400;
  const { data: qMissionExp } = await fetchJson(`${srv.baseUrl}/api/jobs/chart`, {
    method: "POST",
    body: JSON.stringify({ datasetId: "q4-agent-spend" }),
  });
  const { res: mExpRes, data: mExpData } = await fetchJson(
    `${srv.baseUrl}/api/jobs/${qMissionExp.jobId}/authorize`,
    { method: "POST", body: JSON.stringify({}) },
  );
  assert.equal(mExpRes.status, 403);
  assert.equal(mExpData.debited, false);
  assert.equal(mExpData.state.spentStroops, "1200000");

  // Session reset rotates sessionId & resets monotonic clock cleanly
  mockNowSec = 1_800_000_000;
  const { data: resetData } = await fetchJson(`${srv.baseUrl}/api/policy/reset`, {
    method: "POST",
    body: "{}",
  });
  assert.notEqual(resetData.sessionId, initialSessionId);
  assert.equal(resetData.state.spentStroops, "0");
});



test("A1/B2: quote binds current session and observes expiry even before clock rollback", async () => {
  const start = 1800000000;
  let now = start;
  const service = createCheckoutService({ nowFn: () => now });
  const old = service.getState().body.sessionId;
  await service.resetSession();
  const current = service.getState().body.sessionId;
  now += 86400;
  const quote = service.createChartQuote({ datasetId: "q4-agent-spend" }).body;
  assert.notEqual(quote.sessionId, old);
  assert.equal(quote.sessionId, current);
  now = start;
  const pay = await service.authorizeJob(quote.jobId, {});
  assert.equal(pay.body.contractError.code, 11);
  assert.equal(pay.body.state.spentStroops, "0");
});

test("B1: malformed grant and actor must not coerce into valid identifiers", async () => {
  const service = createCheckoutService();
  const quote = service.createChartQuote({ datasetId: "q4-agent-spend" }).body;
  for (const bad of [{ grantId: ["research"] }, { sourceAccount: [] }]) {
    const res = await service.authorizeJob(quote.jobId, bad);
    assert.equal(res.status, 400);
    assert.equal(res.body.debited, false);
  }
});

test("A1: negative probe cannot spend a newly reset grant", async () => {
  const service = createCheckoutService();
  await service.resetSession();
  const quote = service.createChartQuote().body;
  assert.equal(quote.state.sessionId, quote.sessionId);
  for (const rejectOnly of ["true", "false", 1, null, []]) {
    const malformed = await service.authorizeJob(quote.jobId, { rejectOnly });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.debited, false);
  }
  const result = await service.authorizeJob(quote.jobId, { rejectOnly: true });
  assert.equal(result.body.error, "PROBE_WOULD_SETTLE");
  assert.equal(result.body.state.spentStroops, "0");
  assert.equal(service.getJob(quote.jobId).body.job.status, "quoted");
});

test("R8.2: quote schema, total jobs and session audit sequence survive ring rollover", async () => {
  const service = createCheckoutService();
  const invalid = service.createChartQuote({ grantId: ["research"] });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.debited, false);
  for (let i = 1; i <= 60; i++) {
    const q = service.createChartQuote({ grantId: "research" });
    assert.equal(q.status, 402);
    assert.equal(q.body.jobCount, i);
  }
  const { auditEvents, jobCount, jobs, state } = service.getState().body;
  assert.equal(jobCount, 60);
  assert.equal(jobs.length, 20);
  assert.equal(state.spentStroops, "0");
  assert.deepEqual(auditEvents.map(e => e.id), Array.from({ length: 50 }, (_, i) => auditEvents[0].id - i));
  await service.resetSession();
  assert.equal(service.getState().body.jobCount, 0);
  assert.equal(service.getState().body.auditEvents[0].id, 1);
});
