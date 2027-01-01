import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answerForecastQuestion,
  askFinanceAssistant,
  buildDeterministicBrief,
  testLocalAiConnection,
  verifyNumericGrounding,
  type AuditFactSheet,
} from "./finance-ai.ts";

const sampleFacts: AuditFactSheet = {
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
  warnings: ["Unconfirmed invoice INV-900 reserved at Day 0"],
};

test("buildDeterministicBrief produces accurate and fully grounded English and Turkish briefs", () => {
  const enBrief = buildDeterministicBrief(sampleFacts);
  assert.match(enBrief.headline, /1,995\.0000000 USDC/);
  assert.match(enBrief.headline, /50,000\.0000000 USDC/);
  assert.equal(enBrief.bullets.length, 4);
  assert.match(enBrief.bullets[0], /750\.0000000 USDC Day-0 unconfirmed invoice reserve/);
  assert.match(enBrief.bullets[1], /3,500\.0000000 USDC across 3 expected receivables/);
  assert.match(enBrief.bullets[2], /2 settled on-chain invoices totaling 1,250\.0000000 USDC/);
  assert.match(enBrief.bullets[3], /0\.1200000 USDC net/);
  assert.match(enBrief.bullets[3], /100\.0000000 USDC potential saving/);
  assert.deepEqual(
    verifyNumericGrounding([enBrief.headline, ...enBrief.bullets].join(" "), sampleFacts).ungrounded,
    [],
  );
  assert.ok(enBrief.citedNumbers.includes("1,995.0000000"));

  const trBrief = buildDeterministicBrief(sampleFacts, "tr");
  assert.match(trBrief.headline, /1,995\.0000000 USDC/);
  assert.match(trBrief.headline, /güvenle değerlendirilebilir/);
  assert.equal(trBrief.bullets.length, 4);
  assert.match(trBrief.bullets[0], /doğrulanmamış fatura karşılığı/);
  assert.match(trBrief.bullets[1], /beklenen tahsilattan 3,500\.0000000 USDC/);
  assert.match(trBrief.bullets[2], /mükerrer düşümü önlemek/);
  assert.match(trBrief.bullets[3], /erken ödeme indirimi 100\.0000000 USDC/);
  assert.deepEqual(
    verifyNumericGrounding([trBrief.headline, ...trBrief.bullets].join(" "), sampleFacts).ungrounded,
    [],
  );

  const zeroBriefTr = buildDeterministicBrief(
    { ...sampleFacts, safeDeployableUsdc: "0.0000000", zeroInflowFirstMissDay: null },
    "tr",
  );
  assert.match(zeroBriefTr.headline, /likit tutun/);
  assert.match(zeroBriefTr.bullets[1], /geciken ödeme günü yoktur/);
  assert.equal(
    verifyNumericGrounding([zeroBriefTr.headline, ...zeroBriefTr.bullets].join(" "), {
      ...sampleFacts,
      safeDeployableUsdc: "0.0000000",
      zeroInflowFirstMissDay: null,
    }).ok,
    true,
  );
});

test("verifyNumericGrounding accepts exact, trimmed, and Turkish-comma facts plus Float402", () => {
  const prose =
    "In Float402 (qwen3.5:9b), deploy at most 1,995.0000000 USDC (1995 or 1.995,0000000 or 1.995) " +
    "from 50.000 USDC cash for 0.12 USDC net yield after 0,08 USDC fee across Day-0, Day 7, Day 14, and Day 30.";
  const res = verifyNumericGrounding(prose, sampleFacts);
  assert.equal(res.ok, true);
  assert.deepEqual(res.ungrounded, []);
  assert.ok(res.cited.includes("1,995.0000000"));
  assert.ok(res.cited.includes("1995"));
  assert.ok(res.cited.includes("0.12"));
  assert.ok(res.cited.includes("0,08"));
});

