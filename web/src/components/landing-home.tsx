"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Lang } from "@/lib/i18n";
import { formatAssetAmount, shortAddress, stroopsToDecimal } from "@/lib/stellar/format";
import type { ConfirmedTxRecord, ExpectedAccounting } from "@/lib/stellar/evidence";
import { BasicHome } from "@/components/basic-home";
import { BRAND, BrandMark, Roll } from "@/components/brand";
import { MissionShell } from "@/components/mission-shell";
import { WorkspaceIcon } from "@/components/workspace-icon";
import {
  getLocalizedRoute,
  getRoutesByGroup,
  type MissionRoute,
} from "@/lib/navigation";
import { useUiPreferences } from "@/lib/ui-preferences";
import s from "@/app/landing.module.css";

type LandingHomeProps = {
  contractId: string;
  wasmHash: string;
  wasmByteLength: number;
  explorerBase: string;
  assetSymbol: string;
  assetContractId: string;
  expectedAccounting: ExpectedAccounting;
  confirmedTxs: ConfirmedTxRecord[];
  contractSimRejectionCount: number;
  localCliSignerFailureCount: number;
  researchVendorName: string;
};

const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
};

function LockCardIcon() {
  return (
    <svg {...iconProps}>
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M2.5 9.5h19M6.5 14.5h5" />
    </svg>
  );
}

function ShieldSplitIcon() {
  return (
    <svg {...iconProps}>
      <path d="M12 3l7 3v6c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6l7-3z" />
      <path d="M9.5 12l2 2 3.5-3.5" />
    </svg>
  );
}

function ReclaimIcon() {
  return (
    <svg {...iconProps}>
      <path d="M4 12a8 8 0 1 0 2.35-5.65" />
      <path d="M4 4.5v4h4" />
      <path d="M12 8v4l2.8 1.8" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.6v.1" />
    </svg>
  );
}

function CompanyIcon() {
  return (
    <svg {...iconProps}>
      <path d="M4 20V6l6-2v16M10 9h8a2 2 0 0 1 2 2v9M4 20h16M14 13h2M14 16h2M6.5 9h1M6.5 13h1" />
    </svg>
  );
}

function VaultIcon() {
  return (
    <svg {...iconProps}>
      <path d="M3 10h18L12 3 3 10zM3 21h18M5 12v7m5-7v7m4-7v7m5-7v7" />
    </svg>
  );
}

function ReceiptIcon() {
  return (
    <svg {...iconProps}>
      <path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" />
      <path d="M9 8h6M9 11.5h6M9 15h3.5" />
    </svg>
  );
}

const cssVars = (vars: Record<string, string>) => vars as CSSProperties;

function trustToneClass(tone: MissionRoute["trustTone"]): string {
  if (tone === "live") return s.wsPillLive;
  if (tone === "hybrid") return s.wsPillHybrid;
  return s.wsPillSim;
}

function iconToneClass(tone: MissionRoute["trustTone"]): string {
  if (tone === "live") return s.wsIconLive;
  if (tone === "hybrid") return s.wsIconHybrid;
  return s.wsIconSim;
}

const WORKSPACE_SHORT_SUMMARY: Record<string, { en: string; tr: string }> = {
  panel: {
    en: "Live MissionVault v2 telemetry, blocked probes, and printable CFO receipt.",
    tr: "Canlı MissionVault v2 telemetrisi, ret kanıtları ve CFO makbuzu.",
  },
  reconcile: {
    en: "Match PDF, image, or CSV invoices against verified Stellar transfers.",
    tr: "PDF, görsel veya CSV faturalarını doğrulanmış Stellar transferleriyle eşleştirin.",
  },
  treasury: {
    en: "30-day cash stress test, safe deployable cap, and DeFi pool guardrails.",
    tr: "30 günlük nakit stres testi, güvenli limit ve DeFi havuz koruması.",
  },
  sandbox: {
    en: "Local MissionVault v2 rule simulator, policy comparison, and manifest export.",
    tr: "Yerel MissionVault v2 kural simülatörü, karşılaştırma ve manifest çıktısı.",
  },
  checkout: {
    en: "Local loopback HTTP 402 agent quote-and-settle flow with replay checks.",
    tr: "Yerel sunucuda HTTP 402 ajan teklif, ödeme ve tekrar koruması akışı.",
  },
  rescue: {
    en: "Isolated 9-stage vendor-failover and risk-radar drill with zero real transfers.",
    tr: "Gerçek transfersiz, yalıtılmış 9 aşamalı tedarikçi geçişi ve risk tatbikatı.",
  },
};

function WorkspaceCard({
  route,
  lang,
}: {
  route: MissionRoute;
  lang: Lang;
}) {
  const isSim = route.group === "simulation";
  const loc = getLocalizedRoute(route, lang);
  const shortSummary = WORKSPACE_SHORT_SUMMARY[route.id]
    ? lang === "tr"
      ? WORKSPACE_SHORT_SUMMARY[route.id].tr
      : WORKSPACE_SHORT_SUMMARY[route.id].en
    : loc.summary;
  return (
    <article
      className={`${s.wsCard} ${isSim ? s.wsCardSim : s.wsCardOps}`}
      data-testid={`workspace-card-${route.id}`}
    >
      <div className={s.wsCardTop}>
        <span className={s.wsCatChip}>
          <span className={`${s.wsIconBox} ${iconToneClass(route.trustTone)}`}>
            <WorkspaceIcon id={route.id} />
          </span>
          <span className={s.wsCatText}>
            {route.stepCode ? (
              <span className={s.wsStepCode}>{route.stepCode} · </span>
            ) : null}
            {loc.category}
          </span>
        </span>
        <span className={`${s.wsPill} ${trustToneClass(route.trustTone)}`}>
          {loc.trustMode}
        </span>
      </div>
      <h3 className={s.wsTitle}>{loc.label}</h3>
      <p className={s.wsSummary}>{shortSummary}</p>
      <details className={s.wsDetails}>
        <summary className={s.wsDetailsSum}>
          {lang === "tr" ? "Kapsam" : "Scope"}
        </summary>
        <p className={s.wsDetail}>{loc.trustDetail}</p>
      </details>
      <Link className={s.wsLink} href={route.href}>
        {loc.openCta} <span aria-hidden="true">→</span>
      </Link>
    </article>
  );
}

function utcClockLabel(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed) * 1000;
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString().slice(11, 19);
    }
  }
  const idx = trimmed.indexOf("T");
  if (idx !== -1 && trimmed.length >= idx + 9) {
    return trimmed.slice(idx + 1, idx + 9);
  }
  return "UTC";
}

