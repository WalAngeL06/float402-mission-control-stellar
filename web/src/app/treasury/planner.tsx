"use client";

import { MissionShell } from "@/components/mission-shell";
import { useMemo, useRef, useState } from "react";
import { missionBudget, readPlanInputs, type Inputs } from "@/lib/sandbox/treasury";
import {
  forecastCashFlow,
  parseForecastError,
  type ForecastResult,
  type ReceivableItem,
  type ScenarioResult,
} from "@/lib/sandbox/forecast";
import {
  importReconcileReport,
  type ReconcileImportSummary,
} from "@/lib/sandbox/reconcile-import";
import {
  answerForecastQuestion,
  askFinanceAssistant,
  buildDeterministicBrief,
  testLocalAiConnection,
  type AiAssistantReply,
  type AuditFactSheet,
  type LocalAiConnectionResult,
  type LocalAiProvider,
} from "@/lib/sandbox/finance-ai";
import { formatStroopsToDecimal } from "@/lib/sandbox/policy-engine.mjs";
import { localizeFormattedNumber, normalizeAmountInput, type Lang } from "@/lib/i18n";
import { useUiPreferences } from "@/lib/ui-preferences";
import DefiGuardPanel from "./defi-guard";
import s from "./planner.module.css";

const SAMPLE_INPUTS: Inputs = {
  cash: "50000",
  agents: "5000",
  payroll: "20000",
  invoice: "10000",
  buffer: "5000",
  shock: "8000",
  rate: "4",
  fee: "5",
  discount: "1",
};

const FIELDS: Record<keyof Inputs, { en: string; tr: string }> = {
  cash: { en: "Available company USDC", tr: "Mevcut şirket USDC bakiyesi" },
  agents: { en: "New agent budget", tr: "Yeni ajan bütçesi" },
  payroll: { en: "Payroll · day 14", tr: "Maaşlar · 14. gün" },
  invoice: { en: "Invoice · day 30", tr: "Fatura · 30. gün" },
  buffer: { en: "Cash buffer", tr: "Nakit tamponu" },
  shock: { en: "Extra bill · day 7", tr: "Ek fatura · 7. gün" },
  rate: { en: "Annual rate (%)", tr: "Yıllık oran (%)" },
  fee: { en: "Upfront fee", tr: "Peşin ücret" },
  discount: { en: "Pay today discount (%)", tr: "Bugün ödeme indirimi (%)" },
};

const TIMELINE_LABEL_TR: Record<string, string> = {
  "Unconfirmed invoice reserve": "Doğrulanmamış fatura rezervi",
  "Agent budget": "Ajan bütçesi",
  "Unexpected bill": "Beklenmedik fatura",
  Payroll: "Maaş ödemesi",
  "Supplier invoice": "Tedarikçi faturası",
};

const QUESTION_CHIPS: Record<
  Lang,
  Array<{ label: string; prompt: string }>
> = {
  en: [
    {
      label: "Safe cap?",
      prompt: "How much USDC can we safely deploy over the next 30 days?",
    },
    {
      label: "DeFi vs 1% discount?",
      prompt: "Compare 30-day DeFi yield against the 1% early-payment discount.",
    },
    {
      label: "Any shortfall?",
      prompt: "Is there any Day-30 shortfall or unexpected bill shock gap?",
    },
  ],
  tr: [
    {
      label: "Güvenli limit?",
      prompt: "Önümüzdeki 30 günde ne kadar USDC güvenle değerlendirilebilir?",
    },
    {
      label: "DeFi mi indirim mi?",
      prompt: "30 günlük DeFi getirisi ile %1 erken ödeme indirimini karşılaştır.",
    },
    {
      label: "Ödeme açığı var mı?",
      prompt: "30. günde ödeme açığı veya beklenmedik fatura şoku riski var mı?",
    },
  ],
};

type UnifiedAiReply = {
  source: "instant" | "gemini" | "ollama" | "openai-compatible";
  headline: string;
  points: string[];
  citedNumbers: string[];
  verifiedCount: number;
  recommendation?: AiAssistantReply["recommendation"];
  modelLabel?: string;
};

type ReceivableDraft = {
  id: string;
  label: string;
  day: string;
  amount: string;
};

function fmtAmount(n: bigint, lang: Lang): string {
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const [whole, frac] = formatStroopsToDecimal(abs).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return localizeFormattedNumber(`${neg ? "−" : ""}${grouped}.${frac}`, lang);
}

function explainPlanError(message: string | null, lang: Lang): string {
  const tr = lang === "tr";
  const parsed = message ? parseForecastError(message) : null;
  if (!parsed) {
    return tr
      ? "Tüm alanları kontrol edin. En fazla 12 basamak ve 7 ondalıklı 0 veya pozitif tutarlar girin. Oranlar 2 ondalıklı 0–100 aralığında olmalıdır."
      : "Check all fields. Use 0 or positive amounts up to 12 digits with 7 decimals. Rates accept 0–100 with 2 decimals.";
  }
  const name =
    parsed.row !== null
      ? tr
        ? `Tahsilat ${parsed.row + 1}`
        : `Receivable ${parsed.row + 1}`
      : (FIELDS[parsed.field as keyof Inputs]?.[lang] ?? parsed.field);
  const help = {
    amount: tr
      ? "0 veya pozitif bir tutar girin (en fazla 12 basamak ve 7 ondalık)."
      : "enter 0 or a positive amount (up to 12 digits and 7 decimals).",
    percent: tr
      ? "0 ile 100 arasında, en fazla iki ondalıklı bir yüzde girin."
      : "enter a percentage from 0 to 100 with up to two decimals.",
    day: tr ? "1 ile 30 arasında bir gün girin." : "enter a day from 1 to 30.",
    label: tr ? "en fazla 80 karakterlik bir açıklama girin." : "enter a label up to 80 characters.",
  }[parsed.kind];
  return `${name}: ${help}`;
}

function fmtFact(n: bigint): string {
  const raw = formatStroopsToDecimal(n);
  if (!raw.includes(".")) return raw;
  return raw.replace(/\.?0+$/, "");
}

function parseReceivableDrafts(drafts: ReceivableDraft[], lang: Lang): ReceivableItem[] {
  return drafts.map((d) => ({
    id: d.id,
    label: d.label,
    day: /^\d+$/.test(d.day.trim()) ? Number(d.day.trim()) : Number.NaN,
    amount: normalizeAmountInput(d.amount, lang),
  }));
}

function buildFactSheet(
  x: Inputs,
  plan: ForecastResult,
  reconcile: ReconcileImportSummary | null,
  receivablesCount: number,
): AuditFactSheet {
  return {
    cashUsdc: fmtFact(plan.cash),
    agentBudgetUsdc: x.agents.trim(),
    payrollUsdc: x.payroll.trim(),
    supplierInvoiceUsdc: x.invoice.trim(),
    reconcileSettledUsdc: fmtFact(reconcile?.settledStroops ?? 0n),
    reconcileSettledCount: reconcile?.settledCount ?? 0,
    reconcileReservedDay0Usdc: fmtFact(plan.reconcileReserve),
    reconcileReservedCount: reconcile?.reservedCount ?? 0,
    bufferUsdc: fmtFact(plan.buffer),
    shockUsdc: x.shock.trim(),
    feeUsdc: x.fee.trim(),
    ratePct: x.rate.trim(),
    discountPct: x.discount.trim(),
    expectedReceivablesUsdc: fmtFact(plan.withReceivables.totalInflows),
    receivablesCount,
    safeDeployableUsdc: fmtFact(plan.safeDeployable),
    zeroInflowCeilingUsdc: fmtFact(plan.zeroInflow.ceiling),
    zeroInflowFirstMissDay: plan.zeroInflow.firstMiss,
    zeroInflowGapUsdc: fmtFact(plan.zeroInflow.gap),
    withReceivablesDeployableUsdc: fmtFact(plan.withReceivables.adjusted),
    withReceivablesGapUsdc: fmtFact(plan.withReceivables.gap),
    safeNetYieldUsdc: fmtFact(plan.zeroInflow.adjustedNet),
    earlyPayDiscountSavingUsdc: fmtFact(plan.saving),
    warnings: reconcile?.warnings ?? [],
  };
}

