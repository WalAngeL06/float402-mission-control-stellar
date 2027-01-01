import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getLocalizedRoute,
  getRouteById,
  getRoutesByGroup,
  MISSION_ROUTES,
  type RouteId,
} from "./navigation.ts";

describe("Float402 unified bilingual navigation registry", () => {
  it("defines all 8 routes with unique ids, unique hrefs, and non-empty EN & TR metadata", () => {
    assert.equal(MISSION_ROUTES.length, 8);

    const expectedIds: RouteId[] = [
      "overview",
      "learn",
      "panel",
      "reconcile",
      "treasury",
      "sandbox",
      "checkout",
      "rescue",
    ];
    const expectedHrefs = [
      "/",
      "/learn",
      "/panel",
      "/reconcile",
      "/treasury",
      "/sandbox",
      "/checkout",
      "/rescue",
    ];

    assert.deepEqual(
      MISSION_ROUTES.map((r) => r.id),
      expectedIds,
    );
    assert.deepEqual(
      MISSION_ROUTES.map((r) => r.href),
      expectedHrefs,
    );

    assert.equal(new Set(MISSION_ROUTES.map((r) => r.id)).size, 8);
    assert.equal(new Set(MISSION_ROUTES.map((r) => r.href)).size, 8);

    for (const route of MISSION_ROUTES) {
      assert.ok(route.label.trim().length > 0, `${route.id} label must be non-empty`);
      assert.ok(route.shortLabel.trim().length > 0, `${route.id} shortLabel must be non-empty`);
      assert.ok(route.labelTr.trim().length > 0, `${route.id} labelTr must be non-empty`);
      assert.ok(route.shortLabelTr.trim().length > 0, `${route.id} shortLabelTr must be non-empty`);
      assert.ok(route.trustMode.trim().length > 0, `${route.id} trustMode must be non-empty`);
      assert.ok(route.trustModeTr.trim().length > 0, `${route.id} trustModeTr must be non-empty`);
      assert.ok(route.trustDetail.trim().length > 0, `${route.id} trustDetail must be non-empty`);
      assert.ok(route.trustDetailTr.trim().length > 0, `${route.id} trustDetailTr must be non-empty`);
      assert.ok(route.summary.trim().length > 0, `${route.id} summary must be non-empty`);
      assert.ok(route.summaryTr.trim().length > 0, `${route.id} summaryTr must be non-empty`);
      assert.ok(route.basicGuideEn.trim().length > 0, `${route.id} basicGuideEn must be non-empty`);
      assert.ok(route.basicGuideTr.trim().length > 0, `${route.id} basicGuideTr must be non-empty`);
      assert.ok(route.categoryEn.trim().length > 0, `${route.id} categoryEn must be non-empty`);
      assert.ok(route.categoryTr.trim().length > 0, `${route.id} categoryTr must be non-empty`);
      assert.ok(route.openCtaEn.trim().length > 0, `${route.id} openCtaEn must be non-empty`);
      assert.ok(route.openCtaTr.trim().length > 0, `${route.id} openCtaTr must be non-empty`);
      assert.ok(!route.categoryEn.trim().startsWith("/"), `${route.id} categoryEn must not start with "/"`);
      assert.ok(!route.categoryTr.trim().startsWith("/"), `${route.id} categoryTr must not start with "/"`);

      if (route.group === "operations" || route.group === "simulation") {
        assert.match(route.stepCode, /^0[1-6]$/, `${route.id} workspace must have stepCode 01..06`);
      } else {
        assert.equal(route.stepCode, "", `${route.id} non-workspace must have empty stepCode`);
      }
    }
  });

  it("resolves every route via getRouteById and localizes via getLocalizedRoute", () => {
    for (const route of MISSION_ROUTES) {
      assert.deepEqual(getRouteById(route.id), route);

      assert.deepEqual(getLocalizedRoute(route, "en"), {
        label: route.label,
        shortLabel: route.shortLabel,
        category: route.categoryEn,
        openCta: route.openCtaEn,
        trustMode: route.trustMode,
        trustDetail: route.trustDetail,
        summary: route.summary,
        basicGuide: route.basicGuideEn,
      });

      assert.deepEqual(getLocalizedRoute(route, "tr"), {
        label: route.labelTr,
        shortLabel: route.shortLabelTr,
        category: route.categoryTr,
        openCta: route.openCtaTr,
        trustMode: route.trustModeTr,
        trustDetail: route.trustDetailTr,
        summary: route.summaryTr,
        basicGuide: route.basicGuideTr,
      });
    }
    assert.throws(() => getRouteById("unknown" as RouteId), /Unknown Float402 route id/);
  });

  it("partitions routes accurately by group via getRoutesByGroup", () => {
    const overview = getRoutesByGroup("overview");
    const learn = getRoutesByGroup("learn");
    const operations = getRoutesByGroup("operations");
    const simulation = getRoutesByGroup("simulation");

    assert.deepEqual(
      overview.map((r) => r.id),
      ["overview"],
    );
    assert.deepEqual(
      learn.map((r) => r.id),
      ["learn"],
    );
    assert.deepEqual(
      operations.map((r) => r.id),
      ["panel", "reconcile", "treasury"],
    );
    assert.deepEqual(
      simulation.map((r) => r.id),
      ["sandbox", "checkout", "rescue"],
    );
    assert.equal(
      overview.length + learn.length + operations.length + simulation.length,
      MISSION_ROUTES.length,
    );
  });

  it("enforces honest trust boundaries in both EN and TR across live, hybrid, and simulation routes", () => {
    const panel = getRouteById("panel");
    assert.equal(panel.trustMode, "Live Testnet Read-Only");
    assert.equal(panel.trustModeTr, "Canlı Testnet Salt Okunur");
    assert.equal(panel.trustTone, "live");

    const learn = getRouteById("learn");
    assert.equal(learn.href, "/learn");
    assert.equal(learn.group, "learn");
    assert.equal(learn.trustTone, "hybrid");
    assert.equal(learn.trustMode, "Beginner Guide");
    assert.equal(learn.trustModeTr, "Başlangıç Rehberi");

    const simulatedIds: RouteId[] = ["sandbox", "checkout", "rescue"];
    for (const id of simulatedIds) {
      const route = getRouteById(id);
      assert.equal(route.group, "simulation");
      assert.equal(route.trustTone, "simulation");
      assert.match(
        route.trustMode,
        /Simulation/,
        `${id} trustMode must explicitly state "Simulation"`,
      );
      assert.match(
        route.trustModeTr,
        /Simülasyon/,
        `${id} trustModeTr must explicitly state "Simülasyon"`,
      );
    }

    const forbiddenSigningClaimEn =
      /\b(signs?\s+transactions?|custodial\s+signer|auto-?sign|holds?\s+private\s+keys?|executes?\s+live\s+transfers?)\b/i;
    const forbiddenSigningClaimTr =
      /(işlem\s+imzalar|özel\s+anahtar\s+tutar|otomatik\s+imza|canlı\s+transfer\s+yapar|emanet\s+imzalayıcı)/i;

    for (const route of MISSION_ROUTES) {
      const combinedEn = [
        route.label,
        route.shortLabel,
        route.categoryEn,
        route.openCtaEn,
        route.trustMode,
        route.trustDetail,
        route.summary,
        route.basicGuideEn,
      ].join(" ");
      const combinedTr = [
        route.labelTr,
        route.shortLabelTr,
        route.categoryTr,
        route.openCtaTr,
        route.trustModeTr,
        route.trustDetailTr,
        route.summaryTr,
        route.basicGuideTr,
      ].join(" ");

      assert.doesNotMatch(
        combinedEn,
        /mainnet/i,
        `${route.id} EN must never claim Mainnet support`,
      );
      assert.doesNotMatch(
        combinedTr,
        /(mainnet|ana\s+ağ)/i,
        `${route.id} TR must never claim Mainnet support`,
      );
      assert.doesNotMatch(
        combinedEn,
        forbiddenSigningClaimEn,
        `${route.id} EN must never claim signing authority`,
      );
      assert.doesNotMatch(
        combinedTr,
        forbiddenSigningClaimTr,
        `${route.id} TR must never claim signing authority`,
      );
      assert.doesNotMatch(
        combinedEn,
        /\bR\d{2}\b/,
        `${route.id} EN must not leak internal sprint markers`,
      );
      assert.doesNotMatch(
        combinedTr,
        /\bR\d{2}\b/,
        `${route.id} TR must not leak internal sprint markers`,
      );
    }

    const expectedTrLabels: Record<Exclude<RouteId, "overview">, [string, string]> = {
      learn: ["Öğrenme Rehberi", "Rehber"],
      panel: ["Kontrol Merkezi", "Kontrol"],
      reconcile: ["Fatura İnceleme", "Fatura"],
      treasury: ["Hazine Planı", "Hazine"],
      sandbox: ["Kural Deneme Alanı", "Deneme"],
      checkout: ["Ajan Ödeme Akışı", "Ödeme"],
      rescue: ["Görev Kurtarma", "Kurtarma"],
    };
    for (const [id, [labelTr, shortLabelTr]] of Object.entries(expectedTrLabels)) {
      const route = getRouteById(id as RouteId);
      assert.equal(route.labelTr, labelTr);
      assert.equal(route.shortLabelTr, shortLabelTr);
    }
  });
});