test("verifyNumericGrounding rejects hallucinated and partial grouped numbers (HATALAR #6)", () => {
  for (const hallucinated of ["2500", "99.5", "42.17", "42,17", "2,500", "2.500", "1 000", "4.000"]) {
    const res = verifyNumericGrounding(
      `Float402 recommends placing ${hallucinated} USDC over 30 days.`,
      sampleFacts,
    );
    assert.equal(res.ok, false, `Expected ${hallucinated} to fail numeric grounding`);
    assert.deepEqual(res.ungrounded, [hallucinated]);
  }

  // Sign flip on negative net yield must fail closed
  const negativeYieldFacts: AuditFactSheet = {
    ...sampleFacts,
    safeNetYieldUsdc: "-3.2100000",
  };
  assert.equal(
    verifyNumericGrounding("Net result is -3.21 USDC over 30 days.", negativeYieldFacts).ok,
    true,
  );
  assert.equal(
    verifyNumericGrounding("Net result is 3.21 USDC profit over 30 days.", negativeYieldFacts).ok,
    false,
  );
});

test("askFinanceAssistant enforces loopback hostname and blocks private keys", async () => {
  let called = false;
  const neverFetch: typeof fetch = async () => {
    called = true;
    throw new Error("should not call fetch");
  };

  await assert.rejects(
    () =>
      askFinanceAssistant("How much can we deploy?", sampleFacts, {
        hostname: "float402.vercel.app",
        fetchFn: neverFetch,
      }),
    /Local AI is enabled only on a local copy of Float402\./,
  );

  await assert.rejects(
    () =>
      askFinanceAssistant("How much can we deploy?", sampleFacts, {
        hostname: "",
        fetchFn: neverFetch,
      }),
    /Local AI is enabled only on a local copy of Float402\./,
  );

  const dynamicSecret = "S" + "A".repeat(55);
  await assert.rejects(
    () =>
      askFinanceAssistant(`Use key ${dynamicSecret} to check cash`, sampleFacts, {
        hostname: "127.0.0.1",
        fetchFn: neverFetch,
      }),
    /Remove private keys before using the assistant\./,
  );

  await assert.rejects(
    () =>
      askFinanceAssistant(
        "Check warnings",
        { ...sampleFacts, warnings: [`Leaked ${dynamicSecret}`] },
        { hostname: "localhost", fetchFn: neverFetch },
      ),
    /Remove private keys before using the assistant\./,
  );

  await assert.rejects(
    () =>
      askFinanceAssistant("   ", sampleFacts, {
        hostname: "127.0.0.1",
        fetchFn: neverFetch,
      }),
    /1 and 1,000 characters/,
  );

  await assert.rejects(
    () =>
      askFinanceAssistant("x".repeat(1001), sampleFacts, {
        hostname: "127.0.0.1",
        fetchFn: neverFetch,
      }),
    /1 and 1,000 characters/,
  );

  assert.equal(called, false);
});