export default function LandingHome({
  contractId,
  wasmHash,
  wasmByteLength,
  explorerBase,
  assetSymbol,
  assetContractId,
  expectedAccounting,
  confirmedTxs,
  contractSimRejectionCount,
  localCliSignerFailureCount,
  researchVendorName,
}: LandingHomeProps) {
  const { lang, mode, t } = useUiPreferences();
  const flowRef = useRef<HTMLElement>(null);
  const [flowPlaying, setFlowPlaying] = useState(false);

  useEffect(() => {
    if (mode !== "advanced") return;
    const el = flowRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setFlowPlaying(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setFlowPlaying(true);
          io.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [mode]);

  const fundedTotal = stroopsToDecimal(BigInt(expectedAccounting.fundedStroops));
  const spentTotal = stroopsToDecimal(BigInt(expectedAccounting.totalSpentStroops));
  const refundedTotal = stroopsToDecimal(BigInt(expectedAccounting.refundedStroops));
  const researchCap = stroopsToDecimal(BigInt(expectedAccounting.researchCapStroops));
  const visionCap = stroopsToDecimal(BigInt(expectedAccounting.visionCapStroops));
  const researchSpent = stroopsToDecimal(BigInt(expectedAccounting.researchSpentStroops));
  const visionSpent = stroopsToDecimal(BigInt(expectedAccounting.visionSpentStroops));

  const payTxs = confirmedTxs.filter((tx) => tx.action === "pay");
  const fundTx = confirmedTxs.find((tx) => tx.action === "fund");
  const closeTx = confirmedTxs.find((tx) => tx.action === "close");
  const deployTx = confirmedTxs.find((tx) => tx.action === "deploy");

  const proofItems = [
    {
      label: t("MissionVault v2 Contract", "MissionVault v2 Sözleşmesi"),
      tag: "",
      value: shortAddress(contractId),
      full: contractId,
      href: `${explorerBase}/contract/${contractId}`,
    },
    {
      label: t(
        `Official Testnet ${assetSymbol} SAC`,
        `Resmi Testnet ${assetSymbol} Sözleşmesi`,
      ),
      tag: "",
      value: shortAddress(assetContractId),
      full: assetContractId,
      href: `${explorerBase}/contract/${assetContractId}`,
    },
    ...(fundTx
      ? [
          {
            label: t("Stage 1 Owner Fund", "Aşama 1 Kasa Fonlaması"),
            tag: `(${fundedTotal} ${assetSymbol})`,
            value: `${fundTx.txHash.slice(0, 8)}...`,
            full: fundTx.txHash,
            href: `${explorerBase}/tx/${fundTx.txHash}`,
          },
        ]
      : []),
    ...payTxs.map((tx, idx) => {
      const amt = tx.amountStroops ? stroopsToDecimal(BigInt(tx.amountStroops)) : "0";
      return {
        label: t(
          `Stage ${tx.stage} Payment #${idx + 1}`,
          `Aşama ${tx.stage} Ödeme #${idx + 1}`,
        ),
        tag: `(${amt} ${assetSymbol})`,
        value: `${tx.txHash.slice(0, 8)}...`,
        full: tx.txHash,
        href: `${explorerBase}/tx/${tx.txHash}`,
      };
    }),
    ...(closeTx
      ? [
          {
            label: t("Stage 5 Close & Reclaim", "Aşama 5 Kapanış ve İade"),
            tag: `(${refundedTotal} ${assetSymbol})`,
            value: `${closeTx.txHash.slice(0, 8)}...`,
            full: closeTx.txHash,
            href: `${explorerBase}/tx/${closeTx.txHash}`,
          },
        ]
      : []),
    ...(deployTx
      ? [
          {
            label: t("Deploy v2 WASM", "v2 WASM Dağıtımı"),
            tag: `(${wasmByteLength.toLocaleString("en-US")} B)`,
            value: `${deployTx.txHash.slice(0, 8)}...`,
            full: deployTx.txHash,
            href: `${explorerBase}/tx/${deployTx.txHash}`,
          },
        ]
      : []),
  ];

  const operationRoutes = getRoutesByGroup("operations");
  const simulationRoutes = getRoutesByGroup("simulation");
  const learnRoutes = getRoutesByGroup("learn");

  const devSnippet = [
    t(
      "# 1. Verify all 11 Stellar Testnet txs, WASM hash & invariants fail-closed",
      "# 1. 11 Stellar Testnet işlemini, WASM özetini ve değişmezleri fail-closed doğrula",
    ),
    "npm ci && npm run verify:testnet && npm run test:verifier",
    "",
    t(
      "# 2. Plan & preflight unsigned Soroban calls with 0 server private keys",
      "# 2. 0 sunucu özel anahtarıyla imzasız Soroban çağrılarını planla ve ön kontrol et",
    ),
    "node sdk/cli.mjs --manifest sdk/examples/mission-v2-inspect.json --json",
    "",
    `${t("# Active contract:", "# Aktif sözleşme: ")} ${contractId}`,
    `# WASM SHA-256:    ${wasmHash}`,
  ].join("\n");

  const agentCardName = t("Research Agent", "Araştırma Ajanı");

  return (
    <div className={s.page} id="top">
      <MissionShell active="overview" />

      <main>
        {mode === "basic" ? (
          <BasicHome
            fundedTotal={fundedTotal}
            spentTotal={spentTotal}
            refundedTotal={refundedTotal}
            assetSymbol={assetSymbol}
          />
        ) : (
          <>
            <div className={s.heroShell}>
              <section
                className={s.heroMain}
                aria-label={t("Product overview", "Ürün özeti")}
              >
                <div>
                  <p className={s.kicker}>
                    {t(
                      "Stellar Soroban · MissionVault v2 (Testnet)",
                      "Stellar Soroban · MissionVault v2 (Testnet)",
                    )}
                  </p>
                  <h1 className={s.display}>
                    {t(
                      "Scoped budgets for AI teams, enforced on Stellar",
                      "AI harcamalarına Stellar üzerinde kesin bütçe sınırı",
                    )}
                  </h1>
                  <p className={s.lede}>
                    {t(
                      "Lock company USDC in one Soroban vault. Owners approve agent-vendor pairs, managers cap budgets without withdraw rights, and unspent cash returns.",
                      "Şirket USDC'sini tek Soroban kasasında kilitleyin. Sahip eşleşmeleri onaylar, yönetici çekim yetkisiz limit koyar, kalan nakit şirkete döner.",
                    )}
                  </p>
                  <div className={`${s.cta} ${s.heroCta}`}>
                    <Link className={`${s.btn} ${s.btnInk}`} href="/panel">
                      {t("Open Mission Control", "Kontrol Merkezini Aç")}
                    </Link>
                    <Link className={`${s.btn} ${s.btnLine}`} href="/reconcile">
                      {t("Payment Review", "Fatura İnceleme")}
                    </Link>
                    <Link className={`${s.btn} ${s.btnLine}`} href="/treasury">
                      {t("Treasury & DeFi", "Hazine Planı")}
                    </Link>
                  </div>
                  <a className={s.introLink} href="#workspaces">
                    {t(
                      "Explore all 6 Mission Control workspaces",
                      "6 Kontrol Merkezi alanının tümünü keşfet",
                    )}{" "}
                    <span aria-hidden="true">↓</span>
                  </a>
                </div>

                <div
                  className={s.stage}
                  aria-label={t(
                    "Recorded MissionVault v2 card and receipt",
                    "Kayıtlı MissionVault v2 kartı ve makbuzu",
                  )}
                >
                  <div className={s.cardObj}>
                    <div className={s.cardTop}>
                      <span className={s.cardTopBrand}>
                        <BrandMark className={s.brandSvg} />
                        <span>{BRAND.name}</span>
                      </span>
                      <span className={s.cardBadge}>Testnet v2</span>
                    </div>
                    <span className={s.chipm} aria-hidden="true" />
                    <div>
                      <div className={s.cardName}>{agentCardName}</div>
                      <div className={s.cardLim}>
                        {researchCap} {assetSymbol}{" "}
                        <span>{t("grant cap", "bütçe limiti")}</span>
                        <br />
                        0.20 {assetSymbol}{" "}
                        <span>{t("max / tx", "işlem başı üst sınır")}</span>
                        <br />
                        <span className={s.cardVendor}>
                          {t("Vendor:", "Tedarikçi:")} {researchVendorName}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className={s.rcptWrap}>
                    <span className={s.stamp} aria-hidden="true">
                      <span>
                        <b>v2</b>
                        {t("7 dec", "7 ond.")}
                      </span>
                    </span>
                    <div className={s.rcpt}>
                      <div className={s.slot} />
                      <div className={s.paper}>
                        <div className={s.rcRoute}>
                          <span>
                            <b>MissionVault v2</b> →{" "}
                            {t("Approved Vendors", "Onaylı Tedarikçiler")}
                          </span>
                        </div>
                        <div className={s.rcLabel}>
                          {t("Verified Testnet Spend", "Doğrulanmış Testnet Harcaması")}
                        </div>
                        <div className={s.rcTotal}>
                          <Roll text={spentTotal} />
                          <span className={s.rcUnit}>{assetSymbol}</span>
                        </div>
                        <div className={s.rcMeta}>
                          <span>
                            {payTxs.length} {t("paid txs", "ödeme işlemi")}
                          </span>
                          <span>
                            {refundedTotal} {assetSymbol} {t("refunded", "iade edildi")}
                          </span>
                        </div>
                        <hr className={s.rcRule} />
                        <ul className={s.rcLines}>
                          {fundTx ? (
                            <li className={s.rcLine}>
                              <span>{utcClockLabel(fundTx.createdAt)}</span>
                              <span className={s.rcLineDesc}>
                                {t("Owner fund vault", "Kasa fonlaması")}
                              </span>
                              <span className={s.rcAmt}>
                                +{fundedTotal} {assetSymbol}
                              </span>
                            </li>
                          ) : null}
                          {payTxs.map((tx) => (
                            <li
                              key={tx.txHash}
                              className={`${s.rcLine} ${s.rcLineHighlight}`}
                            >
                              <span>{utcClockLabel(tx.createdAt)}</span>
                              <span className={s.rcLineDesc}>
                                {tx.grantId === "research"
                                  ? t("Research pay", "Araştırma ödemesi")
                                  : t("Vision pay", "Görsel ödemesi")}{" "}
                                (
                                <a
                                  className={s.rcFootLink}
                                  href={`${explorerBase}/tx/${tx.txHash}`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {tx.txHash.slice(0, 6)}
                                </a>
                                )
                              </span>
                              <span className={s.rcAmt}>
                                -
                                {tx.amountStroops
                                  ? stroopsToDecimal(BigInt(tx.amountStroops))
                                  : "0.00"}
                              </span>
                            </li>
                          ))}
                          {closeTx ? (
                            <li className={s.rcLine}>
                              <span>{utcClockLabel(closeTx.createdAt)}</span>
                              <span className={s.rcLineDesc}>
                                {t("Owner close sweep", "Kapanış iadesi")}
                              </span>
                              <span className={s.rcAmt}>
                                +{refundedTotal} {assetSymbol}
                              </span>
                            </li>
                          ) : null}
                        </ul>
                        <div className={s.rcFoot}>
                          <span>
                            {t("Ledgers 6494323–6494335", "Defter 6494323–6494335")}
                          </span>
                          <Link className={s.rcFootLink} href="/panel">
                            {t("Live RPC verify →", "Canlı RPC doğrula →")}
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              <div className={s.slogan}>
                <p>
                  {t("Explore the ", "")}
                  <Link href="/panel#tree">
                    {t("3-tier budget tree", "3 katmanlı bütçe ağacını")}
                  </Link>
                  {t(", inspect ", " keşfedin, ")}
                  <Link href="/panel#denials">
                    {t(
                      "blocked simulations & auth checks",
                      "engellenen simülasyonları ve yetki kontrollerini",
                    )}
                  </Link>
                  {t(", stress-test rules in ", " inceleyin, ")}
                  <Link href="/sandbox">
                    {t("Policy Sandbox", "Kural Deneme Alanı")}
                  </Link>
                  {t(", or audit every ", " ile kuralları test edin veya her ")}
                  <Link href="/panel#ledger">
                    {t("on-chain payment", "zincir üstü ödemeyi")}
                  </Link>
                  {t(".", " denetleyin.")}
                </p>
                <div className={s.fact}>
                  <b>
                    {confirmedTxs.length} / {confirmedTxs.length}
                  </b>
                  {t(
                    `verified Stellar Testnet txs · ${contractSimRejectionCount} contract simulation rejections + ${localCliSignerFailureCount} local CLI signer failures`,
                    `doğrulanmış Stellar Testnet işlemi · ${contractSimRejectionCount} sözleşme simülasyon reddi + ${localCliSignerFailureCount} yerel CLI imzalayıcı reddi`,
                  )}
                </div>
              </div>
            </div>

            {/* WORKSPACE MATRIX: UNIFIED MISSION CONTROL */}
            <section
              id="workspaces"
              className={`${s.sec} ${s.secWorkspaces}`}
              aria-labelledby="workspaces-title"
              data-testid="workspace-matrix"
            >
              <div className={s.secHead}>
                <p className={s.kicker}>
                  {t(
                    "Unified Mission Control · Operations & Simulators",
                    "Birleşik Kontrol Merkezi · Operasyonlar ve Simülatörler",
                  )}
                </p>
                <h2 id="workspaces-title" className={s.secTitle}>
                  {t(
                    "Live Testnet operations vs. isolated local simulators",
                    "Canlı Testnet operasyonları ve yalıtılmış yerel simülatörler",
                  )}
                </h2>
                <p className={s.secLede}>
                  {t(
                    "Read-only Stellar Testnet RPC workspaces are strictly separated from browser-local simulators.",
                    "Salt okunur Stellar Testnet RPC alanları, tarayıcı içi yerel simülatörlerden kesin olarak ayrılır.",
                  )}
                </p>
              </div>

              <div className={s.wsGroups}>
                <div className={s.wsGroup} data-testid="workspace-group-operations">
                  <div className={s.wsGroupHead}>
                    <div>
                      <h3 className={s.wsGroupTitle}>
                        {t(
                          "Live Testnet & Hybrid Operations",
                          "Canlı Testnet ve Karma Operasyonlar",
                        )}
                      </h3>
                      <p className={s.wsGroupNote}>
                        {t(
                          "Live read-only Soroban RPC queries — zero private keys or signing.",
                          "Canlı salt okunur Soroban RPC sorguları — anahtar veya imza yok.",
                        )}
                      </p>
                    </div>
                    <span className={`${s.wsGroupTag} ${s.wsGroupTagOps}`}>
                      {t("Read-Only Testnet RPC", "Salt Okunur Testnet RPC")}
                    </span>
                  </div>
                  <div className={s.wsGrid}>
                    {operationRoutes.map((route) => (
                      <WorkspaceCard key={route.id} route={route} lang={lang} />
                    ))}
                  </div>
                </div>

                <div
                  className={`${s.wsGroup} ${s.wsGroupSim}`}
                  data-testid="workspace-group-simulation"
                >
                  <div className={s.wsGroupHead}>
                    <div>
                      <h3 className={s.wsGroupTitle}>
                        {t(
                          "Isolated Local Simulators",
                          "Yalıtılmış Yerel Simülatörler",
                        )}
                      </h3>
                      <p className={s.wsGroupNote}>
                        {t("Browser-local & ", "Tarayıcı içi ve ")}
                        <span className={s.mono}>127.0.0.1:4021</span>
                        {t(" simulators — isolated from the ", " simülatörleri — ")}
                        <span className={s.mono}>1.00 / 0.30 / 0.70</span>
                        {t(" Testnet proof.", " Testnet kanıtından ayrı.")}
                      </p>
                    </div>
                    <span className={`${s.wsGroupTag} ${s.wsGroupTagSim}`}>
                      {t("Local Simulation Only", "Yalnızca Yerel Simülasyon")}
                    </span>
                  </div>
                  <div className={s.wsGrid}>
                    {simulationRoutes.map((route) => (
                      <WorkspaceCard key={route.id} route={route} lang={lang} />
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* SECTION 01: PLAIN EXPLANATION */}
            <section id="intro" className={s.sec} aria-labelledby="intro-title">
              <div className={s.secHead}>
                <p className={s.kicker}>
                  {t("Plain English · 30 seconds", "Sade Anlatım · 30 saniye")}
                </p>
                <h2 id="intro-title" className={s.secTitle}>
                  {t(
                    "How scoped treasury delegation works",
                    "Sınırlı hazine yetkilendirmesi nasıl çalışır?",
                  )}
                </h2>
                <p className={s.secLede}>
                  {t(
                    "MissionVault enforces every spending boundary directly inside Soroban contract storage.",
                    "MissionVault her harcama sınırını doğrudan Soroban sözleşmesi içinde zorunlu kılar.",
                  )}
                </p>
              </div>

              <ol className={s.steps}>
                <li className={s.step}>
                  <div className={s.stepTop}>
                    <span className={s.stepIc}>
                      <LockCardIcon />
                    </span>
                    <span className={s.stepNo}>01</span>
                  </div>
                  <p className={s.stepTag}>{t("Owner Custody", "Sahip Saklaması")}</p>
                  <h3 className={s.stepHead}>
                    {t("Fund Vault & Approve Pairs", "Kasayı Fonla ve Çiftleri Onayla")}
                  </h3>
                  <p className={s.stepBody}>
                    {t(
                      `Owner locks ${fundedTotal} ${assetSymbol} and approves `,
                      `Sahip ${fundedTotal} ${assetSymbol} kilitler ve `,
                    )}
                    <span className={s.mono}>(worker, vendor)</span>
                    {t(" pairs — sole withdraw authority.", " çiftlerini onaylar.")}
                  </p>
                </li>

                <li className={s.step}>
                  <div className={s.stepTop}>
                    <span className={s.stepIc}>
                      <ShieldSplitIcon />
                    </span>
                    <span className={s.stepNo}>02</span>
                  </div>
                  <p className={s.stepTag}>
                    {t("Manager Allocation", "Yönetici Dağıtımı")}
                  </p>
                  <h3 className={s.stepHead}>
                    {t("Delegate Task Budgets", "Görev Bütçelerini Dağıt")}
                  </h3>
                  <p className={s.stepBody}>
                    {t(
                      `Manager allocates ${researchCap} Research & ${visionCap} Vision (0.30 reserve) with zero withdraw power.`,
                      `Yönetici ${researchCap} Araştırma ve ${visionCap} Görsel (0.30 rezerv) dağıtır; çekim yetkisi yoktur.`,
                    )}
                  </p>
                </li>

                <li className={s.step}>
                  <div className={s.stepTop}>
                    <span className={s.stepIc}>
                      <ReclaimIcon />
                    </span>
                    <span className={s.stepNo}>03</span>
                  </div>
                  <p className={s.stepTag}>
                    {t("Worker Execution & Close", "Ajan Ödemesi ve Kapanış")}
                  </p>
                  <h3 className={s.stepHead}>
                    {t(
                      "Pay Bounded Calls, Sweep Rest",
                      "Sınırlı Ödemeleri Yap, Kalanı İade Et",
                    )}
                  </h3>
                  <p className={s.stepBody}>
                    {t(
                      `Workers pay ${researchSpent} + ${visionSpent} ${assetSymbol}; bad calls fail (#15/#13) and `,
                      `Ajanlar ${researchSpent} + ${visionSpent} ${assetSymbol} öder; hatalı çağrılar (#15/#13) durur, `,
                    )}
                    <span className={s.mono}>close()</span>
                    {t(
                      ` returns ${refundedTotal} ${assetSymbol}.`,
                      ` ${refundedTotal} ${assetSymbol} iade eder.`,
                    )}
                  </p>
                </li>
              </ol>

              <div className={s.forBlock}>
                <h3 className={s.forTitle}>
                  {t(
                    "Built for every side of autonomous ops",
                    "Otonom operasyonların her tarafı için tasarlandı",
                  )}
                </h3>
                <ul className={s.forList}>
                  <li>
                    <b>{t("AI Engineering Teams", "AI Mühendislik Ekipleri")}</b>{" "}
                    {t(
                      "run isolated worker keys with zero treasury seed exposure.",
                      "hazine anahtarı paylaşmadan yalıtılmış ajan anahtarları kullanır.",
                    )}
                  </li>
                  <li>
                    <b>{t("Treasury Owners", "Hazine Sahipleri")}</b>{" "}
                    {t("keep instant ", "anında ")}
                    <span className={s.mono}>revoke_pair</span>
                    {t(" pause and one-click ", " durdurma ve tek tıkla ")}
                    <span className={s.mono}>close()</span>{" "}
                    {t("sweeps.", "iadesini elinde tutar.")}
                  </li>
                  <li>
                    <b>{t("API Vendors & Auditors", "API Tedarikçileri ve Denetçiler")}</b>{" "}
                    {t(
                      "verify direct SAC transfers and 32-byte invoice hashes on Stellar Expert.",
                      "doğrudan SAC transferlerini ve 32 baytlık fatura özetlerini doğrular.",
                    )}
                  </li>
                </ul>
              </div>

              <div className={s.glossaryLinkBar}>
                <Link className={s.tlink} href="/learn#glossary">
                  {t(
                    "Explore plain-language terms in the Learn & Guide glossary →",
                    "Tüm kavramları sade anlatımla Öğrenme Rehberi sözlüğünde inceleyin →",
                  )}
                </Link>
              </div>

              <p className={s.plainNote}>
                <InfoIcon />
                <span>
                  {t(
                    "Testnet-only verification & planning release (explicit Mainnet NO-GO). Static figures above reflect the verified Stellar Testnet MissionVault v2 run; use ",
                    "Yalnızca Testnet doğrulama ve planlama sürümüdür (Mainnet açıkça kapsam dışıdır). Yukarıdaki sabit rakamlar doğrulanmış Stellar Testnet MissionVault v2 kaydını yansıtır; canlı RPC durumu için ",
                  )}
                  <Link className={s.rcFootLink} href="/panel">
                    {t("Mission Control", "Kontrol Merkezi")}
                  </Link>
                  {t(" to check live RPC status or ", ", kural testleri için ")}
                  <Link className={s.rcFootLink} href="/sandbox">
                    {t("Policy Sandbox", "Kural Deneme Alanı")}
                  </Link>{" "}
                  /{" "}
                  <Link className={s.rcFootLink} href="/sandbox#policy-compare">
                    {t("Policy Compare", "Kural Karşılaştırma")}
                  </Link>
                  {t(" or run the local ", " veya yerel ")}
                  <Link className={s.rcFootLink} href="/checkout">
                    {t("Agent Checkout Demo", "Ajan Ödeme Akışı")}
                  </Link>
                  {t(".", " ekranını kullanabilirsiniz.")}
                </span>
              </p>
            </section>

            {/* SECTION 02: MEASURED ON TESTNET */}
            <section
              id="proof"
              className={`${s.sec} ${s.secProof}`}
              aria-labelledby="proof-title"
            >
              <div className={s.proofTop}>
                <div className={s.secHead}>
                  <p className={s.kicker}>
                    {t("On-chain evidence", "Zincir üstü kanıt")}
                  </p>
                  <h2 id="proof-title" className={s.secTitle}>
                    {t(
                      "Every cent verified on Stellar Testnet",
                      "Her kuruş Stellar Testnet üzerinde doğrulandı",
                    )}
                  </h2>
                  <p className={s.secLede}>
                    {t(
                      "Ledgers 6494323–6494335 · reproducible via live Soroban RPC.",
                      "Defterler 6494323–6494335 · canlı Soroban RPC ile doğrulanabilir.",
                    )}
                  </p>
                </div>
                <dl className={s.stats}>
                  <div>
                    <dt>
                      {fundedTotal} {assetSymbol}
                    </dt>
                    <dd>
                      {t(
                        "Funded & reconciled with zero untracked difference",
                        "Sıfır açık fark ile fonlandı ve mutabakat sağlandı",
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      {spentTotal} / {refundedTotal}
                    </dt>
                    <dd>
                      {t(
                        "Verified vendor spend vs. returned to company",
                        "Doğrulanmış tedarikçi ödemesi ve şirkete iade",
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      {confirmedTxs.length} {t("Txs", "İşlem")}
                    </dt>
                    <dd>
                      {t(
                        `Confirmed Testnet txs + ${contractSimRejectionCount} blocked simulations & ${localCliSignerFailureCount} local signer blocks`,
                        `Onaylı Testnet işlemi + ${contractSimRejectionCount} engellenen simülasyon ve ${localCliSignerFailureCount} yerel imza reddi`,
                      )}
                    </dd>
                  </div>
                </dl>
              </div>

              <ul
                className={s.tech}
                aria-label={t("Core architecture stack", "Temel mimari bileşenleri")}
              >
                <li>Stellar Soroban</li>
                <li>{t("Official Testnet USDC", "Resmi Testnet USDC")}</li>
                <li>{t("Approved Pair Allowlist", "Onaylı Eşleşme Listesi")}</li>
                <li>
                  {t("7-Decimal Integer Math", "7 Ondalıklı Tam Sayı Hesabı")}
                </li>
                <li>
                  {t("Fail-Closed Verifier", "Otomatik Güvenli Doğrulayıcı")}
                </li>
                <li>{t("Local Policy Engine", "Yerel Kural Motoru")}</li>
              </ul>

              <div className={s.proofList}>
                <h3>
                  {t(
                    "Verified Contract, Asset & Explorer Proofs",
                    "Doğrulanmış Sözleşme, Varlık ve Gezgin Kanıtları",
                  )}
                </h3>
                <ul>
                  {proofItems.map((item) => (
                    <li key={item.label}>
                      <span className={s.proofRowLabel}>
                        <span>{item.label}</span>
                        {item.tag ? (
                          <span className={s.proofAmtTag}>{item.tag}</span>
                        ) : null}
                      </span>
                      <a
                        className={s.mono}
                        href={item.href}
                        target="_blank"
                        rel="noreferrer"
                        title={item.full}
                      >
                        {item.value} ↗
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            {/* SECTION 03: GUARDRAILS & MONEY FLOW */}
            <section id="engines" className={s.sec} aria-labelledby="eng-title">
              <div className={s.secHead}>
                <p className={s.kicker}>{t("Architecture", "Mimari")}</p>
                <h2 id="eng-title" className={s.secTitle}>
                  {t("Three guardrails. One treasury", "Üç güvenlik katmanı. Tek hazine")}
                </h2>
                <p className={s.secLede}>
                  {t(
                    "Separate custody, delegation, and execution keys at the contract boundary.",
                    "Saklama, yetkilendirme ve ödeme anahtarlarını sözleşme sınırında ayırın.",
                  )}
                </p>
              </div>

              <ol className={s.engines}>
                <li className={s.eng}>
                  <span className={s.engTop}>
                    <span className={s.engIdx}>01</span>
                    <VaultIcon />
                  </span>
                  <h3>{t("Lock & Allowlist", "Kilitle ve Onayla")}</h3>
                  <p className={s.engHighlight}>
                    {t(
                      "Owner holds sole custody & pair control",
                      "Tek saklama ve çift kontrolü Sahipte",
                    )}
                  </p>
                  <p>
                    {t("Only Owner calls ", "Yalnızca Sahip ")}
                    <span className={s.mono}>approve_pair</span>,{" "}
                    <span className={s.mono}>fund</span>
                    {t(" & ", " ve ")}
                    <span className={s.mono}>close</span>
                    {t(".", " çağırır.")}
                  </p>
                  <Link className={s.tlink} href="/panel#tree">
                    {t("Inspect 3-tier tree →", "3 katmanlı ağacı incele →")}
                  </Link>
                </li>

                <li className={s.eng}>
                  <span className={s.engTop}>
                    <span className={s.engIdx}>02</span>
                    <ShieldSplitIcon />
                  </span>
                  <h3>{t("Enforce & Isolate", "Zorunlu Kıl ve Yalıt")}</h3>
                  <p className={s.engHighlight}>
                    {t(
                      "Contract checks caps, vendors & replay",
                      "Sözleşme limit, tedarikçi ve tekrarı denetler",
                    )}
                  </p>
                  <p>
                    {t(
                      "Direct RPC calls hit Soroban checks for cap (#15), vendor (#13), replay (#16), and expiry (#11).",
                      "Doğrudan RPC çağrıları limit (#15), tedarikçi (#13), tekrar (#16) ve süre (#11) denetimine takılır.",
                    )}
                  </p>
                  <Link className={s.tlink} href="/panel#denials">
                    {t("View blocked simulations →", "Engellenen simülasyonları gör →")}
                  </Link>
                </li>

                <li className={s.eng}>
                  <span className={s.engTop}>
                    <span className={s.engIdx}>03</span>
                    <ReceiptIcon />
                  </span>
                  <h3>{t("Plan & Simulate", "Planla ve Simüle Et")}</h3>
                  <p className={s.engHighlight}>
                    {t(
                      "Local integer preflight & manifest SDK",
                      "Yerel tam sayılı ön kontrol ve manifest SDK",
                    )}
                  </p>
                  <p>
                    {t(
                      "Stress-test spending rules locally and export unsigned Soroban manifests.",
                      "Harcama kurallarını yerelde test edin ve imzasız Soroban manifestleri dışa aktarın.",
                    )}
                  </p>
                  <Link className={s.tlink} href="/sandbox">
                    {t("Open Policy Sandbox →", "Kural Deneme Alanını Aç →")}
                  </Link>
                </li>
              </ol>

              <figure
                id="flow"
                ref={flowRef}
                className={`${s.flowCard} ${flowPlaying ? s.play : ""}`}
                aria-labelledby="flow-title"
              >
                <h3 id="flow-title" className={s.flowHead}>
                  {t(
                    "Recorded MissionVault v2 settlement & enforcement flow",
                    "Kayıtlı MissionVault v2 ödeme ve koruma akışı",
                  )}
                </h3>
                <ol className={s.mflow}>
                  <li
                    className={s.flStep}
                    style={cssVars({ "--lit-delay": "0ms", "--link-delay": "1000ms" })}
                  >
                    <div className={s.flNode}>
                      <span className={s.flIc}>
                        <CompanyIcon />
                      </span>
                      <span className={s.flTx}>
                        <b>{t("1. Company Owner", "1. Şirket Sahibi")}</b>
                        <span>
                          {t("Funds & approves pairs", "Kasayı fonlar ve eşleşmeleri onaylar")}
                        </span>
                        <span className={s.flVal}>
                          {fundedTotal} {assetSymbol}{" "}
                          {t("deposited", "yatırıldı")}
                        </span>
                      </span>
                    </div>
                    <span className={s.flLink} aria-hidden="true">
                      <i />
                    </span>
                  </li>

                  <li
                    className={s.flStep}
                    style={cssVars({ "--lit-delay": "2000ms", "--link-delay": "3000ms" })}
                  >
                    <div className={s.flNode}>
                      <span className={s.flIc}>
                        <VaultIcon />
                      </span>
                      <span className={s.flTx}>
                        <b>{t("2. MissionVault v2", "2. MissionVault v2 Kasası")}</b>
                        <span>
                          {t(
                            "Holds USDC escrow · 0.30 reserve",
                            "USDC emanetini tutar · 0.30 rezerv",
                          )}
                        </span>
                        <span className={s.flVal}>{shortAddress(contractId)}</span>
                      </span>
                    </div>
                    <span className={s.flLink} aria-hidden="true">
                      <i />
                    </span>
                  </li>

                  <li
                    className={s.flStep}
                    style={cssVars({ "--lit-delay": "4000ms", "--link-delay": "5000ms" })}
                  >
                    <div className={s.flNode}>
                      <span className={s.flIc}>
                        <LockCardIcon />
                      </span>
                      <span className={s.flTx}>
                        <b>
                          {t("3. Manager & Workers", "3. Yönetici ve Ajanlar")}
                        </b>
                        <span>
                          {t(
                            "Zero-withdraw scoped grants",
                            "Çekim yetkisiz sınırlı bütçeler",
                          )}
                        </span>
                        <span className={s.flVal}>
                          {t("Research", "Araştırma")} {researchCap} ·{" "}
                          {t("Vision", "Görsel")} {visionCap}
                        </span>
                      </span>
                    </div>
                    <span className={s.flLink} aria-hidden="true">
                      <i />
                    </span>
                  </li>

                  <li
                    className={s.flStep}
                    style={cssVars({ "--lit-delay": "6000ms" })}
                  >
                    <div className={s.flNode}>
                      <span className={s.flIc}>
                        <ReceiptIcon />
                      </span>
                      <span className={s.flTx}>
                        <b>{t("4. Approved Vendors", "4. Onaylı Tedarikçiler")}</b>
                        <span>
                          {t(
                            "Direct USDC invoice settlement",
                            "Doğrudan USDC fatura ödemesi",
                          )}
                        </span>
                        <span className={s.flVal}>
                          {t("Research", "Araştırma")} {researchSpent} ·{" "}
                          {t("Vision", "Görsel")} {visionSpent} {assetSymbol}
                        </span>
                      </span>
                    </div>
                  </li>
                </ol>

                <div className={s.flowOutcomes}>
                  <div className={`${s.flOutcome} ${s.flReclaim}`}>
                    <svg className={s.flRing} viewBox="0 0 32 32" aria-hidden="true">
                      <circle
                        cx="16"
                        cy="16"
                        r="11"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeDasharray="52 17"
                        strokeLinecap="round"
                      />
                      <path
                        d="M24.5 4.5l1.6 6.1-6.1-1.2"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <div className={s.flTx}>
                      <span className={s.flOutcomeBadge}>
                        {t("Step 2 → Step 1 · Reclaim", "Aşama 2 → 1 · Kapanış İadesi")}
                      </span>
                      <b>{t("Close Reclaim Sweep", "Kapanışta Kalan İade")}</b>
                      <span>
                        {t(
                          "The Owner's close() sweeps unused reserve and remaining task budgets back to the company.",
                          "Sahip close() çağırınca kullanılmayan rezerv ve kalan görev bütçeleri şirkete döner.",
                        )}
                      </span>
                      <span className={s.flVal}>
                        +{refundedTotal} {assetSymbol}{" "}
                        {t("returned to company", "şirkete iade edildi")}
                      </span>
                    </div>
                  </div>

                  <div
                    className={`${s.flOutcome} ${s.flDenyBranch}`}
                    style={cssVars({ "--lit-delay": "8000ms" })}
                  >
                    <span className={s.flBrakeIc} aria-hidden="true">
                      !
                    </span>
                    <div className={s.flTx}>
                      <span className={`${s.flOutcomeBadge} ${s.flOutcomeBadgeDeny}`}>
                        {t("Step 4 · Blocked", "Aşama 4 · Engellendi")}
                      </span>
                      <b>{t("Blocked Invalid Attempts", "Engellenen Hatalı Denemeler")}</b>
                      <span>
                        {t(
                          "Over-cap, wrong vendor, and unauthorized pair calls were rejected in simulation without touching funds.",
                          "Limit aşımı, yanlış tedarikçi ve yetkisiz eşleşme denemeleri fonlara dokunmadan simülasyonda reddedildi.",
                        )}
                      </span>
                      <span className={s.flVal}>
                        {t(
                          "#15 over-cap · #13 wrong vendor · #21 unauthorized pair",
                          "#15 limit aşımı · #13 yanlış tedarikçi · #21 yetkisiz eşleşme",
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                <div className={s.flowBar}>
                  <span className={s.mono}>
                    {formatAssetAmount(
                      BigInt(expectedAccounting.fundedStroops),
                      assetSymbol,
                    )}{" "}
                    {t("funded", "yatırıldı")} = {spentTotal}{" "}
                    {t("spent", "harcandı")} + {refundedTotal}{" "}
                    {t("refunded", "iade edildi")} ·{" "}
                    {t("Untracked difference: 0.00 USDC", "Kayıp / açık fark: 0.00 USDC")}
                  </span>
                  <span className={s.flowPulse}>
                    <i aria-hidden="true" />
                    {t("Verified on Testnet", "Testnet üzerinde doğrulandı")}
                  </span>
                </div>
                <p className={s.flowNote}>
                  {t(
                    "Historical figures verified independently across 11 Stellar Testnet transactions and official transfer events.",
                    "Geçmiş tutarlar, 11 Stellar Testnet işlemi ve resmi transfer olayları üzerinden bağımsız olarak doğrulandı.",
                  )}
                </p>
              </figure>
            </section>

            {/* SECTION 04: CONTROLS */}
            <section
              id="controls"
              className={`${s.sec} ${s.secSplit} ${s.secControls}`}
              aria-labelledby="ctl-title"
            >
              <div>
                <div className={s.secHead}>
                  <p className={s.kicker}>
                    {t("Contract security model", "Sözleşme güvenlik modeli")}
                  </p>
                  <h2 id="ctl-title" className={s.secTitle}>
                    {t(
                      "Authorization lives in Soroban, not in prompts",
                      "Harcama kuralları yapay zekâya değil, akıllı sözleşmeye emanet",
                    )}
                  </h2>
                  <p className={s.secLede}>
                    {t(
                      "MissionVault validates signers, approved pairs, spending caps, and invoice uniqueness on-chain.",
                      "MissionVault imzaları, onaylı eşleşmeleri, limitleri ve fatura tekilliğini zincir üzerinde denetler.",
                    )}
                  </p>
                </div>
                <ul className={s.liveTx}>
                  <li>
                    <span>{t("Frozen WASM SHA-256", "Sabit WASM Özeti")}</span>
                    <span className={s.mono} title={wasmHash}>
                      {wasmHash.slice(0, 14)}… ({wasmByteLength} B)
                    </span>
                  </li>
                  <li>
                    <span>
                      {t(
                        "Recorded Over-Cap Denial (#15)",
                        "Kayıtlı Limit Aşımı Reddi (#15)",
                      )}
                    </span>
                    <Link href="/panel#denials">
                      {t("Rejected during simulation →", "Simülasyonda reddedildi →")}
                    </Link>
                  </li>
                  <li>
                    <span>
                      {t(
                        "Recorded Unauthorized Pair Denial (#21)",
                        "Kayıtlı Yetkisiz Eşleşme Reddi (#21)",
                      )}
                    </span>
                    <Link href="/panel#denials">
                      {t("Rejected during simulation →", "Simülasyonda reddedildi →")}
                    </Link>
                  </li>
                </ul>
                <p className={s.links}>
                  <Link className={s.tlink} href="/panel">
                    {t("Live RPC Verifier →", "Canlı Doğrulama Ekranı →")}
                  </Link>
                  <Link className={s.tlink} href="/sandbox">
                    {t("Test Rules in Sandbox →", "Kuralları Deneme Alanında Test Et →")}
                  </Link>
                </p>
              </div>

              <ol className={s.points}>
                <li>
                  <span className={s.pointChip}>01</span>
                  <h3>{t("Owner Pair Allowlist", "Şirket Sahibi Onay Listesi")}</h3>
                  <p>
                    {t(
                      "Budgets bind to Owner-approved agent-vendor pairs; revoking pauses spend instantly.",
                      "Bütçeler onaylı ajan-tedarikçi eşleşmelerine bağlıdır; iptal harcamayı anında durdurur.",
                    )}
                  </p>
                </li>
                <li>
                  <span className={s.pointChip}>02</span>
                  <h3>{t("Zero-Withdraw Manager", "Çekim Yetkisiz Yönetici")}</h3>
                  <p>
                    {t(
                      "Manager allocates grants within reserve with zero withdraw or close rights.",
                      "Yönetici rezerv dahilinde bütçe dağıtır; çekim veya kasa kapatma yetkisi yoktur.",
                    )}
                  </p>
                </li>
                <li>
                  <span className={s.pointChip}>03</span>
                  <h3>
                    {t(
                      "Per-Tx Cap & Replay Lock",
                      "İşlem Limiti ve Mükerrer Koruması",
                    )}
                  </h3>
                  <p>
                    {t(
                      "Every payment enforces worker auth, per-tx caps, and unique invoice hashes.",
                      "Her ödeme ajan imzasını, işlem üst sınırını ve fatura tekilliğini zorunlu kılar.",
                    )}
                  </p>
                </li>
                <li>
                  <span className={s.pointChip}>04</span>
                  <h3>
                    {t("Fail-Closed Verification", "Otomatik Güvenli Doğrulama")}
                  </h3>
                  <p>
                    {t(
                      "Verifier checks txs, events, WASM hash, and balance invariants end-to-end.",
                      "Doğrulayıcı işlemleri, transfer olaylarını ve bakiye denkliğini uçtan uca denetler.",
                    )}
                  </p>
                </li>
              </ol>
            </section>

            {/* SECTION 05: WHY STELLAR SOROBAN */}
            <section id="stellar" className={s.sec} aria-labelledby="stellar-title">
              <div className={s.secHead}>
                <p className={s.kicker}>Stellar Testnet · Soroban + USDC</p>
                <h2 id="stellar-title" className={s.secTitle}>
                  {t(
                    "Why AI budgets fit Stellar Soroban",
                    "AI bütçeleri için neden Stellar Soroban?",
                  )}
                </h2>
              </div>

              <ul className={s.pillars}>
                <li>
                  <h3>
                    {t(
                      "~5s Deterministic Finality",
                      "~5 Saniyede Kesinleşen İşlemler",
                    )}
                  </h3>
                  <p>
                    {t(
                      "Payments, pair pauses, and close sweeps settle in seconds (ledgers 6494323–6494335).",
                      "Ödemeler, iptaller ve iadeler saniyeler içinde kesinleşir (defter 6494323–6494335).",
                    )}
                  </p>
                </li>
                <li>
                  <h3>
                    {t(
                      "Native 7-Decimal USDC Math",
                      "7 Ondalıklı Doğal USDC Hesabı",
                    )}
                  </h3>
                  <p>
                    {t(
                      "Official Stellar USDC SAC uses exact integer units with zero rounding error.",
                      "Resmi Stellar USDC SAC, sıfır yuvarlama hatasıyla tam sayı birimlerde çalışır.",
                    )}
                  </p>
                </li>
                <li>
                  <h3>
                    {t(
                      "Pre-Submit Simulation Guard",
                      "Gönderim Öncesi Simülasyon Koruması",
                    )}
                  </h3>
                  <p>
                    {t(
                      "Soroban preflight blocks over-cap (#15) and wrong-vendor (#13) calls before fees.",
                      "Soroban ön simülasyonu limit aşımı (#15) ve yanlış tedarikçiyi (#13) önceden durdurur.",
                    )}
                  </p>
                </li>
                <li>
                  <h3>
                    {t(
                      "Clear Role & Signer Separation",
                      "Net Rol ve İmza Ayrımı",
                    )}
                  </h3>
                  <p>
                    {t(
                      "Contract-level auth binds every action to Owner, Manager, or Agent signers.",
                      "Sözleşme düzeyindeki doğrulama her işlemi Sahip, Yönetici veya Ajan kimliğine bağlar.",
                    )}
                  </p>
                </li>
              </ul>

              <p className={s.links}>
                <Link className={s.tlink} href="/panel">
                  {t(
                    "Open live verification dashboard →",
                    "Canlı doğrulama panelini aç →",
                  )}
                </Link>
                <a
                  className={s.tlink}
                  href={`${explorerBase}/contract/${contractId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t(
                    "View MissionVault v2 on Stellar Expert ↗",
                    "MissionVault v2 sözleşmesini Stellar Expert'te gör ↗",
                  )}
                </a>
              </p>
            </section>

            {/* SECTION 06: DEVELOPERS & AUDITORS */}
            <section
              id="dev"
              className={`${s.sec} ${s.secDev}`}
              aria-labelledby="dev-title"
            >
              <div className={s.devHeader}>
                <div className={s.secHead}>
                  <p className={s.kicker}>
                    {t("Developers & auditors", "Geliştiriciler ve denetçiler")}
                  </p>
                  <h2 id="dev-title" className={s.secTitle}>
                    {t(
                      "Reproduce every claim locally in one command",
                      "Her iddiayı yerelde tek komutla yeniden doğrulayın",
                    )}
                  </h2>
                  <p className={s.secLede}>
                    {t(
                      "Run the independent Soroban verifier or plan unsigned CLI calls with zero private keys.",
                      "Bağımsız Soroban doğrulayıcıyı çalıştırın veya sıfır anahtarla imzasız CLI çağrıları planlayın.",
                    )}
                  </p>
                </div>
                <p className={s.links}>
                  <Link className={s.tlink} href="/panel">
                    {t("Open Mission Control →", "Kontrol Merkezini Aç →")}
                  </Link>
                  <a
                    className={s.tlink}
                    href={BRAND.repoUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("GitHub Repository ↗", "GitHub Deposu ↗")}
                  </a>
                </p>
              </div>

              <details className={s.devDetails}>
                <summary className={s.devSummary}>
                  <span className={s.glossTitle}>
                    {t(
                      "Developer Evidence & Local CLI Verification",
                      "Geliştirici Kanıtları ve Yerel CLI Doğrulama",
                    )}
                  </span>
                  <span className={s.glossHint}>
                    {t(
                      "CLI commands, contract ID & WASM SHA-256",
                      "CLI komutları, sözleşme kimliği ve WASM özeti",
                    )}
                  </span>
                  <i className={s.chev} aria-hidden="true" />
                </summary>
                <figure className={s.devCode}>
                  <figcaption>
                    {t(
                      "Independent RPC verification & unsigned SDK planner (zero signing keys)",
                      "Bağımsız RPC doğrulama ve imzasız SDK planlayıcı (sıfır imzalama anahtarı)",
                    )}
                  </figcaption>
                  <pre tabIndex={0}>
                    <code>{devSnippet}</code>
                  </pre>
                </figure>
              </details>
            </section>

            {/* SECTION 07: FINAL CALL TO ACTION */}
            <section
              id="start"
              className={`${s.sec} ${s.secEnd}`}
              aria-labelledby="end-title"
            >
              <div className={s.end}>
                <div>
                  <h2 id="end-title">
                    {t(
                      "Inspect live proof or test your own policy",
                      "Canlı kanıtı inceleyin veya kendi kuralınızı test edin",
                    )}
                  </h2>
                  <p>
                    {t(
                      "Verify the 11 Testnet transactions against live RPC, or test custom rules locally.",
                      "11 Testnet işlemini canlı RPC ile doğrulayın veya kendi kurallarınızı yerelde test edin.",
                    )}
                  </p>
                </div>
                <div className={s.cta}>
                  <Link className={`${s.btn} ${s.btnLime}`} href="/panel">
                    {t("Open Mission Control", "Kontrol Merkezini Aç")}
                  </Link>
                  <Link className={`${s.btn} ${s.btnOnInk}`} href="/treasury">
                    {t("Treasury & DeFi", "Hazine Planı")}
                  </Link>
                  <Link className={`${s.btn} ${s.btnOnInk}`} href="/sandbox">
                    {t("Policy Sandbox", "Kural Deneme Alanı")}
                  </Link>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      <footer className={s.foot}>
        <div className={s.footMeta}>
          <p>
            <strong>
              {t(
                "Strictly Read-Only & Testnet-Only Release:",
                "Yalnızca Salt Okunur ve Testnet Sürümü:",
              )}
            </strong>{" "}
            {t(
              "Zero private keys, zero server signers, and explicit Mainnet NO-GO. Built on Stellar Soroban MissionVault v2 with ",
              "Özel anahtar yoktur, sunucu imzalayıcısı yoktur ve Mainnet açıkça kapsam dışıdır. Stellar Soroban MissionVault v2 üzerinde ",
            )}
            <span className={s.mono}>require_auth()</span>
            {t(
              ", Owner pair allowlists, and integer 7-decimal USDC SAC transfers.",
              ", Sahip çift onay listesi ve tam sayılı 7 ondalıklı USDC SAC transferleriyle geliştirildi.",
            )}
          </p>
        </div>
        <nav
          className={s.footNav}
          aria-label={t("Footer navigation", "Alt bilgi menüsü")}
        >
          <div className={s.footGroup}>
            <span className={s.footLabel}>
              {t("Operations", "Operasyonlar")}
            </span>
            <div className={s.footLinks}>
              {operationRoutes.map((route) => {
                const loc = getLocalizedRoute(route, lang);
                return (
                  <Link
                    key={route.id}
                    className={`${s.btn} ${s.btnLine} ${s.btnSm}`}
                    href={route.href}
                  >
                    {loc.label}
                  </Link>
                );
              })}
            </div>
          </div>
          <div className={s.footGroup}>
            <span className={s.footLabel}>
              {t("Simulators, Guide & Code", "Simülatörler, Rehber ve Kod")}
            </span>
            <div className={s.footLinks}>
              {learnRoutes.map((route) => {
                const loc = getLocalizedRoute(route, lang);
                return (
                  <Link
                    key={route.id}
                    className={`${s.btn} ${s.btnLine} ${s.btnSm}`}
                    href={route.href}
                  >
                    {loc.label}
                  </Link>
                );
              })}
              {simulationRoutes.map((route) => {
                const loc = getLocalizedRoute(route, lang);
                return (
                  <Link
                    key={route.id}
                    className={`${s.btn} ${s.btnLine} ${s.btnSm}`}
                    href={route.href}
                  >
                    {loc.label}
                  </Link>
                );
              })}
              <a
                className={`${s.btn} ${s.btnInk} ${s.btnSm}`}
                href={BRAND.repoUrl}
                target="_blank"
                rel="noreferrer"
              >
                GitHub ↗
              </a>
            </div>
          </div>
        </nav>
      </footer>
    </div>
  );
}
