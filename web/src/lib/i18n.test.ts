import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
  DEFAULT_LANG,
  DEFAULT_UI_MODE,
  normalizeAmountInput,
  parseLang,
  parseUiMode,
  pickText,
  PROTECTED_TERMS,
  STORAGE_KEY_LANG,
  STORAGE_KEY_MODE,
  tx,
} from "./i18n.ts";
import { MISSION_ROUTES } from "./navigation.ts";
import { localizeDecisionMessage, missionDisplayStatus } from "./sandbox/decision-i18n.ts";
import { CONTRACT_ERRORS } from "./sandbox/policy-engine.mjs";

describe("Float402 i18n and UI preference primitives", () => {
  it("exports deterministic SSR-safe defaults and storage keys", () => {
    assert.equal(DEFAULT_LANG, "en");
    assert.equal(DEFAULT_UI_MODE, "basic");
    assert.equal(STORAGE_KEY_LANG, "float402.lang");
    assert.equal(STORAGE_KEY_MODE, "float402.mode");
  });

  it("selects English or Turkish text via pickText and tx", () => {
    const sample = { en: "Treasury", tr: "Hazine" };
    assert.equal(pickText("en", sample), "Treasury");
    assert.equal(pickText("tr", sample), "Hazine");
    assert.equal(tx("en", "Basic", "Basit"), "Basic");
    assert.equal(tx("tr", "Basic", "Basit"), "Basit");
  });

  it("parses valid language and UI mode tokens safely and rejects invalid values", () => {
    assert.equal(parseLang("en"), "en");
    assert.equal(parseLang("tr"), "tr");
    assert.equal(parseLang(" TR "), "tr");
    assert.equal(parseLang("EN"), "en");
    assert.equal(parseLang("de"), null);
    assert.equal(parseLang(""), null);
    assert.equal(parseLang(null), null);
    assert.equal(parseLang(undefined), null);

    assert.equal(parseUiMode("basic"), "basic");
    assert.equal(parseUiMode("advanced"), "advanced");
    assert.equal(parseUiMode(" ADVANCED "), "advanced");
    assert.equal(parseUiMode("BASIC"), "basic");
    assert.equal(parseUiMode("expert"), null);
    assert.equal(parseUiMode(""), null);
    assert.equal(parseUiMode(null), null);
    assert.equal(parseUiMode(undefined), null);
  });

  it("includes every pinned protected domain term", () => {
    const expectedTerms = [
      "Stellar",
      "Soroban",
      "USDC",
      "DeFi",
      "AI",
      "Testnet",
      "Blend",
      "DeFindex",
      "Float402",
      "trading",
      "RPC",
      "CSV",
      "PDF",
      "x402",
      "SAC",
      "WASM",
      "MissionVault",
      "CFO",
      "OCR",
      "Qwen",
    ];
    assert.deepEqual([...PROTECTED_TERMS], expectedTerms);
  });

  it("preserves core protected terms verbatim in Turkish route metadata", () => {
    const coreTerms = [
      "Stellar",
      "Soroban",
      "USDC",
      "DeFi",
      "AI",
      "Testnet",
      "Blend",
      "DeFindex",
      "Float402",
      "RPC",
      "PDF",
      "MissionVault",
      "CFO",
      "OCR",
    ];

    for (const route of MISSION_ROUTES) {
      const enCorpus = [
        route.label,
        route.trustMode,
        route.trustDetail,
        route.summary,
        route.basicGuideEn,
      ].join(" ");
      const trCorpus = [
        route.labelTr,
        route.trustModeTr,
        route.trustDetailTr,
        route.summaryTr,
        route.basicGuideTr,
      ].join(" ");

      for (const term of coreTerms) {
        if (enCorpus.includes(term)) {
          assert.ok(
            trCorpus.includes(term),
            `Route "${route.id}" Turkish copy must preserve protected term "${term}"`,
          );
        }
      }
    }
  });
});