test("askFinanceAssistant masks G... addresses in outgoing payload and validates grounded English & Turkish replies", async () => {
  const pubKeyA = "G" + "A".repeat(55);
  const pubKeyB = "G" + "B".repeat(55);
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;

  const mockFetchEn: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        done: true,
        done_reason: "stop",
        message: {
          content: JSON.stringify({
            answer:
              "In Float402, you can safely deploy up to 1,995.0000000 USDC while keeping 5,000.0000000 USDC buffer and 750.0000000 USDC reserved at Day 0.",
            risks: [
              "Expected receivables of 3,500.0000000 USDC across 3 invoices are uncollected.",
              "Early payment discount saves 100.0000000 USDC versus 0.1200000 USDC net 30-day yield.",
            ],
            recommendation: "consider_early_discount",
          }),
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const enReply = await askFinanceAssistant(
    `Can vendor ${pubKeyA} wait 30 days or should we take the discount?`,
    { ...sampleFacts, warnings: [`Unmatched transfer to ${pubKeyB} reserved at Day 0`] },
    { hostname: "127.0.0.1", fetchFn: mockFetchEn },
  );

  assert.equal(capturedUrl, "http://127.0.0.1:11434/api/chat");
  assert.equal(capturedInit?.credentials, "omit");
  assert.equal(capturedInit?.cache, "no-store");
  assert.equal(capturedInit?.redirect, "error");
  assert.equal(capturedInit?.referrerPolicy, "no-referrer");

  const bodyText = String(capturedInit?.body ?? "");
  assert.equal(bodyText.includes(pubKeyA), false);
  assert.equal(bodyText.includes(pubKeyB), false);
  assert.equal(bodyText.includes("[account]"), true);

  const parsedReq = JSON.parse(bodyText) as {
    model: string;
    think: boolean;
    stream: boolean;
    options: { temperature: number; num_ctx: number; num_predict: number };
    messages: { role: string; content: string }[];
  };
  assert.equal(parsedReq.model, "qwen3.5:9b");
  assert.equal(parsedReq.think, false);
  assert.equal(parsedReq.stream, false);
  assert.deepEqual(parsedReq.options, { temperature: 0, num_ctx: 8192, num_predict: 360 });
  assert.match(parsedReq.messages[0].content, /English/);

  assert.equal(enReply.model, "qwen3.5:9b");
  assert.equal(enReply.recommendation, "consider_early_discount");
  assert.ok(enReply.citedNumbers.includes("1,995.0000000"));
  assert.ok(enReply.citedNumbers.includes("100.0000000"));

  // Turkish question detection and Turkish comma numeric grounding
  let trSystemPrompt = "";
  const mockFetchTr: typeof fetch = async (_input, init) => {
    const req = JSON.parse(String(init?.body ?? "")) as {
      messages: { role: string; content: string }[];
    };
    trSystemPrompt = req.messages[0].content;
    return new Response(
      JSON.stringify({
        done: true,
        done_reason: "stop",
        message: {
          content: JSON.stringify({
            answer:
              "Float402 simülasyonuna göre 50.000 USDC nakitten en fazla 1.995 USDC güvenle değerlendirilebilir; net getiri 0,12 USDC ve peşin ücret 0,08 USDC düzeyindedir.",
            risks: [
              "Gün 7 içinde 8.000 USDC şok gideri ve Gün 0 için 750 USDC fatura karşılığı ayrılmıştır.",
            ],
            recommendation: "deploy_capped",
          }),
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const trReply = await askFinanceAssistant(
    "Önümüzdeki 30 günde ne kadar nakit güvenle değerlendirilebilir?",
    sampleFacts,
    { hostname: "[::1]", fetchFn: mockFetchTr },
  );
  assert.match(trSystemPrompt, /Turkish/);
  assert.equal(trReply.recommendation, "deploy_capped");
  assert.equal(trReply.model, "qwen3.5:9b");
  assert.ok(trReply.citedNumbers.includes("0,12"));
  assert.ok(trReply.citedNumbers.includes("0,08"));
});

test("askFinanceAssistant fails closed on hallucinated AI numbers, truncated output, and offline Ollama", async () => {
  const hallucinatingFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        done: true,
        done_reason: "stop",
        message: {
          content: JSON.stringify({
            answer: "You can deploy 2500 USDC to earn 99.5 USDC net over 30 days.",
            risks: ["Shortfall could reach 42.17 USDC."],
            recommendation: "deploy_capped",
          }),
        },
      }),
      { status: 200 },
    );

  await assert.rejects(
    () =>
      askFinanceAssistant("How much can we deploy?", sampleFacts, {
        hostname: "localhost",
        fetchFn: hallucinatingFetch,
      }),
    /Local AI cited unverified numbers \(2500, 99\.5, 42\.17\)\. Review the deterministic audit figures above\./,
  );

  const truncatedFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        done: true,
        done_reason: "length",
        message: { content: '{"answer":"partial' },
      }),
      { status: 200 },
    );

  await assert.rejects(
    () =>
      askFinanceAssistant("How much can we deploy?", sampleFacts, {
        hostname: "localhost",
        fetchFn: truncatedFetch,
      }),
    /Incomplete local AI response/,
  );

  const offlineFetch: typeof fetch = async () => {
    throw new TypeError("fetch failed: ECONNREFUSED");
  };

  await assert.rejects(
    () =>
      askFinanceAssistant("How much can we deploy?", sampleFacts, {
        hostname: "127.0.0.1",
        fetchFn: offlineFetch,
      }),
    /Local AI unavailable\. Check Ollama and qwen3\.5:9b/,
  );
});

