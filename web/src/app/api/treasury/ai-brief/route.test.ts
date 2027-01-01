import { test } from "node:test";
import assert from "node:assert/strict";
import { POST } from "./route.ts";
import type { ForecastAuditSnapshot } from "../../../../lib/sandbox/finance-ai.ts";

const sampleSnapshot: ForecastAuditSnapshot = {
  cashUsdc: "50,000.0000000",
  agentBudgetUsdc: "5,000.0000000",
  payrollUsdc: "20,000.0000000",
  supplierInvoiceUsdc: "10,000.0000000",
  reconcileSettledUsdc: "1,250.0000000",
  reconcileSettledCount: 2,
  reconcileReservedDay0Usdc: "750.0000000",
  reconcileReservedCount: 1,
  bufferUsdc: "5,000.0000000",
  shockUsdc: "8,000.0000000",
  feeUsdc: "0.0800000",
  ratePct: "4",
  discountPct: "1",
  expectedReceivablesUsdc: "3,500.0000000",
  receivablesCount: 3,
  safeDeployableUsdc: "1,995.0000000",
  zeroInflowCeilingUsdc: "9,995.0000000",
  zeroInflowFirstMissDay: 30,
  zeroInflowGapUsdc: "3,000.0000000",
  withReceivablesDeployableUsdc: "5,495.0000000",
  withReceivablesGapUsdc: "0.0000000",
  safeNetYieldUsdc: "0.1200000",
  earlyPayDiscountSavingUsdc: "100.0000000",
  warnings: [],
};

function makeRequest(body: string, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/treasury/ai-brief", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Sec-Fetch-Site": "same-origin",
      ...headers,
    },
    body,
  });
}

test("rejects cross-site (403), oversized body > 32KB (413), and Stellar S... secret (400) with no-store", async () => {
  const validPayload = JSON.stringify({
    question: "Safe cap?",
    snapshot: sampleSnapshot,
    lang: "en",
  });

  const crossSiteRes = await POST(
    makeRequest(validPayload, { "Sec-Fetch-Site": "cross-site" }),
  );
  assert.equal(crossSiteRes.status, 403);
  assert.equal(crossSiteRes.headers.get("Cache-Control"), "no-store");

  const oversizedRes = await POST(makeRequest("x".repeat(33 * 1024)));
  assert.equal(oversizedRes.status, 413);
  assert.equal(oversizedRes.headers.get("Cache-Control"), "no-store");

  const secret = "S" + "A".repeat(55);
  const secretRes = await POST(
    makeRequest(
      JSON.stringify({
        question: `Use ${secret} please`,
        snapshot: sampleSnapshot,
        lang: "en",
      }),
    ),
  );
  assert.equal(secretRes.status, 400);
  assert.equal(secretRes.headers.get("Cache-Control"), "no-store");
});

test("returns HTTP 200 instant mode cleanly when GEMINI_API_KEY is unset", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const res = await POST(
      makeRequest(
        JSON.stringify({
          question: "Safe cap?",
          snapshot: sampleSnapshot,
          lang: "en",
        }),
      ),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const data = (await res.json()) as {
      configured: boolean;
      mode: string;
      answer: unknown;
    };
    assert.deepEqual(data, {
      configured: false,
      mode: "instant",
      answer: null,
    });
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test("returns grounded Gemini answer when GEMINI_API_KEY is set and response passes verification", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const origFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-gemini-key-only";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: [
                    "- Safely deploy up to 1,995.0000000 USDC out of 50,000.0000000 USDC cash.",
                    "- Keeps 5,000.0000000 USDC buffer and 750.0000000 USDC Day-0 invoice reserve intact.",
                    "- 30-day safe net yield is 0.1200000 USDC vs 100.0000000 USDC early-payment discount.",
                  ].join("\n"),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

  try {
    const res = await POST(
      makeRequest(
        JSON.stringify({
          question: "Safe cap?",
          snapshot: sampleSnapshot,
          lang: "en",
        }),
      ),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const data = (await res.json()) as {
      configured: boolean;
      mode: string;
      grounded: boolean;
      answer: { headline: string; points: string[]; verifiedCount: number } | null;
    };
    assert.equal(data.configured, true);
    assert.equal(data.mode, "gemini");
    assert.equal(data.grounded, true);
    assert.ok(data.answer);
    assert.equal(data.answer.points.length, 3);
    assert.ok(data.answer.verifiedCount >= 4);
  } finally {
    globalThis.fetch = origFetch;
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    else delete process.env.GEMINI_API_KEY;
  }
});

test("falls back fail-closed to HTTP 200 instant mode when Gemini cites ungrounded numbers", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const origFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-gemini-key-only";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: "- You can deploy 9,876 USDC for 42.5 USDC profit.",
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

  try {
    const res = await POST(
      makeRequest(
        JSON.stringify({
          question: "Safe cap?",
          snapshot: sampleSnapshot,
          lang: "en",
        }),
      ),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const data = (await res.json()) as {
      configured: boolean;
      mode: string;
      grounded: boolean;
      answer: unknown;
    };
    assert.deepEqual(data, {
      configured: true,
      mode: "instant",
      grounded: false,
      answer: null,
    });
  } finally {
    globalThis.fetch = origFetch;
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    else delete process.env.GEMINI_API_KEY;
  }
});