function scenarioStatusLabel(sc: ScenarioResult, lang: Lang): string {
  const fmt = (n: bigint) => fmtAmount(n, lang);
  if (lang === "tr") {
    if (sc.unavoidable > 0n) {
      return `Kaçınılmaz nakit açığı: ${fmt(sc.unavoidable)} USDC`;
    }
    if (sc.reserveGap > 0n) {
      return `Tamamını likit tut · tampon ${fmt(sc.reserveGap)} USDC eksik`;
    }
    if (sc.firstMiss !== null) {
      return `İlk tavanda aksama: Gün ${sc.firstMiss} (açık ${fmt(sc.gap)} USDC)`;
    }
    return "Tüm planlı yükümlülükler ve tampon karşılandı";
  }
  if (sc.unavoidable > 0n) {
    return `Unavoidable cash shortfall: ${fmt(sc.unavoidable)} USDC`;
  }
  if (sc.reserveGap > 0n) {
    return `Keep all liquid · buffer short by ${fmt(sc.reserveGap)} USDC`;
  }
  if (sc.firstMiss !== null) {
    return `First miss at initial ceiling: Day ${sc.firstMiss} (gap ${fmt(sc.gap)} USDC)`;
  }
  return "All scheduled obligations & buffer covered";
}

function recommendationBadge(rec: AiAssistantReply["recommendation"], lang: Lang): string {
  if (lang === "tr") {
    if (rec === "keep_liquid") return "Likit tut";
    if (rec === "consider_early_discount") return "Erken indirimi değerlendir";
    return "Limitli değerlendir";
  }
  if (rec === "keep_liquid") return "Keep liquid";
  if (rec === "consider_early_discount") return "Consider early discount";
  return "Deploy capped";
}