test("answerForecastQuestion classifies all 5 intents in EN & TR with strict numeric grounding", () => {
  const cases: Array<{
    lang: "en" | "tr";
    q: string;
    expectPattern: RegExp;
  }> = [
    { lang: "en", q: "Safe cap?", expectPattern: /1,995\.0000000 USDC/ },
    { lang: "en", q: "DeFi vs 1% discount?", expectPattern: /0\.1200000 USDC.*100\.0000000 USDC/ },
    { lang: "en", q: "Any shortfall or Day-30 gap?", expectPattern: /Day 30.*3,000\.0000000 USDC/ },
    { lang: "en", q: "Payment Review invoice sync?", expectPattern: /2 settled invoices.*1,250\.0000000 USDC/ },
    { lang: "en", q: "Give me an overview", expectPattern: /Summary:.*1,995\.0000000 USDC/ },
    { lang: "tr", q: "Güvenli limit ne kadar?", expectPattern: /1,995\.0000000 USDC/ },
    { lang: "tr", q: "DeFi mi erken ödeme indirimi mi?", expectPattern: /0\.1200000 USDC.*100\.0000000 USDC/ },
    { lang: "tr", q: "Ödeme açığı var mı?", expectPattern: /Gün 30.*3,000\.0000000 USDC/ },
    { lang: "tr", q: "Fatura mutabakat durumu nedir?", expectPattern: /2 kapanmış fatura.*1,250\.0000000 USDC/ },
    { lang: "tr", q: "Genel durum nasıl?", expectPattern: /Özet:.*1,995\.0000000 USDC/ },
  ];

  for (const c of cases) {
    const res = answerForecastQuestion(c.q, sampleFacts, c.lang);
    assert.equal(res.source, "instant");
    assert.equal(res.blockedSecret, undefined);
    assert.match(res.headline, c.expectPattern, `Failed headline for (${c.lang}) "${c.q}"`);
    assert.equal(res.points.length, 3);
    assert.ok(res.verifiedCount > 0);
    const grounding = verifyNumericGrounding([res.headline, ...res.points].join(" "), sampleFacts);
    assert.equal(grounding.ok, true, `Ungrounded numbers for "${c.q}": ${grounding.ungrounded.join(", ")}`);
  }
});

test("answerForecastQuestion blocks Stellar S... secret keys fail-closed in EN & TR", () => {
  const secret = "S" + "B".repeat(55);
  const enBlocked = answerForecastQuestion(`Check cash with ${secret}`, sampleFacts, "en");
  assert.equal(enBlocked.blockedSecret, true);
  assert.equal(enBlocked.source, "instant");
  assert.equal(enBlocked.verifiedCount, 0);

  const trBlocked = answerForecastQuestion(
    "Durum nedir?",
    { ...sampleFacts, warnings: [`Secret ${secret}`] },
    "tr",
  );
  assert.equal(trBlocked.blockedSecret, true);
  assert.equal(trBlocked.verifiedCount, 0);
});

test("askFinanceAssistant and testLocalAiConnection enforce strict loopback host and port bounds (1024..65535)", async () => {
  let called = false;
  const neverFetch: typeof fetch = async () => {
    called = true;
    throw new Error("should not call fetch");
  };

  for (const badHost of ["192.168.1.5", "evil.example", "0.0.0.0", "127.0.0.1.evil.com"]) {
    await assert.rejects(
      () =>
        askFinanceAssistant("Safe cap?", sampleFacts, {
          hostname: "127.0.0.1",
          host: badHost,
          fetchFn: neverFetch,
        }),
      /loopback address/,
    );
    const probe = await testLocalAiConnection({ host: badHost, fetchFn: neverFetch });
    assert.equal(probe.ok, false);
    assert.deepEqual(probe.models, []);
    assert.match(probe.detail, /loopback address/);
  }

  for (const badPort of [80, 443, 1023, 65536, 70000, 11434.5, Number.NaN]) {
    await assert.rejects(
      () =>
        askFinanceAssistant("Safe cap?", sampleFacts, {
          hostname: "127.0.0.1",
          port: badPort,
          fetchFn: neverFetch,
        }),
      /1024 and 65535/,
    );
    const probe = await testLocalAiConnection({ port: badPort, fetchFn: neverFetch });
    assert.equal(probe.ok, false);
    assert.deepEqual(probe.models, []);
    assert.match(probe.detail, /1024 and 65535/);
  }

  assert.equal(called, false);
});

