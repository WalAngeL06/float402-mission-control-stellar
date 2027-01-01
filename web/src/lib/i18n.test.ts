import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_LANG,
  DEFAULT_UI_MODE,
  parseLang,
  parseUiMode,
  pickText,
  PROTECTED_TERMS,
  STORAGE_KEY_LANG,
  STORAGE_KEY_MODE,
  tx,
} from "./i18n.ts";
import { MISSION_ROUTES } from "./navigation.ts";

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