export default function Planner(ids: { contractId: string; assetContractId: string }) {
  const { lang, t } = useUiPreferences();
  const fmt = (n: bigint) => fmtAmount(n, lang);
  const [x, setX] = useState<Inputs>(SAMPLE_INPUTS);
  const [source, setSource] = useState<"manual" | "reading" | "invalid" | "imported">("manual");
  const amounts = useMemo(() => readPlanInputs(x, lang, source === "imported"), [x, lang, source]);

  const [reconcileState, setReconcileState] = useState<"none" | "reading" | "invalid" | "imported">(
    "none",
  );
  const [reconcileSummary, setReconcileSummary] = useState<ReconcileImportSummary | null>(null);
  const [reconcileError, setReconcileError] = useState<string | null>(null);

  const [receivables, setReceivables] = useState<ReceivableDraft[]>([]);
  const nextReceivableIdRef = useRef(1);

  const [workspaceTab, setWorkspaceTab] = useState<"plan" | "imports" | "defi">("plan");
  const [timelineTab, setTimelineTab] = useState<"zero" | "receivables">("zero");

  const defaultQuestion = QUESTION_CHIPS[lang][0].prompt;
  const [customQuestion, setCustomQuestion] = useState<string | null>(null);
  const question = customQuestion ?? defaultQuestion;
  const [aiLoading, setAiLoading] = useState(false);
  const [aiReply, setAiReply] = useState<{
    seq: number;
    snapshot: string;
    data: UnifiedAiReply;
  } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [useLocalOllama, setUseLocalOllama] = useState(false);
  const [localProvider, setLocalProvider] = useState<LocalAiProvider>("ollama");
  const [localPort, setLocalPort] = useState("11434");
  const [localModel, setLocalModel] = useState("qwen3.5:9b");
  const [testingLocalAi, setTestingLocalAi] = useState(false);
  const [localTestResult, setLocalTestResult] = useState<LocalAiConnectionResult | null>(null);
  const [ollamaNote, setOllamaNote] = useState<string | null>(null);
  const aiReqRef = useRef(0);

  function invalidateAi() {
    aiReqRef.current += 1;
    setAiLoading(false);
    setAiReply(null);
    setAiError(null);
    setOllamaNote(null);
  }

  function parseLocalPortInput(): number {
    const trimmed = localPort.trim();
    if (!/^\d+$/.test(trimmed)) return Number.NaN;
    return Number(trimmed);
  }

  async function handleTestLocalAi() {
    setTestingLocalAi(true);
    setLocalTestResult(null);
    const result = await testLocalAiConnection({
      provider: localProvider,
      port: parseLocalPortInput(),
      model: localModel.trim() || undefined,
    });
    setLocalTestResult(result);
    setTestingLocalAi(false);
  }

  async function readSandboxManifest(file: File) {
    setSource("reading");
    invalidateAi();
    try {
      if (file.size > 256 * 1024) throw new Error();
      const agents = missionBudget(JSON.parse(await file.text()), ids);
      setX((prev) => ({ ...prev, agents }));
      setSource("imported");
    } catch {
      setSource("invalid");
    }
  }

  async function readReconcileFile(file: File) {
    setReconcileState("reading");
    setReconcileError(null);
    invalidateAi();
    try {
      if (file.size > 256 * 1024) {
        throw new Error(
          t(
            "Reconciliation report exceeds the 256 KB limit.",
            "Mutabakat raporu 256 KB sınırını aşıyor.",
          ),
        );
      }
      const parsed: unknown = JSON.parse(await file.text());
      const summary = importReconcileReport(parsed, ids);
      setReconcileSummary(summary);
      setReconcileState("imported");
    } catch (err) {
      setReconcileSummary(null);
      setReconcileState("invalid");
      setReconcileError(
        err instanceof Error && err.message
          ? err.message
          : t(
              "Invalid Payment Review JSON. Export a verified Float402 Testnet report up to 256 KB.",
              "Geçersiz Fatura İnceleme JSON dosyası. En fazla 256 KB boyutunda doğrulanmış bir Float402 Testnet raporu yükleyin.",
            ),
      );
    }
  }

  function addReceivable(preset?: { label: string; day: string; amount: string }) {
    const id = `rec-${nextReceivableIdRef.current++}`;
    setReceivables((prev) => [
      ...prev,
      {
        id,
        label: preset?.label ?? t("Client invoice", "Müşteri faturası"),
        day: preset?.day ?? "10",
        amount: preset?.amount ?? "10000",
      },
    ]);
    setTimelineTab("receivables");
    invalidateAi();
  }

  function updateReceivable(id: string, patch: Partial<ReceivableDraft>) {
    setReceivables((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    invalidateAi();
  }

  function removeReceivable(id: string) {
    setReceivables((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (next.length === 0) setTimelineTab("zero");
      return next;
    });
    invalidateAi();
  }

  function resetAll() {
    setX(SAMPLE_INPUTS);
    setSource("manual");
    setReconcileState("none");
    setReconcileSummary(null);
    setReconcileError(null);
    setReceivables([]);
    setTimelineTab("zero");
    setCustomQuestion(null);
    invalidateAi();
  }

  const planResult = useMemo<{ plan: ForecastResult | null; error: string | null }>(() => {
    try {
      const parsedReceivables = parseReceivableDrafts(receivables, lang);
      const plan = forecastCashFlow({
        ...amounts,
        reconcileImmediateStroops: reconcileSummary?.reservedStroops ?? 0n,
        receivables: parsedReceivables,
      });
      return { plan, error: null };
    } catch (err) {
      return {
        plan: null,
        error:
          err instanceof Error && err.message
            ? err.message
            : "Invalid plan inputs.",
      };
    }
  }, [amounts, lang, reconcileSummary, receivables]);

  const plan = planResult.plan;
  const fieldError = planResult.error ? parseForecastError(planResult.error) : null;
  const blocked =
    source === "invalid" ||
    source === "reading" ||
    reconcileState === "invalid" ||
    reconcileState === "reading";

  const factSheet = useMemo(() => {
    if (!plan) return null;
    return buildFactSheet(amounts, plan, reconcileSummary, receivables.length);
  }, [amounts, plan, reconcileSummary, receivables.length]);

  const factSnapshot = useMemo(() => (factSheet ? JSON.stringify(factSheet) : ""), [factSheet]);

  const deterministicBrief = useMemo(() => {
    if (!factSheet) return null;
    return buildDeterministicBrief(factSheet, lang);
  }, [factSheet, lang]);

  async function handleAskAi(overrideQuestion?: string) {
    if (!factSheet || blocked) return;
    const activeQuestion = (overrideQuestion ?? question).trim();
    if (!activeQuestion) return;

    const reqId = ++aiReqRef.current;
    const snapshotAtCall = factSnapshot;
    const startedAt = Date.now();
    setAiLoading(true);
    setAiReply(null);
    setAiError(null);
    setOllamaNote(null);

    const instant = answerForecastQuestion(activeQuestion, factSheet, lang);
    if (instant.blockedSecret) {
      setAiLoading(false);
      setAiReply(null);
      setAiError(instant.points[0] ?? instant.headline);
      return;
    }

    async function settleInstantFeel() {
      const elapsed = Date.now() - startedAt;
      if (elapsed < 240) {
        await new Promise((resolve) => setTimeout(resolve, 240 - elapsed));
      }
    }

    try {
      if (useLocalOllama) {
        const parsedPort = parseLocalPortInput();
        const defaultModel =
          localProvider === "openai-compatible" ? "local-model" : "qwen3.5:9b";
        const activeModel = localModel.trim() || defaultModel;
        try {
          const reply = await askFinanceAssistant(activeQuestion, factSheet, {
            provider: localProvider,
            port: parsedPort,
            model: activeModel,
            allowPublicPage: true,
          });
          if (aiReqRef.current !== reqId) return;
          setAiReply({
            seq: reqId,
            snapshot: snapshotAtCall,
            data: {
              source: localProvider,
              headline: reply.answer,
              points: reply.risks,
              citedNumbers: reply.citedNumbers,
              verifiedCount: reply.citedNumbers.length,
              recommendation: reply.recommendation,
              modelLabel: reply.model,
            },
          });
          return;
        } catch {
          if (aiReqRef.current !== reqId) return;
          const portLabel = Number.isInteger(parsedPort)
            ? String(parsedPort)
            : localPort.trim() || "—";
          setOllamaNote(
            t(
              `Local AI (127.0.0.1:${portLabel}) was unreachable — fell back automatically.`,
              `Yerel AI (127.0.0.1:${portLabel}) erişilemedi — otomatik yedek motora geçildi.`,
            ),
          );
        }
      }

      try {
        const res = await fetch("/api/treasury/ai-brief", {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question: activeQuestion,
            snapshot: factSheet,
            lang,
          }),
        });
        if (aiReqRef.current !== reqId) return;
        if (res.ok) {
          const payload = (await res.json()) as {
            mode?: string;
            answer?: {
              headline?: string;
              points?: string[];
              citedNumbers?: string[];
              verifiedCount?: number;
            } | null;
          };
          if (
            payload.mode === "gemini" &&
            payload.answer &&
            typeof payload.answer.headline === "string" &&
            Array.isArray(payload.answer.points)
          ) {
            setAiReply({
              seq: reqId,
              snapshot: snapshotAtCall,
              data: {
                source: "gemini",
                headline: payload.answer.headline,
                points: payload.answer.points,
                citedNumbers: payload.answer.citedNumbers ?? [],
                verifiedCount: payload.answer.verifiedCount ?? 0,
              },
            });
            return;
          }
        }
      } catch {
        // Silently fall through to the built-in zero-setup Instant Engine.
      }

      await settleInstantFeel();
      if (aiReqRef.current !== reqId) return;
      setAiReply({
        seq: reqId,
        snapshot: snapshotAtCall,
        data: {
          source: "instant",
          headline: instant.headline,
          points: instant.points,
          citedNumbers: instant.citedNumbers,
          verifiedCount: instant.verifiedCount,
        },
      });
    } finally {
      if (aiReqRef.current === reqId) {
        setAiLoading(false);
      }
    }
  }

  const activeAiReply = aiReply && aiReply.snapshot === factSnapshot ? aiReply.data : null;
  const activeScenario =
    plan && timelineTab === "receivables" ? plan.withReceivables : plan?.zeroInflow ?? null;
  const extraShock = plan
    ? plan.zeroInflow.rows
        .filter((r) => r.label === "Unexpected bill")
        .reduce((acc, r) => acc + r.amount, 0n)
    : 0n;

  return (
    <>
      <MissionShell active="treasury" />
      <main className={s.wrap}>
        <div className={s.intro}>
          <span className={s.statusTag}>
            {t(
              "LOCAL SIMULATION + LIVE POOL RPC · USDC",
              "YEREL SİMÜLASYON + CANLI HAVUZ RPC · USDC",
            )}
          </span>
          <h1>{t("Can we still pay on time?", "Ödemeleri zamanında yapabilir miyiz?")}</h1>
          <p>
            {t(
              "Stress-test 30 days of company bills, payroll, and AI agent budgets with all DeFi withdrawals frozen. Import verified Payment Review reports, compare zero-inflow vs expected receivables, and audit locally. No wallet access or transfers.",
              "Tüm DeFi çekimleri dondurulmuşken 30 günlük şirket faturalarını, maaşları ve AI ajan bütçelerini stres testinden geçirin. Doğrulanmış Fatura İnceleme raporlarını içe aktarın, girişsiz senaryo ile beklenen tahsilatları karşılaştırın ve yerelde denetleyin. Cüzdan erişimi veya transfer yoktur.",
            )}
          </p>
        </div>

        <div aria-live="polite" className={s.heroWrap}>
          {blocked ? (
            <section className={s.card} data-testid="results-paused">
              <p role="alert">
                {t(
                  "Results paused until all imported Sandbox mission and Payment Review files pass validation.",
                  "İçe aktarılan tüm Kural Deneme Alanı görev ve Fatura İnceleme dosyaları doğrulamadan geçene kadar sonuçlar duraklatıldı.",
                )}
              </p>
            </section>
          ) : !plan || !factSheet || !deterministicBrief ? (
            <section className={s.card}>
              <p role="alert">
                {explainPlanError(planResult.error, lang)}
              </p>
            </section>
          ) : (
            <section className={s.hero} data-testid="safe-hero">
              <span>
                {t(
                  "SAFE DEPLOYABLE USDC · ZERO-INFLOW STRESS",
                  "GÜVENLE DEĞERLENDİRİLEBİLİR USDC · GİRİŞSİZ STRES SENARYOSU",
                )}
              </span>
              <h2 data-testid="safe-deployable-value">{fmt(plan.safeDeployable)} USDC</h2>
              <p>
                {plan.zeroInflow.unavoidable > 0n
                  ? t(
                      `Even with zero placement, scheduled bills exceed cash by ${fmt(plan.zeroInflow.unavoidable)} USDC.`,
                      `Hiç değerlendirme yapılmasa bile planlı faturalar nakdi ${fmt(plan.zeroInflow.unavoidable)} USDC aşıyor.`,
                    )
                  : plan.zeroInflow.reserveGap > 0n
                    ? t(
                        `Keep all funds liquid. Buffer shortfall of ${fmt(plan.zeroInflow.reserveGap)} USDC under shock.`,
                        `Tüm fonları likit tutun. Şok altında nakit tamponunda ${fmt(plan.zeroInflow.reserveGap)} USDC açık oluşuyor.`,
                      )
                    : plan.zeroInflow.firstMiss === null
                      ? t(
                          `All scheduled bills and buffer clear even with zero inflows and frozen DeFi withdrawals. Pre-shock ceiling: ${fmt(plan.zeroInflow.ceiling)} USDC.`,
                          `Sıfır giriş ve dondurulmuş DeFi çekimleri altında bile tüm planlı faturalar ve tampon karşılanır. Şok öncesi tavan: ${fmt(plan.zeroInflow.ceiling)} USDC.`,
                        )
                      : t(
                          `At the pre-shock ceiling (${fmt(plan.zeroInflow.ceiling)} USDC), the extra bill triggers a Day-${plan.zeroInflow.firstMiss} miss (short by ${fmt(plan.zeroInflow.gap)} USDC). Capping placement at ${fmt(plan.safeDeployable)} USDC keeps every obligation and buffer intact.`,
                          `Şok öncesi tavanda (${fmt(plan.zeroInflow.ceiling)} USDC), ek fatura ${plan.zeroInflow.firstMiss}. günde ödeme aksamasına yol açar (${fmt(plan.zeroInflow.gap)} USDC açık). Değerlendirmeyi ${fmt(plan.safeDeployable)} USDC ile sınırlamak tüm yükümlülükleri ve nakit tamponunu korur.`,
                        )}
              </p>
              <div className={s.bar} aria-hidden="true">
                {[
                  { kind: "committed", n: plan.committed },
                  ...(extraShock > 0n ? [{ kind: "shock", n: extraShock }] : []),
                  { kind: "buffer", n: plan.buffer },
                  {
                    kind: "deployable",
                    n:
                      plan.safeDeployable +
                      (plan.safeDeployable > 0n ? plan.zeroInflow.upfront : 0n),
                  },
                ].map(({ kind, n }) => (
                  <i key={kind} data-kind={kind} style={{ flexGrow: String(n > 0n ? n : 0n) }} />
                ))}
              </div>
              <div className={s.line}>
                <small>
                  {t("Committed", "Bağlı yükümlülük")}
                  {plan.reconcileReserve > 0n
                    ? t(" (+Day-0 res.)", " (+0. gün rez.)")
                    : ""}
                  <br />
                  {fmt(plan.committed)}
                </small>
                {extraShock > 0n && (
                  <small data-kind="shock">
                    {t("Unexpected bill", "Beklenmeyen gider")}
                    <br />
                    {fmt(extraShock)}
                  </small>
                )}
                <small>
                  {t("Buffer target", "Tampon hedefi")}
                  <br />
                  {fmt(plan.buffer)}
                </small>
                <small>
                  {t("Safe deployable + fee", "Güvenle değerlendirilebilir + ücret")}
                  <br />
                  {fmt(
                    plan.safeDeployable +
                      (plan.safeDeployable > 0n ? plan.zeroInflow.upfront : 0n),
                  )}
                </small>
              </div>
            </section>
          )}
        </div>

        <div
          className={s.mainTabs}
          role="tablist"
          aria-label={t("Treasury workspace sections", "Hazine çalışma alanı sekmeleri")}
          data-testid="treasury-tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === "plan"}
            data-testid="treasury-tab-plan"
            className={`${s.mainTabBtn} ${workspaceTab === "plan" ? s.tabActive : ""}`}
            onClick={() => setWorkspaceTab("plan")}
          >
            {t("30-Day Cash Plan", "30 Günlük Nakit Planı")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === "imports"}
            data-testid="treasury-tab-imports"
            className={`${s.mainTabBtn} ${workspaceTab === "imports" ? s.tabActive : ""}`}
            onClick={() => setWorkspaceTab("imports")}
          >
            {t("Imports & AI Brief", "Aktarımlar ve AI Özeti")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === "defi"}
            data-testid="treasury-tab-defi"
            className={`${s.mainTabBtn} ${workspaceTab === "defi" ? s.tabActive : ""}`}
            onClick={() => setWorkspaceTab("defi")}
          >
            {t("DeFi Pool Guardrails", "DeFi Havuz Koruması")}
          </button>
        </div>

        {workspaceTab === "plan" && (
          <div className={s.layout} role="tabpanel">
            <section className={s.form}>
              <div className={s.line}>
                <h2>{t("Cash plan", "Nakit planı")}</h2>
                <button
                  type="button"
                  disabled={source === "reading" || reconcileState === "reading"}
                  onClick={resetAll}
                >
                  {t("Reset sample", "Örneği sıfırla")}
                </button>
              </div>
              <p>
                {t(
                  "Exclude customer funds and balances already in MissionVault. Enter each obligation once.",
                  "Müşteri fonlarını ve halihazırda MissionVault içinde bulunan bakiyeleri hariç tutun. Her yükümlülüğü yalnızca bir kez girin.",
                )}
              </p>

              <div className={s.fields}>
                {(Object.keys(FIELDS) as (keyof Inputs)[]).map((k) => (
                  <label key={k}>
                    {lang === "tr" ? FIELDS[k].tr : FIELDS[k].en}
                    <input
                      inputMode="decimal"
                      value={
                        k === "agents" && source === "imported"
                          ? localizeFormattedNumber(x[k], lang)
                          : x[k]
                      }
                      disabled={k === "agents" && source !== "manual"}
                      aria-invalid={fieldError?.row === null && fieldError.field === k}
                      onChange={(e) => {
                        setX({ ...x, [k]: e.target.value });
                        invalidateAi();
                      }}
                    />
                    {fieldError?.row === null && fieldError.field === k && (
                      <small className={s.fieldError} data-testid="plan-field-error">
                        {explainPlanError(planResult.error, lang)}
                      </small>
                    )}
                  </label>
                ))}
              </div>

              <details className={s.receivablesDetails} open={receivables.length > 0}>
                <summary className={s.detailsSummary}>
                  <strong>
                    {t("Expected receivables (optional)", "Beklenen tahsilatlar (isteğe bağlı)")}
                  </strong>
                  <span className={s.pillSoft}>{receivables.length}</span>
                </summary>
                <div className={s.detailsBody}>
                  <div className={s.btnGroup}>
                    <button
                      type="button"
                      onClick={() =>
                        addReceivable({
                          label: t("Client retainer", "Müşteri ön ödemesi"),
                          day: "10",
                          amount: "12000",
                        })
                      }
                    >
                      {t("Load sample receivable", "Örnek tahsilat yükle")}
                    </button>
                    <button type="button" onClick={() => addReceivable()}>
                      {t("+ Add receivable", "+ Tahsilat ekle")}
                    </button>
                  </div>
                  <p>
                    {t(
                      "Model expected incoming USDC on days 1–30 for side-by-side comparison. Uncollected receivables never inflate the conservative safe deployable cap.",
                      "Yan yana karşılaştırma için 1–30. günlerde beklenen USDC girişlerini modelleyin. Tahsil edilmemiş alacaklar ihtiyatlı güvenle değerlendirilebilir üst sınırı asla şişirmez.",
                    )}
                  </p>
                  {receivables.length === 0 ? (
                    <p className={s.emptyNote}>
                      {t(
                        "No expected receivables added. Both scenarios match zero-inflow stress.",
                        "Beklenen tahsilat eklenmedi. Her iki senaryo da girişsiz stres senaryosuyla aynıdır.",
                      )}
                    </p>
                  ) : (
                    <div className={s.receivablesList}>
                      {receivables.map((rec, index) => (
                        <div key={rec.id} className={s.receivableRow} data-testid="receivable-row">
                          <label>
                            {t("Label", "Açıklama")}
                            <input
                              type="text"
                              aria-label={t(`Receivable ${index + 1} label`, `Tahsilat ${index + 1} açıklaması`)}
                              maxLength={80}
                              value={rec.label}
                              onChange={(e) => updateReceivable(rec.id, { label: e.target.value })}
                            />
                          </label>
                          <label>
                            {t("Day (1–30)", "Gün (1–30)")}
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={t(`Receivable ${index + 1} day`, `Tahsilat ${index + 1} günü`)}
                              value={rec.day}
                              onChange={(e) => updateReceivable(rec.id, { day: e.target.value })}
                            />
                          </label>
                          <label>
                            {t("Amount (USDC)", "Tutar (USDC)")}
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={t(`Receivable ${index + 1} amount`, `Tahsilat ${index + 1} tutarı`)}
                              value={rec.amount}
                              onChange={(e) => updateReceivable(rec.id, { amount: e.target.value })}
                            />
                          </label>
                          <button
                            type="button"
                            className={s.removeBtn}
                            aria-label={t(`Remove receivable ${index + 1}`, `Tahsilat ${index + 1}'i kaldır`)}
                            onClick={() => removeReceivable(rec.id)}
                          >
                            {t("Remove", "Kaldır")}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </details>
            </section>

            <div className={s.stackCol}>
              {!blocked && plan && (
                <>
                  <section className={`${s.card} ${s.cardFirst}`}>
                    <h2>
                      {t(
                        "Zero-Inflow Stress vs Expected Receivables",
                        "Girişsiz Stres Senaryosu ve Beklenen Tahsilatlar",
                      )}
                    </h2>
                    <p>
                      {t(
                        "Compare conservative zero-inflow liquidity against expected incoming USDC. Same-day outflows always settle before same-day inflows.",
                        "İhtiyatlı girişsiz likiditeyi beklenen USDC girişleriyle karşılaştırın. Aynı gün içindeki çıkışlar her zaman aynı günkü girişlerden önce düşülür.",
                      )}
                    </p>
                    <div className={s.compareGrid}>
                      <article className={s.scenarioBox} data-testid="scenario-zero">
                        <div className={s.scenarioHead}>
                          <strong>{t("Zero-Inflow Stress", "Girişsiz Stres Senaryosu")}</strong>
                          <span className={s.pillDark}>
                            {t("Safe Anchor · 0 inflows", "Güvenli Çapa · 0 giriş")}
                          </span>
                        </div>
                        <div className={s.metricRow}>
                          <span>{t("Safe deployable", "Güvenle değerlendirilebilir")}</span>
                          <strong data-testid="zero-adjusted">{fmt(plan.zeroInflow.adjusted)}</strong>
                        </div>
                        <div className={s.metricRow}>
                          <span>{t("Pre-shock ceiling", "Şok öncesi tavan")}</span>
                          <span>{fmt(plan.zeroInflow.ceiling)}</span>
                        </div>
                        <div className={s.metricRow}>
                          <span>{t("Upfront fee deducted", "Düşülen peşin ücret")}</span>
                          <span>{fmt(plan.zeroInflow.upfront)}</span>
                        </div>
                        <div className={s.metricRow}>
                          <span>{t("30-day net yield (safe)", "30 günlük net getiri (güvenli)")}</span>
                          <span>{fmt(plan.zeroInflow.adjustedNet)}</span>
                        </div>
                        <small className={s.scenarioNote}>
                          {scenarioStatusLabel(plan.zeroInflow, lang)}
                        </small>
                      </article>

                      <article className={s.scenarioBox} data-testid="scenario-receivables">
                        <div className={s.scenarioHead}>
                          <strong>{t("Expected Receivables", "Beklenen Tahsilatlar")}</strong>
                          <span className={s.pillSoft}>
                            +{fmt(plan.withReceivables.totalInflows)} USDC
                          </span>
                        </div>
                        <div className={s.metricRow}>
                          <span>{t("Conditional deployable", "Koşullu değerlendirilebilir")}</span>
                          <strong data-testid="receivables-adjusted">
                            {fmt(plan.withReceivables.adjusted)}
                          </strong>
                        </div>
                        <div className={s.metricRow}>
                          <span>{t("Pre-shock ceiling", "Şok öncesi tavan")}</span>
                          <span>{fmt(plan.withReceivables.ceiling)}</span>
                        </div>
                        <div className={s.metricRow}>
                          <span>{t("Upfront fee deducted", "Düşülen peşin ücret")}</span>
                          <span>{fmt(plan.withReceivables.upfront)}</span>
                        </div>
                        <div className={s.metricRow}>
                          <span>{t("30-day net yield (cond.)", "30 günlük net getiri (koşullu)")}</span>
                          <span>{fmt(plan.withReceivables.adjustedNet)}</span>
                        </div>
                        <small className={s.scenarioNote}>
                          {scenarioStatusLabel(plan.withReceivables, lang)}
                        </small>
                      </article>
                    </div>
                    <div className={s.note}>
                      {t("Conservative ", "İhtiyatlı ")}
                      <b>{t("Safe Deployable USDC", "Güvenle Değerlendirilebilir USDC")}</b>
                      {t(
                        " remains anchored to Zero-Inflow Stress (",
                        " tutarı Girişsiz Stres Senaryosuna sabit kalır (",
                      )}
                      <b>{fmt(plan.safeDeployable)} USDC</b>
                      {t(
                        ") so uncollected receivables are never treated as cash in hand.",
                        "); böylece tahsil edilmemiş alacaklar asla elde nakit sayılmaz.",
                      )}
                    </div>
                  </section>

                  <section className={s.card}>
                    <div className={s.line}>
                      <h2>{t("Day-by-day liquid cash", "Gün gün likit nakit")}</h2>
                      <div
                        className={s.tabs}
                        role="tablist"
                        aria-label={t("Cash timeline scenario", "Nakit akışı senaryosu")}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={timelineTab === "zero"}
                          className={timelineTab === "zero" ? s.tabActive : ""}
                          onClick={() => setTimelineTab("zero")}
                        >
                          {t("Zero-inflow", "Girişsiz")}
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={timelineTab === "receivables"}
                          className={timelineTab === "receivables" ? s.tabActive : ""}
                          onClick={() => setTimelineTab("receivables")}
                        >
                          {t(
                            `With receivables (${receivables.length})`,
                            `Tahsilatlı (${receivables.length})`,
                          )}
                        </button>
                      </div>
                    </div>
                    <p>
                      {t(
                        `Liquid cash trajectory starting from pre-shock placement (${activeScenario ? fmt(activeScenario.ceiling) : "0"} USDC + ${activeScenario ? fmt(activeScenario.upfront) : "0"} USDC fee) with DeFi withdrawals frozen.`,
                        `DeFi çekimleri dondurulmuşken şok öncesi yerleştirmeden (${activeScenario ? fmt(activeScenario.ceiling) : "0"} USDC + ${activeScenario ? fmt(activeScenario.upfront) : "0"} USDC ücret) başlayan likit nakit seyri.`,
                      )}
                    </p>
                    {activeScenario?.rows.map((r, idx) => (
                      <div key={`${r.day}-${r.kind}-${r.label}-${idx}`} className={s.row}>
                        <small>{t(`Day ${r.day}`, `Gün ${r.day}`)}</small>
                        <span>
                          {lang === "tr" ? (TIMELINE_LABEL_TR[r.label] ?? r.label) : r.label}
                        </span>
                        <span className={r.kind === "inflow" ? s.green : ""}>
                          {r.kind === "inflow" ? "+" : "−"}
                          {fmt(r.amount)}
                        </span>
                        <strong className={r.liquid < 0n ? s.red : ""}>{fmt(r.liquid)}</strong>
                      </div>
                    ))}
                    <div className={s.note}>
                      {plan.zeroInflow.unavoidable > 0n ? (
                        <>
                          {t(
                            `Even with zero placement, payments need another ${fmt(plan.zeroInflow.unavoidable)} USDC.`,
                            `Hiç değerlendirme yapılmasa bile ödemeler için ek ${fmt(plan.zeroInflow.unavoidable)} USDC gerekiyor.`,
                          )}
                        </>
                      ) : plan.zeroInflow.reserveGap > 0n ? (
                        <>
                          {t(
                            `Keep all funds liquid. Buffer shortfall of ${fmt(plan.zeroInflow.reserveGap)} USDC.`,
                            `Tüm fonları likit tutun. Tampon açığı ${fmt(plan.zeroInflow.reserveGap)} USDC.`,
                          )}
                        </>
                      ) : (
                        <>
                          {t(
                            "To keep the buffer intact after the extra bill with zero inflows, place at most ",
                            "Sıfır girişle ek fatura sonrası nakit tamponunu korumak için en fazla ",
                          )}
                          <b>{fmt(plan.safeDeployable)} USDC</b>
                          {t(".", " değerlendirin.")}
                        </>
                      )}
                    </div>
                  </section>

                  <section className={s.card}>
                    <h2>{t("What is the upside?", "Getiri potansiyeli nedir?")}</h2>
                    <div className={s.row2}>
                      {t("Net at safe zero-inflow limit", "Güvenli girişsiz limitte net getiri")}{" "}
                      <b>{fmt(plan.zeroInflow.adjustedNet)}</b>
                    </div>
                    <div className={s.row2}>
                      {t("Net at pre-shock ceiling", "Şok öncesi tavanda net getiri")}{" "}
                      <b>{fmt(plan.zeroInflow.net)}</b>
                    </div>
                    <div className={s.row2}>
                      {t("Net with expected receivables", "Beklenen tahsilatlarla net getiri")}{" "}
                      <b>{fmt(plan.withReceivables.adjustedNet)}</b>
                    </div>
                    <div className={s.row2}>
                      {t("Potential supplier invoice discount", "Olası tedarikçi erken ödeme indirimi")}{" "}
                      <b>{fmt(plan.saving)}</b>
                    </div>
                    <p>
                      {t(
                        "Illustrative 30-day simple interest less upfront fee. A supplier must agree to the early-payment discount. Paying today changes the schedule. No discount is included above. Principal loss and taxes are excluded.",
                        "Peşin ücret düşülmüş örnek 30 günlük basit faiz hesabıdır. Erken ödeme indirimi için tedarikçi onayı gerekir. Bugün ödeme yapmak nakit takvimini değiştirir. Yukarıdaki tutarlara indirim dahil değildir. Anapara kaybı ve vergiler hariçtir.",
                      )}
                    </p>
                  </section>
                </>
              )}
            </div>
          </div>
        )}

        {workspaceTab === "imports" && (
          <div className={s.layoutEqual} role="tabpanel">
            <section className={s.form}>
              <div className={s.line}>
                <h2>{t("Verified JSON Imports", "Doğrulanmış JSON Aktarımları")}</h2>
                <button
                  type="button"
                  disabled={source === "reading" || reconcileState === "reading"}
                  onClick={resetAll}
                >
                  {t("Reset sample", "Örneği sıfırla")}
                </button>
              </div>
              <p>
                {t(
                  "Import a Sandbox mission budget or a verified Payment Review report locally. Files are checked in-browser and never uploaded.",
                  "Bir Kural Deneme Alanı görev bütçesini veya doğrulanmış bir Fatura İnceleme raporunu yerelde içe aktarın. Dosyalar tarayıcıda denetlenir ve asla yüklenmez.",
                )}
              </p>

              <div className={s.import}>
                <strong>{t("Reserve a Sandbox budget", "Kural Deneme Alanı bütçesi ayır")}</strong>
                <p className={s.compactDesc}>
                  {t(
                    "Lock an exported mission budget locally.",
                    "Dışa aktarılan görev bütçesini yerelde kilitleyin.",
                  )}
                </p>
                <details className={s.inlineDetails}>
                  <summary>{t("Details", "Detaylar")}</summary>
                  <p>
                    {t(
                      "Load a new Float402 Testnet mission JSON (up to 256 KB, no live anchor) to replay its rules and lock the full budget into this plan. Checked locally in-browser.",
                      "Kurallarını yeniden oynatmak ve tüm bütçeyi bu plana kilitlemek için canlı bağlantısız yeni bir Float402 Testnet görevi JSON dosyası (en fazla 256 KB) yükleyin. Yalnızca tarayıcıda denetlenir.",
                    )}
                  </p>
                </details>
                <input
                  type="file"
                  aria-label={t("Sandbox manifest", "Kural Deneme Alanı dosyası")}
                  accept=".json"
                  disabled={source === "reading"}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void readSandboxManifest(file);
                  }}
                />
                {source === "imported" && (
                  <p role="status">
                    {t(
                      "Local replay passed. Budget included.",
                      "Yerel tekrar başarılı. Bütçe dahil edildi.",
                    )}
                  </p>
                )}
                {source === "invalid" && (
                  <p role="alert">
                    {t(
                      "Plan blocked. Use a valid new Float402 Testnet mission without a live anchor, up to 256 KB.",
                      "Plan engellendi. Canlı bağlantısı olmayan, en fazla 256 KB boyutunda geçerli bir yeni Float402 Testnet görevi kullanın.",
                    )}
                  </p>
                )}
                {(source === "imported" || source === "invalid") && (
                  <button
                    type="button"
                    onClick={() => {
                      setX({ ...x, agents: "" });
                      setSource("manual");
                      invalidateAi();
                    }}
                  >
                    {t("Clear and enter manually", "Temizle ve elle gir")}
                  </button>
                )}
              </div>

              <div className={s.import}>
                <strong>
                  {t("Import Payment Review report", "Fatura İnceleme raporu içe aktar")}
                </strong>
                <p className={s.compactDesc}>
                  {t(
                    "Sync settled and unconfirmed Testnet invoices locally.",
                    "Tamamlanan ve bekleyen Testnet faturalarını yerelde eşitleyin.",
                  )}
                </p>
                <details className={s.inlineDetails}>
                  <summary>{t("Details", "Detaylar")}</summary>
                  <p>
                    {t(
                      "Load an exported Float402 Testnet Payment Review JSON (up to 256 KB). Settled & reviewed rows are excluded from future outflows; unconfirmed rows are reserved immediately at Day 0.",
                      "Dışa aktarılan bir Float402 Testnet Fatura İnceleme JSON dosyası yükleyin (en fazla 256 KB). Tamamlanan ve incelenen satırlar gelecek çıkışlardan hariç tutulur; doğrulanmamış satırlar 0. günde hemen ayrılır.",
                    )}
                  </p>
                </details>
                <input
                  type="file"
                  aria-label={t("Payment review report", "Ödeme inceleme raporu")}
                  accept=".json"
                  disabled={reconcileState === "reading"}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void readReconcileFile(file);
                  }}
                />
                {reconcileState === "imported" && reconcileSummary && (
                  <div className={s.reconcileBox} role="status" data-testid="reconcile-summary">
                    <div className={s.reconcileStats}>
                      <span className={s.pillOk}>
                        {t("Settled & excluded:", "Tamamlandı ve hariç tutuldu:")}{" "}
                        {fmt(reconcileSummary.settledStroops)} USDC ({reconcileSummary.settledCount})
                      </span>
                      <span className={s.pillWarn}>
                        {t("Day-0 reserve:", "0. gün rezervi:")}{" "}
                        {fmt(reconcileSummary.reservedStroops)} USDC ({reconcileSummary.reservedCount})
                      </span>
                    </div>
                    <small className={s.metaLine}>
                      {reconcileSummary.liveVerified
                        ? t(
                            `Live Testnet RPC verified · ${reconcileSummary.checkedAt}`,
                            `Canlı Testnet RPC doğrulandı · ${reconcileSummary.checkedAt}`,
                          )
                        : t("Historical snapshot proof", "Tarihsel anlık görüntü kanıtı")}
                      {reconcileSummary.unmatchedPaymentCount > 0
                        ? t(
                            ` · ${reconcileSummary.unmatchedPaymentCount} unmatched payment(s) (${fmt(reconcileSummary.unmatchedPaymentStroops)} USDC)`,
                            ` · ${reconcileSummary.unmatchedPaymentCount} eşleşmeyen ödeme (${fmt(reconcileSummary.unmatchedPaymentStroops)} USDC)`,
                          )
                        : ""}
                    </small>
                    <ul className={s.reconcileItems}>
                      {reconcileSummary.items.map((item, idx) => (
                        <li key={`${item.ref}-${idx}`}>
                          <strong>{item.ref}</strong> · {fmt(item.amountStroops)} USDC ·{" "}
                          <span>
                            {item.classification === "settled_excluded"
                              ? t("Settled (not double-counted)", "Tamamlandı (çift sayılmaz)")
                              : t("Reserved at Day 0", "0. günde ayrıldı")}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {reconcileSummary.warnings.length > 0 && (
                      <ul
                        className={s.warningList}
                        aria-label={t("Reconciliation warnings", "Mutabakat uyarıları")}
                      >
                        {reconcileSummary.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {reconcileState === "invalid" && (
                  <p role="alert" data-testid="reconcile-error">
                    {t("Report blocked.", "Rapor engellendi.")} {reconcileError}
                  </p>
                )}
                {(reconcileState === "imported" || reconcileState === "invalid") && (
                  <button
                    type="button"
                    onClick={() => {
                      setReconcileState("none");
                      setReconcileSummary(null);
                      setReconcileError(null);
                      invalidateAi();
                    }}
                  >
                    {t("Clear report", "Raporu temizle")}
                  </button>
                )}
              </div>
            </section>

            <section className={`${s.card} ${s.cardFirst}`} data-testid="ai-assistant-card">
              <div className={s.line}>
                <h2>
                  {t(
                    "Instant Audit & AI Finance Assistant",
                    "Anlık Denetim ve AI Finans Asistanı",
                  )}
                </h2>
                <span className={s.pillDark}>{lang.toUpperCase()}</span>
              </div>

              <div className={s.boundaryBanner}>
                {t(
                  "Read-only forecast explainer · Zero private keys, signing, or transfers.",
                  "Salt okunur tahmin açıklayıcı · Sıfır gizli anahtar, imzalama veya transfer.",
                )}
              </div>

              {!blocked && plan && deterministicBrief ? (
                <>
                  <div className={s.briefBox} data-testid="deterministic-brief">
                    <div className={s.line}>
                      <strong>
                        {t("Instant Audit Summary", "Anlık Denetim Özeti")}
                      </strong>
                      <span className={s.pillOk}>
                        {t("Verified figures:", "Doğrulanan rakamlar:")}{" "}
                        {deterministicBrief.citedNumbers.length}
                      </span>
                    </div>
                    <p className={s.briefHeadline}>
                      {plan.safeDeployable === 0n
                        ? t(
                            `Keep all ${fmt(plan.cash)} USDC liquid`,
                            `Tüm ${fmt(plan.cash)} USDC nakdi likit tutun`,
                          )
                        : t(
                            `Up to ${fmt(plan.safeDeployable)} USDC safely deployable`,
                            `En fazla ${fmt(plan.safeDeployable)} USDC güvenle değerlendirilebilir`,
                          )}
                    </p>
                    <div className={s.compactSummary}>
                      <div className={s.compactRow}>
                        <span>{t("Safe deployable cap", "Güvenli değerlendirme limiti")}</span>
                        <strong>{fmt(plan.safeDeployable)} USDC</strong>
                      </div>
                      <div className={s.compactRow}>
                        <span>{t("Committed + shock + buffer", "Yükümlülük + şok + tampon")}</span>
                        <strong>{fmt(plan.committed + extraShock + plan.buffer)} USDC</strong>
                      </div>
                      <div className={s.compactRow}>
                        <span>{t("30-day safe net yield", "30 günlük güvenli net getiri")}</span>
                        <strong>{fmt(plan.zeroInflow.adjustedNet)} USDC</strong>
                      </div>
                      <div className={s.compactRow}>
                        <span>{t("Early-pay discount saving", "Erken ödeme indirim tasarrufu")}</span>
                        <strong>{fmt(plan.saving)} USDC</strong>
                      </div>
                    </div>
                    <details className={s.inlineDetails}>
                      <summary>
                        {t("Full audit breakdown", "Tam denetim raporu")}
                      </summary>
                      <ul className={s.briefBullets}>
                        {deterministicBrief.bullets.map((bullet, idx) => (
                          <li key={idx}>{bullet}</li>
                        ))}
                      </ul>
                    </details>
                  </div>

                  <div className={s.aiControls}>
                    <div className={s.chipGroup} aria-label={t("Quick questions", "Hızlı sorular")}>
                      {QUESTION_CHIPS[lang].map((chip) => {
                        const isSelected = question.trim() === chip.prompt;
                        return (
                          <button
                            key={chip.label}
                            type="button"
                            className={`${s.chipBtn} ${isSelected ? s.chipBtnActive : ""}`}
                            disabled={aiLoading}
                            onClick={() => {
                              setCustomQuestion(chip.prompt);
                              invalidateAi();
                            }}
                          >
                            {chip.label}
                          </button>
                        );
                      })}
                    </div>
                    <label className={s.aiLabel}>
                      {t(
                        "Ask about this 30-day forecast",
                        "Bu 30 günlük nakit tahmini hakkında soru sorun",
                      )}
                      <textarea
                        aria-label={t("Finance assistant question", "Finans asistanı sorusu")}
                        rows={2}
                        maxLength={1000}
                        value={question}
                        onChange={(e) => {
                          setCustomQuestion(e.target.value);
                          invalidateAi();
                        }}
                      />
                    </label>
                    <div className={s.btnGroup}>
                      <button
                        type="button"
                        className={s.primaryBtn}
                        data-testid="ai-ask-button"
                        disabled={aiLoading || question.trim().length === 0}
                        onClick={() => void handleAskAi()}
                      >
                        {aiLoading
                          ? t(
                              "Verifying forecast figures…",
                              "Tahmin verileri doğrulanıyor…",
                            )
                          : t("Get Answer", "Yanıt Al")}
                      </button>
                    </div>
                    <details className={s.inlineDetails} data-testid="ai-settings-details">
                      <summary>{t("AI source settings", "AI motor ayarları")}</summary>
                      <label className={s.settingsToggle}>
                        <input
                          type="checkbox"
                          data-testid="ai-ollama-toggle"
                          checked={useLocalOllama}
                          onChange={(e) => {
                            setUseLocalOllama(e.target.checked);
                            setOllamaNote(null);
                          }}
                        />
                        <span>
                          {t("Use my local AI first", "Önce yerel AI'ımı kullan")}
                        </span>
                      </label>

                      <details className={s.guideDetails} data-testid="local-ai-guide">
                        <summary>
                          {t(
                            "How can I use my local AI?",
                            "Yerel AI'ımı nasıl kullanırım?",
                          )}
                        </summary>
                        <ol className={s.guideList}>
                          <li>
                            <strong>Ollama:</strong>{" "}
                            {t(
                              "Install Ollama, pull any model (",
                              "Ollama'yı kurun, bir model indirin (",
                            )}
                            <code>ollama pull qwen3.5:9b</code>
                            {t(
                              "), start it (if using the public HTTPS site, start with ",
                              "), başlatın (herkese açık HTTPS sitesindeyseniz tarayıcının localhost'a izin vermesi için ",
                            )}
                            <code>OLLAMA_ORIGINS=* ollama serve</code>
                            {t(
                              " so the browser allows localhost), tick the box above and click Test Connection.",
                              " komutuyla başlatın), yukarıdaki kutuyu işaretleyin ve Bağlantıyı Test Et'e tıklayın.",
                            )}
                          </li>
                          <li>
                            <strong>
                              {t(
                                "LM Studio, Jan, llama.cpp or vLLM:",
                                "LM Studio, Jan, llama.cpp veya vLLM:",
                              )}
                            </strong>{" "}
                            {t(
                              "Enable the local OpenAI-compatible server with CORS enabled (",
                              "CORS açık olacak şekilde yerel OpenAI uyumlu sunucuyu etkinleştirin (",
                            )}
                            <code>127.0.0.1:1234</code>
                            {t(
                              "), choose LM Studio / OpenAI-compatible, enter your loaded model ID and click Test Connection.",
                              "), LM Studio / OpenAI uyumlu seçeneğini seçin, yüklü model kimliğini girin ve Bağlantıyı Test Et'e tıklayın.",
                            )}
                          </li>
                          <li>
                            <strong>
                              {t("Automatic fallback:", "Otomatik yedekleme:")}
                            </strong>{" "}
                            {t(
                              "If your local model is off, Float402 automatically uses the server Gemini API (when configured) or the built-in Instant Engine — zero broken errors, zero private keys or wallet access.",
                              "Yerel modeliniz kapalıysa Float402 otomatik olarak sunucu Gemini API'sini (yapılandırıldıysa) veya yerleşik Anlık Motoru kullanır — bozuk hata yok, gizli anahtar veya cüzdan erişimi yok.",
                            )}
                          </li>
                        </ol>
                      </details>

                      {useLocalOllama && (
                        <div className={s.localConfigBox} data-testid="local-ai-config">
                          <div className={s.localConfigGrid}>
                            <label>
                              {t("Runtime", "Çalışma ortamı")}
                              <select
                                data-testid="local-ai-provider"
                                value={localProvider}
                                onChange={(e) => {
                                  const next = e.target.value as LocalAiProvider;
                                  setLocalProvider(next);
                                  setLocalPort(next === "openai-compatible" ? "1234" : "11434");
                                  setLocalModel(
                                    next === "openai-compatible" ? "local-model" : "qwen3.5:9b",
                                  );
                                  setLocalTestResult(null);
                                  setOllamaNote(null);
                                }}
                              >
                                <option value="ollama">Ollama (11434)</option>
                                <option value="openai-compatible">
                                  LM Studio · Jan · llama.cpp (1234)
                                </option>
                              </select>
                            </label>
                            <label>
                              {t("Port", "Port")}
                              <input
                                type="text"
                                inputMode="numeric"
                                data-testid="local-ai-port"
                                value={localPort}
                                onChange={(e) => {
                                  setLocalPort(e.target.value);
                                  setLocalTestResult(null);
                                }}
                              />
                            </label>
                            <label className={s.localModelField}>
                              {t("Model ID", "Model Kimliği")}
                              <input
                                type="text"
                                data-testid="local-ai-model"
                                value={localModel}
                                onChange={(e) => setLocalModel(e.target.value)}
                              />
                            </label>
                          </div>
                          <div className={s.localTestRow}>
                            <button
                              type="button"
                              className={s.chipBtn}
                              data-testid="local-ai-test-btn"
                              disabled={testingLocalAi}
                              onClick={() => void handleTestLocalAi()}
                            >
                              {testingLocalAi
                                ? t("Testing…", "Test ediliyor…")
                                : t("Test Connection", "Bağlantıyı Test Et")}
                            </button>
                            {localTestResult && (
                              <span
                                className={localTestResult.ok ? s.pillOk : s.pillWarn}
                                data-testid="local-ai-test-status"
                              >
                                {localTestResult.ok
                                  ? t("Connected", "Bağlandı")
                                  : t("Offline", "Çevrimdışı")}
                              </span>
                            )}
                          </div>
                          {localTestResult && (
                            <p className={s.settingsHint}>{localTestResult.detail}</p>
                          )}
                          {localTestResult && localTestResult.models.length > 0 && (
                            <div className={s.detectedModels}>
                              <small>
                                {t("Detected models (click to fill):", "Algılanan modeller (doldurmak için tıklayın):")}
                              </small>
                              <div className={s.chipGroup}>
                                {localTestResult.models.slice(0, 6).map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    className={s.chipBtn}
                                    onClick={() => setLocalModel(m)}
                                  >
                                    {m}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <p className={s.settingsHint}>
                        {t(
                          "Default mode works with zero setup using the Built-In Instant Engine (or server Gemini API when configured).",
                          "Varsayılan kip kurulum gerektirmez: Yerleşik Anlık Motoru (veya sunucuda yapılandırıldıysa Gemini API) kullanır.",
                        )}
                      </p>
                      {ollamaNote && (
                        <p className={s.ollamaNote} data-testid="ai-ollama-note">
                          {ollamaNote}
                        </p>
                      )}
                    </details>
                  </div>

                  {aiLoading && (
                    <div className={s.aiLoadingBar} role="status" data-testid="ai-loading">
                      <span className={s.loadingDot} aria-hidden="true" />
                      <span>
                        {t(
                          "Verifying forecast figures…",
                          "Tahmin verileri doğrulanıyor…",
                        )}
                      </span>
                    </div>
                  )}

                  {aiError && (
                    <p role="alert" className={s.aiError} data-testid="ai-error">
                      {aiError}
                    </p>
                  )}

                  {activeAiReply && aiReply && (
                    <div
                      key={aiReply.seq}
                      className={s.aiReplyBox}
                      role="status"
                      data-testid="ai-reply"
                    >
                      <div className={s.line}>
                        <span className={s.sourceBadge} data-testid="ai-source-badge">
                          {activeAiReply.source === "ollama"
                            ? t(
                                `Local Ollama (${activeAiReply.modelLabel ?? "qwen3.5:9b"})`,
                                `Yerel Ollama (${activeAiReply.modelLabel ?? "qwen3.5:9b"})`,
                              )
                            : activeAiReply.source === "openai-compatible"
                              ? t(
                                  `Local AI (${activeAiReply.modelLabel ?? "local-model"})`,
                                  `Yerel AI (${activeAiReply.modelLabel ?? "local-model"})`,
                                )
                              : activeAiReply.source === "gemini"
                                ? t("Gemini API", "Gemini API")
                                : t("Instant Engine", "Anlık Motor")}
                        </span>
                        {activeAiReply.recommendation && (
                          <span className={s.pillDark}>
                            {recommendationBadge(activeAiReply.recommendation, lang)}
                          </span>
                        )}
                      </div>
                      <p className={s.aiAnswer}>{activeAiReply.headline}</p>
                      <ul className={s.riskList}>
                        {activeAiReply.points.map((point, idx) => (
                          <li key={idx}>{point}</li>
                        ))}
                      </ul>
                      <div className={s.citedBar} data-testid="ai-cited-numbers">
                        <span className={s.pillOk}>
                          {t(
                            `Verified cited numbers (${activeAiReply.verifiedCount})`,
                            `Doğrulanan atıf rakamları (${activeAiReply.verifiedCount})`,
                          )}
                        </span>
                        <small>{activeAiReply.citedNumbers.join(" · ")}</small>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p role="alert">
                  {t(
                    "Audit brief paused until all cash plan inputs and imported files pass validation.",
                    "Tüm nakit planı girdileri ve içe aktarılan dosyalar doğrulanana kadar denetim özeti duraklatıldı.",
                  )}
                </p>
              )}
            </section>
          </div>
        )}

        {workspaceTab === "defi" && (
          <div className={s.defiWrap} role="tabpanel">
            <DefiGuardPanel
              safeDeployableStroops={plan?.safeDeployable ?? 0n}
              expectedAssetContractId={ids.assetContractId}
              disabled={blocked || !plan}
            />
          </div>
        )}
      </main>
      <footer
        style={{
          maxWidth: "1120px",
          width: "100%",
          boxSizing: "border-box",
          margin: "24px auto 36px",
          padding: "16px 24px 0",
          borderTop: "1px solid var(--border, rgba(15,23,42,0.1))",
          display: "flex",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "12px",
          fontSize: "12px",
          color: "var(--muted, #64748b)",
          overflowWrap: "anywhere",
        }}
      >
        <span>
          <strong>{t("Local Treasury Planner & Read-Only Pool RPC:", "Yerel Hazine Planlayıcı ve Salt Okunur Havuz RPC:")}</strong>{" "}
          {t(
            "Zero private keys, zero signing, and zero fund movement. All cash stress tests run locally in your browser.",
            "Sıfır gizli anahtar, sıfır imzalama ve sıfır fon hareketi. Tüm nakit stres testleri tarayıcınızda yerelde çalışır.",
          )}
        </span>
        <span>Float402 · Stellar Testnet · USDC</span>
      </footer>
    </>
  );
}