test("askFinanceAssistant supports OpenAI-compatible runtime with strict numeric grounding", async () => {
  let capturedUrl = "";
  let capturedBody = "";

  const mockOpenAiFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedBody = String(init?.body ?? "");
    return new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content:
                "```json\n" +
                JSON.stringify({
                  answer:
                    "You can safely deploy up to 1,995.0000000 USDC while keeping the 5,000.0000000 USDC buffer.",
                  risks: [
                    "Day 7 shock of 8,000.0000000 USDC and Day 14 payroll of 20,000.0000000 USDC remain reserved.",
                  ],
                  recommendation: "deploy_capped",
                }) +
                "\n```",
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const reply = await askFinanceAssistant("Safe cap?", sampleFacts, {
    hostname: "127.0.0.1",
    provider: "openai-compatible",
    port: 1234,
    model: "llama-3.2-3b-instruct",
    fetchFn: mockOpenAiFetch,
  });

  assert.equal(capturedUrl, "http://127.0.0.1:1234/v1/chat/completions");
  const req = JSON.parse(capturedBody) as { model: string; temperature: number; stream: boolean };
  assert.equal(req.model, "llama-3.2-3b-instruct");
  assert.equal(req.temperature, 0);
  assert.equal(req.stream, false);
  assert.equal(reply.model, "llama-3.2-3b-instruct");
  assert.equal(reply.recommendation, "deploy_capped");
  assert.ok(reply.citedNumbers.includes("1,995.0000000"));

  // Fail closed when OpenAI-compatible runtime hallucinates a number
  const hallucinatingOpenAi: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                answer: "Deploy 9999 USDC safely.",
                risks: ["Shortfall is 0."],
                recommendation: "deploy_capped",
              }),
            },
          },
        ],
      }),
      { status: 200 },
    );

  await assert.rejects(
    () =>
      askFinanceAssistant("Safe cap?", sampleFacts, {
        hostname: "localhost",
        provider: "openai-compatible",
        port: 1234,
        model: "local-model",
        fetchFn: hallucinatingOpenAi,
      }),
    /unverified numbers \(9999\)/,
  );
});

test("testLocalAiConnection probes Ollama and OpenAI-compatible endpoints cleanly without throwing", async () => {
  let ollamaUrl = "";
  const ollamaOk = await testLocalAiConnection({
    provider: "ollama",
    port: 11434,
    model: "qwen3.5:9b",
    fetchFn: async (input) => {
      ollamaUrl = String(input);
      return new Response(
        JSON.stringify({
          models: [{ name: "qwen3.5:9b" }, { name: "llama3.2:latest" }],
        }),
        { status: 200 },
      );
    },
  });
  assert.equal(ollamaUrl, "http://127.0.0.1:11434/api/tags");
  assert.equal(ollamaOk.ok, true);
  assert.deepEqual(ollamaOk.models, ["qwen3.5:9b", "llama3.2:latest"]);
  assert.match(ollamaOk.detail, /qwen3\.5:9b ready/);

  let openAiUrl = "";
  const openAiOk = await testLocalAiConnection({
    provider: "openai-compatible",
    port: 1234,
    fetchFn: async (input) => {
      openAiUrl = String(input);
      return new Response(
        JSON.stringify({
          data: [{ id: "qwen2.5-7b-instruct" }, { id: "mistral-7b" }],
        }),
        { status: 200 },
      );
    },
  });
  assert.equal(openAiUrl, "http://127.0.0.1:1234/v1/models");
  assert.equal(openAiOk.ok, true);
  assert.deepEqual(openAiOk.models, ["qwen2.5-7b-instruct", "mistral-7b"]);

  const offlineRes = await testLocalAiConnection({
    provider: "ollama",
    port: 11434,
    fetchFn: async () => {
      throw new TypeError("fetch failed");
    },
  });
  assert.equal(offlineRes.ok, false);
  assert.deepEqual(offlineRes.models, []);
  assert.match(offlineRes.detail, /Could not reach 127\.0\.0\.1:11434/);

  const httpErrRes = await testLocalAiConnection({
    provider: "openai-compatible",
    port: 1234,
    fetchFn: async () => new Response("err", { status: 500 }),
  });
  assert.equal(httpErrRes.ok, false);
  assert.match(httpErrRes.detail, /HTTP 500/);
});