describe("Product claims match what Float402 enforces (EN/TR)", () => {
  const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
  const surfaces = {
    "basic-home": read("../components/basic-home.tsx"),
    "landing-home": read("../components/landing-home.tsx"),
    learn: read("../app/learn/academy.tsx"),
    README: read("../../../README.md"),
    JUDGE: read("../../../JUDGE.md"),
  };

  for (const [name, src] of Object.entries(surfaces)) {
    it(`${name} never claims refunds are automatic or double payment is impossible`, () => {
      const overclaims = [
        /returns automatically/i,
        /otomatik dönsün|otomatik olarak şirkete döner/i,
        /never pays? the same/i,
        /asla iki kez ödeme/i,
        /prevent accidental double payments/i,
        /mükerrer ödemeyi önleme/i,
      ];
      const found = overclaims.filter((claim) => claim.test(src)).map(String);
      assert.deepEqual(found, []);
    });
  }

  it("names Owner close() and record-based duplicate flagging in both languages", () => {
    const home = surfaces["basic-home"];
    assert.match(home, /the Owner reclaims unused cash with close\(\)/);
    assert.match(home, /Sahip, kullanılmayan tutarı close\(\) ile geri alır/);
    assert.match(home, /flag duplicates and mismatches/);
    assert.match(home, /mükerrer ve uyuşmayan kayıtları işaretleyin/);
  });
});

describe("Typed amounts follow the grouping the page itself displays", () => {
  it("reads Turkish grouping as thousands, never as a decimal", () => {
    assert.equal(normalizeAmountInput("100.000", "tr"), "100000");
    assert.equal(normalizeAmountInput("60.000,50", "tr"), "60000.50");
    assert.equal(normalizeAmountInput("1.250.000", "tr"), "1250000");
    assert.equal(normalizeAmountInput("4,5", "tr"), "4.5");
  });

  it("reads English grouping as thousands", () => {
    assert.equal(normalizeAmountInput("100,000", "en"), "100000");
    assert.equal(normalizeAmountInput("12,345.50", "en"), "12345.50");
  });

  it("leaves plain, decimal, and malformed input for the strict parser", () => {
    for (const raw of ["50000", "0.1234567", "0.120", "12.5", "1.00.000", "-5", "abc", ""]) {
      assert.equal(normalizeAmountInput(raw, "tr"), raw);
    }
    for (const raw of ["100.000", "4,5", "1,00", "1,0000"]) {
      assert.equal(normalizeAmountInput(raw, "en"), raw);
    }
  });
});

describe("Sandbox status and decision log", () => {
  it("shows an active mission as expired once the simulated clock reaches its expiry", () => {
    assert.equal(missionDisplayStatus(1, 99n, 100n), "active");
    assert.equal(missionDisplayStatus(1, 100n, 100n), "expired");
    assert.equal(missionDisplayStatus(1, 101n, 100n), "expired");
    assert.equal(missionDisplayStatus(2, 101n, 100n), "closed");
    assert.equal(missionDisplayStatus(0, 101n, 100n), "unfunded");
  });

  it("explains every contract rule and successful payment in Turkish", () => {
    for (const { code, description } of Object.values(CONTRACT_ERRORS)) {
      assert.notEqual(localizeDecisionMessage(description, code, "tr"), description, `#${code}`);
      assert.equal(localizeDecisionMessage(description, code, "en"), description);
    }
    assert.equal(
      localizeDecisionMessage("Agent paid 0.12 from grant 'research'.", null, "tr"),
      "Ajan, 'research' tahsisinden 0.12 ödedi.",
    );
    assert.equal(localizeDecisionMessage("Unmapped detail", null, "tr"), "Unmapped detail");
  });
});

describe("Rescue simulation and mobile wording", () => {
  it("never describes a local rescue payment as settled on a real ledger", () => {
    const engine = fs.readFileSync(new URL("./rescue/mission-rescue.mjs", import.meta.url), "utf8");
    const view = fs.readFileSync(
      new URL("../components/mission-rescue-console.tsx", import.meta.url),
      "utf8",
    );
    assert.match(engine, /settled on the simulated ledger/);
    assert.match(view, /simüle defterde tamamlandı/);
  });
});
