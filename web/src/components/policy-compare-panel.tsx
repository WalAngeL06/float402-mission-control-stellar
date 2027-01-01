"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { tx, type Lang } from "@/lib/i18n";
import { useUiPreferences } from "@/lib/ui-preferences";
import {
  formatStroopsToDecimal,
  parseDecimalToStroops,
} from "@/lib/sandbox/policy-engine.mjs";
import {
  buildPolicyComparePresetInput,
  comparePolicies,
  containsSecretShapedValue,
  POLICY_COMPARE_PRESETS,
  serializePolicyCompareJson,
} from "@/lib/sandbox/policy-compare.mjs";
import type {
  CompareWorkflowStep,
  PolicyComparePresetId,
  PolicyComparisonResult,
  PolicyConfig,
} from "@/lib/sandbox/policy-compare";
import s from "@/components/policy-compare-panel.module.css";

export interface PolicyComparePanelProps {
  contractId: string;
  assetContractId: string;
  assetSymbol: string;
  missionExpiry: number;
  grantExpiry: number;
  actors: Record<
    "owner" | "manager" | "research" | "vision" | "vendor_research" | "vendor_vision",
    { alias: string; address: string; role: string }
  >;
}

type PairMode = "active" | "revoked" | "omitted";

interface EditableGrantDraft {
  grantId: string;
  agent: string;
  vendor: string;
  capText: string;
  maxPerPaymentText: string;
  pairMode: PairMode;
}

interface EditablePolicyDraft {
  label: string;
  research: EditableGrantDraft;
  vision: EditableGrantDraft;
}

interface CompareDraftState {
  presetId: PolicyComparePresetId;
  fundedText: string;
  policyA: EditablePolicyDraft;
  policyB: EditablePolicyDraft;
  workflow: readonly CompareWorkflowStep[];
}

function formatSignedDelta(stroops: bigint, assetSymbol: string): string {
  const prefix = stroops > 0n ? "+" : "";
  return `${prefix}${formatStroopsToDecimal(stroops)} ${assetSymbol}`;
}

function getLocalizedComparePreset(
  preset: (typeof POLICY_COMPARE_PRESETS)[number],
  lang: Lang,
): { title: string; description: string } {
  const { title, description } = preset;
  if (lang !== "tr") {
    return { title, description };
  }
  switch (preset.id) {
    case "strict_vs_permissive_max_tx":
      return {
        title: "Sıkı İşlem Başına Limit 0.15 vs Esnek 0.30",
        description:
          "Aynı 0.40/0.30 tahsis üst limitleri; Kural A işlem başına limiti 0.15 USDC ile sınırlar, Kural B ise işlem başına 0.30 USDC'ye izin verir.",
      };
    case "revoked_vs_active_vision_pair":
      return {
        title: "İptal Edilen Görsel Çifti vs Aktif Çift",
        description:
          "Kural A, tahsis sonrasında (görsel, tedarikçi) izin listesi çiftini duraklatır (#21 PairNotApproved), Kural B ise her iki çifti aktif tutar.",
      };
    case "tight_vs_expanded_cap":
      return {
        title: "Dar Üst Limit 0.20 vs Geniş Üst Limit 0.40",
        description:
          "Aynı 0.20 işlem başına limit; Kural A Araştırma üst limitini 0.20 USDC'de tutar (ikinci ödemede #15 ExceedsGrantRemaining), Kural B ise 0.40 USDC tahsis eder.",
      };
    default:
      return { title, description };
  }
}

const PRESET_LABEL_TR: Record<string, string> = {
  "Policy A · Strict Max/Tx 0.15": "Kural A · Sıkı İşlem Limiti 0.15",
  "Policy B · Permissive Max/Tx 0.30": "Kural B · Esnek İşlem Limiti 0.30",
  "Policy A · Vision Pair Revoked": "Kural A · Görsel Çifti İptal",
  "Policy B · Both Pairs Active": "Kural B · Her İki Çift Aktif",
  "Policy A · Tight Research Cap 0.20": "Kural A · Dar Araştırma Üst Limiti 0.20",
  "Policy B · Expanded Research Cap 0.40": "Kural B · Geniş Araştırma Üst Limiti 0.40",
};

function localizePolicyLabel(label: string, lang: Lang): string {
  if (lang !== "tr") return label;
  const trimmed = label.trim();
  if (PRESET_LABEL_TR[trimmed]) return PRESET_LABEL_TR[trimmed];
  if (trimmed.endsWith(" (Mirror)")) {
    const base = trimmed.slice(0, -" (Mirror)".length);
    return `${PRESET_LABEL_TR[base] ?? base} (Kopya)`;
  }
  return label
    .replace(/^Policy A\b/, "Kural A")
    .replace(/^Policy B\b/, "Kural B");
}

function localizeWorkflowStepLabel(label: string, lang: Lang): string {
  if (lang !== "tr") return label;
  const researchPay = label.match(/^Research pays\s+(.+)$/i);
  if (researchPay) return `Araştırma ${researchPay[1]} öder`;
  const visionPay = label.match(/^Vision pays\s+(.+)$/i);
  if (visionPay) return `Görsel ${visionPay[1]} öder`;
  if (/^close mission$/i.test(label.trim())) return "Görevi kapat";
  return label
    .replace(/\bResearch\b/g, "Araştırma")
    .replace(/\bVision\b/g, "Görsel")
    .replace(/\bpays\b/gi, "öder")
    .replace(/\bpay\b/gi, "ödeme");
}

function localizeActionName(action: string, lang: Lang): string {
  if (lang !== "tr") return action;
  switch (action) {
    case "pay":
      return "ödeme";
    case "grant":
      return "tahsis";
    case "fund":
      return "fonlama";
    case "close":
      return "kapanış";
    case "approve_pair":
      return "çift onayı";
    case "revoke_pair":
      return "çift iptali";
    case "revoke":
      return "iptal";
    default:
      return action;
  }
}

function localizeCompareReason(
  reason: string,
  errorCode: string | null | undefined,
  lang: Lang,
): string {
  if (lang !== "tr") return reason;
  const code = errorCode ?? "";
  if (code.includes("ExceedsMaxPerPayment") || /exceeds max per payment|max_per_payment/i.test(reason)) {
    return "Ödeme tutarı tek işlem üst limitini aşıyor (#14 ExceedsMaxPerPayment).";
  }
  if (code.includes("ExceedsGrantRemaining") || /exceeds grant remaining|remaining/i.test(reason)) {
    return "Ödeme tutarı kalan tahsis üst limitini aşıyor (#15 ExceedsGrantRemaining).";
  }
  if (code.includes("PairNotApproved") || /pair.*not approved|allowlist/i.test(reason)) {
    return "Ajan-tedarikçi çifti Şirket Sahibi izin listesinde onaylı değil (#21 PairNotApproved).";
  }
  if (code.includes("GrantNotFound") || /grant.*not found/i.test(reason)) {
    return "İlgili tahsis bulunamadı (#9 GrantNotFound).";
  }
  if (code.includes("GrantRevoked") || /grant.*revoked/i.test(reason)) {
    return "Tahsis iptal edildi (#10 GrantRevoked).";
  }
  if (code.includes("GrantExpired") || /grant.*expired/i.test(reason)) {
    return "Tahsis süresi doldu (#11 GrantExpired).";
  }
  if (code.includes("InvoiceAlreadyPaid") || /invoice.*already paid/i.test(reason)) {
    return "Bu fatura daha önce ödendi (#16 InvoiceAlreadyPaid).";
  }
  if (code.includes("InvalidVendor") || /invalid vendor|vendor mismatch/i.test(reason)) {
    return "Tedarikçi adresi tahsisle eşleşmiyor (#13 InvalidVendor).";
  }
  if (code.includes("MissionNotActive") || /mission.*not active/i.test(reason)) {
    return "Görev aktif değil (#4 MissionNotActive).";
  }
  if (code.includes("InsufficientUnlocked") || /insufficient unlocked/i.test(reason)) {
    return "Serbest kasa rezervi yetersiz (#7 InsufficientUnlocked).";
  }
  const paidMatch = reason.match(/paid\s+([0-9.]+)(?:\s+([A-Z]+))?/i);
  if (paidMatch) {
    const grantMatch = reason.match(/grant\s+'?([A-Za-z0-9_]+)'?/i);
    const grantName =
      grantMatch?.[1] === "research"
        ? "Araştırma"
        : grantMatch?.[1] === "vision"
          ? "Görsel"
          : grantMatch?.[1];
    return grantName
      ? `Ajan ${grantName} tahsisinden ${paidMatch[1]} ${paidMatch[2] ?? "USDC"} ödedi.`
      : `Ajan ${paidMatch[1]} ${paidMatch[2] ?? "USDC"} ödedi.`;
  }
  if (/closed|refunded/i.test(reason)) {
    return "Görev kapatıldı ve kalan bakiye Şirket Sahibine iade edildi.";
  }
  if (/ok|succeeded|accepted/i.test(reason)) {
    return "İşlem kurallara uygun olarak onaylandı.";
  }
  return reason;
}

function draftFromPreset(
  presetId: PolicyComparePresetId,
  props: PolicyComparePanelProps,
): CompareDraftState {
  const presetInput = buildPolicyComparePresetInput(presetId, {
    contractId: props.contractId,
    assetContractId: props.assetContractId,
    owner: props.actors.owner.address,
    manager: props.actors.manager.address,
    research: props.actors.research.address,
    vision: props.actors.vision.address,
    vendorResearch: props.actors.vendor_research.address,
    vendorVision: props.actors.vendor_vision.address,
    missionExpiry: props.missionExpiry,
    grantExpiry: props.grantExpiry,
  });

  const toGrantDraft = (
    grantId: string,
    agent: string,
    vendor: string,
    policy: PolicyConfig,
  ): EditableGrantDraft => {
    const found = policy.grants.find((g) => g.grantId === grantId);
    const capStroops =
      typeof found?.capStroops === "bigint" ? found.capStroops : 4_000_000n;
    const maxStroops =
      typeof found?.maxPerPaymentStroops === "bigint"
        ? found.maxPerPaymentStroops
        : 2_000_000n;
    let pairMode: PairMode = "active";
    if (found?.pairApproved === false) {
      pairMode = "omitted";
    } else if (found?.revokePairAfterGrant === true) {
      pairMode = "revoked";
    }
    return {
      grantId,
      agent,
      vendor,
      capText: formatStroopsToDecimal(capStroops),
      maxPerPaymentText: formatStroopsToDecimal(maxStroops),
      pairMode,
    };
  };

  return {
    presetId,
    fundedText: formatStroopsToDecimal(
      typeof presetInput.fundedStroops === "bigint" ? presetInput.fundedStroops : 10_000_000n,
    ),
    policyA: {
      label: presetInput.policyA.label,
      research: toGrantDraft(
        "research",
        props.actors.research.address,
        props.actors.vendor_research.address,
        presetInput.policyA,
      ),
      vision: toGrantDraft(
        "vision",
        props.actors.vision.address,
        props.actors.vendor_vision.address,
        presetInput.policyA,
      ),
    },
    policyB: {
      label: presetInput.policyB.label,
      research: toGrantDraft(
        "research",
        props.actors.research.address,
        props.actors.vendor_research.address,
        presetInput.policyB,
      ),
      vision: toGrantDraft(
        "vision",
        props.actors.vision.address,
        props.actors.vendor_vision.address,
        presetInput.policyB,
      ),
    },
    workflow: presetInput.workflow,
  };
}

function validateAmountText(
  raw: string,
  fieldName: string,
  lang: Lang,
): { ok: true; stroops: bigint } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (containsSecretShapedValue(trimmed)) {
    return {
      ok: false,
      error: tx(
        lang,
        `${fieldName}: secret-shaped value blocked.`,
        `${fieldName}: gizli anahtar biçimli değer engellendi.`,
      ),
    };
  }
  if (trimmed.length === 0) {
    return {
      ok: false,
      error: tx(
        lang,
        `${fieldName} is required (7-decimal amount, e.g. 0.25).`,
        `${fieldName} zorunludur (7 ondalıklı tutar, örn. 0.25).`,
      ),
    };
  }
  try {
    const stroops = parseDecimalToStroops(trimmed);
    return { ok: true, stroops };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `${fieldName}: ${err.message}`
          : tx(
              lang,
              `${fieldName} must be a non-negative 7-decimal string.`,
              `${fieldName} negatif olmayan 7 ondalıklı bir sayı olmalıdır.`,
            ),
    };
  }
}

function buildPolicyFromDraft(
  draft: EditablePolicyDraft,
  sideName: string,
  grantExpiry: number,
  errors: Record<string, string>,
  prefix: "a" | "b",
  lang: Lang,
): PolicyConfig | null {
  if (containsSecretShapedValue(draft.label)) {
    errors[`${prefix}_label`] = tx(
      lang,
      "Secret-shaped text is blocked in policy label.",
      "Kural etiketinde gizli anahtar biçimli metin engellendi.",
    );
  } else if (draft.label.trim().length === 0) {
    errors[`${prefix}_label`] = tx(
      lang,
      `${sideName} label is required.`,
      `${sideName} etiketi zorunludur.`,
    );
  }

  const resCap = validateAmountText(
    draft.research.capText,
    tx(lang, "Research Cap", "Araştırma Üst Limiti"),
    lang,
  );
  if (!resCap.ok) errors[`${prefix}_res_cap`] = resCap.error;

  const resMax = validateAmountText(
    draft.research.maxPerPaymentText,
    tx(lang, "Research Max/Tx", "Araştırma İşlem Başına Limit"),
    lang,
  );
  if (!resMax.ok) errors[`${prefix}_res_max`] = resMax.error;

  const visCap = validateAmountText(
    draft.vision.capText,
    tx(lang, "Vision Cap", "Görsel Üst Limiti"),
    lang,
  );
  if (!visCap.ok) errors[`${prefix}_vis_cap`] = visCap.error;

  const visMax = validateAmountText(
    draft.vision.maxPerPaymentText,
    tx(lang, "Vision Max/Tx", "Görsel İşlem Başına Limit"),
    lang,
  );
  if (!visMax.ok) errors[`${prefix}_vis_max`] = visMax.error;

  if (!resCap.ok || !resMax.ok || !visCap.ok || !visMax.ok || errors[`${prefix}_label`]) {
    return null;
  }

  return {
    label: draft.label.trim(),
    grants: [
      {
        grantId: draft.research.grantId,
        agent: draft.research.agent,
        vendor: draft.research.vendor,
        capStroops: resCap.stroops,
        maxPerPaymentStroops: resMax.stroops,
        expiry: grantExpiry,
        pairApproved: draft.research.pairMode !== "omitted",
        revokePairAfterGrant: draft.research.pairMode === "revoked",
      },
      {
        grantId: draft.vision.grantId,
        agent: draft.vision.agent,
        vendor: draft.vision.vendor,
        capStroops: visCap.stroops,
        maxPerPaymentStroops: visMax.stroops,
        expiry: grantExpiry,
        pairApproved: draft.vision.pairMode !== "omitted",
        revokePairAfterGrant: draft.vision.pairMode === "revoked",
      },
    ],
  };
}

export default function PolicyComparePanel(props: PolicyComparePanelProps) {
  const { lang, t } = useUiPreferences();
  const baseId = useId();
  const [draft, setDraft] = useState<CompareDraftState>(() =>
    draftFromPreset("strict_vs_permissive_max_tx", props),
  );
  const [exportFeedback, setExportFeedback] = useState<{ text: string; isError: boolean }>({
    text: "",
    isError: false,
  });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAnnouncedRef = useRef<string>("");

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const announceStatus = (rawText: string, isError: boolean) => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    let text = rawText;
    if (text === lastAnnouncedRef.current) {
      text = `${text}\u00A0`;
    }
    lastAnnouncedRef.current = text;
    setExportFeedback({ text, isError });
    timerRef.current = setTimeout(() => {
      setExportFeedback({ text: "", isError: false });
      timerRef.current = null;
    }, 3200);
  };

  const activePresetMeta = useMemo(
    () =>
      POLICY_COMPARE_PRESETS.find((p) => p.id === draft.presetId) ??
      POLICY_COMPARE_PRESETS[0],
    [draft.presetId],
  );

  const evaluation = useMemo<{
    fieldErrors: Record<string, string>;
    comparison: PolicyComparisonResult | null;
    jsonText: string | null;
    errorMessage: string | null;
  }>(() => {
    const fieldErrors: Record<string, string> = {};
    const fundedParsed = validateAmountText(
      draft.fundedText,
      tx(lang, "Shared Funded Budget", "Ortak Fonlanan Bütçe"),
      lang,
    );
    if (!fundedParsed.ok) {
      fieldErrors.funded = fundedParsed.error;
    }

    const policyA = buildPolicyFromDraft(
      draft.policyA,
      tx(lang, "Policy A", "Kural A"),
      props.grantExpiry,
      fieldErrors,
      "a",
      lang,
    );
    const policyB = buildPolicyFromDraft(
      draft.policyB,
      tx(lang, "Policy B", "Kural B"),
      props.grantExpiry,
      fieldErrors,
      "b",
      lang,
    );

    if (!fundedParsed.ok || !policyA || !policyB) {
      return {
        fieldErrors,
        comparison: null,
        jsonText: null,
        errorMessage: tx(
          lang,
          "Fix highlighted input validation errors to run policy comparison.",
          "Kural karşılaştırmasını çalıştırmak için işaretli giriş doğrulama hatalarını düzeltin.",
        ),
      };
    }

    try {
      const comparison = comparePolicies({
        contractId: props.contractId,
        assetContractId: props.assetContractId,
        owner: props.actors.owner.address,
        manager: props.actors.manager.address,
        missionExpiry: props.missionExpiry,
        initialNow: BigInt(props.grantExpiry) - 3600n,
        fundedStroops: fundedParsed.stroops,
        policyA,
        policyB,
        workflow: draft.workflow,
      });
      const jsonText = serializePolicyCompareJson(comparison);
      return { fieldErrors, comparison, jsonText, errorMessage: null };
    } catch (err) {
      return {
        fieldErrors,
        comparison: null,
        jsonText: null,
        errorMessage:
          err instanceof Error
            ? err.message
            : tx(lang, "Failed to run policy comparison.", "Kural karşılaştırması çalıştırılamadı."),
      };
    }
  }, [
    draft.fundedText,
    draft.policyA,
    draft.policyB,
    draft.workflow,
    lang,
    props.actors.manager.address,
    props.actors.owner.address,
    props.assetContractId,
    props.contractId,
    props.grantExpiry,
    props.missionExpiry,
  ]);

  const selectPreset = (presetId: PolicyComparePresetId) => {
    setDraft(draftFromPreset(presetId, props));
    setExportFeedback({ text: "", isError: false });
  };

  const mirrorAToB = () => {
    setDraft((prev) => ({
      ...prev,
      policyB: {
        label: `${prev.policyA.label} (Mirror)`,
        research: { ...prev.policyA.research },
        vision: { ...prev.policyA.vision },
      },
    }));
    setExportFeedback({ text: "", isError: false });
  };

  const updatePolicyGrant = (
    side: "policyA" | "policyB",
    workerKey: "research" | "vision",
    patch: Partial<EditableGrantDraft>,
  ) => {
    setDraft((prev) => ({
      ...prev,
      [side]: {
        ...prev[side],
        [workerKey]: {
          ...prev[side][workerKey],
          ...patch,
        },
      },
    }));
  };

  const handleCopyJson = async () => {
    if (!evaluation.jsonText) {
      announceStatus(
        evaluation.errorMessage ??
          t(
            "Blocked export: invalid or secret-contaminated comparison.",
            "Dışa aktarım engellendi: geçersiz veya gizli veri içeren karşılaştırma.",
          ),
        true,
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(evaluation.jsonText);
      announceStatus(t("Copied comparison JSON", "Karşılaştırma JSON kopyalandı"), false);
    } catch {
      announceStatus(
        t(
          "Copy failed — use Download Comparison JSON",
          "Kopyalama başarısız — Karşılaştırma JSON İndir düğmesini kullanın",
        ),
        true,
      );
    }
  };

  const handleDownloadJson = () => {
    if (!evaluation.jsonText) {
      announceStatus(
        evaluation.errorMessage ??
          t(
            "Blocked download: invalid or secret-contaminated comparison.",
            "İndirme engellendi: geçersiz veya gizli veri içeren karşılaştırma.",
          ),
        true,
      );
      return;
    }
    const blob = new Blob([evaluation.jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `float402-policy-compare-${draft.presetId}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    announceStatus(
      t(
        `Downloaded float402-policy-compare-${draft.presetId}.json`,
        `float402-policy-compare-${draft.presetId}.json indirildi`,
      ),
      false,
    );
  };

  const comparison = evaluation.comparison;
  const headingId = `${baseId}-heading`;
  const tableCaptionId = `${baseId}-table-caption`;

  const renderPolicyEditor = (
    side: "policyA" | "policyB",
    prefix: "a" | "b",
    legendText: string,
    policyOutcome: PolicyComparisonResult["policyA"] | null,
  ) => {
    const policyDraft = draft[side];
    const labelId = `${baseId}-${prefix}-label`;
    const labelErrId = `${baseId}-${prefix}-label-err`;

    const setupFailure = policyOutcome?.setupSteps.find((st) => !st.ok) ?? null;

    const renderWorkerBlock = (
      workerKey: "research" | "vision",
      workerTitle: string,
    ) => {
      const g = policyDraft[workerKey];
      const wShort = workerKey === "research" ? "res" : "vis";
      const capId = `${baseId}-${prefix}-${wShort}-cap`;
      const capErrId = `${baseId}-${prefix}-${wShort}-cap-err`;
      const maxId = `${baseId}-${prefix}-${wShort}-max`;
      const maxErrId = `${baseId}-${prefix}-${wShort}-max-err`;
      const pairId = `${baseId}-${prefix}-${wShort}-pair`;

      const capErr = evaluation.fieldErrors[`${prefix}_${wShort}_cap`];
      const maxErr = evaluation.fieldErrors[`${prefix}_${wShort}_max`];

      return (
        <div className={s.grantGroup}>
          <div className={s.grantTitle}>
            <span>{workerTitle}</span>
            <span
              className={`${s.statusTag} ${
                g.pairMode === "active"
                  ? s.tagOk
                  : g.pairMode === "revoked"
                    ? s.tagWarn
                    : s.tagFail
              }`}
            >
              {g.pairMode === "active"
                ? t("Pair Active", "Çift Aktif")
                : g.pairMode === "revoked"
                  ? t("Pair Revoked (#21 on Pay)", "Çift İptal (Ödemede #21)")
                  : t("Pair Omitted (#21 on Grant)", "Çift Hariç (Tahsiste #21)")}
            </span>
          </div>

          <div className={s.grantFields}>
            <div className={s.field}>
              <label className={s.label} htmlFor={capId}>
                {t(`Grant Cap (${props.assetSymbol})`, `Tahsis Üst Limiti (${props.assetSymbol})`)}
              </label>
              <input
                id={capId}
                name={`${prefix}_${wShort}_cap`}
                className={`${s.input} ${s.mono}`}
                type="text"
                inputMode="decimal"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={g.capText}
                aria-invalid={Boolean(capErr)}
                aria-describedby={capErr ? capErrId : undefined}
                onChange={(e) =>
                  updatePolicyGrant(side, workerKey, { capText: e.target.value })
                }
              />
              {capErr && (
                <span id={capErrId} className={s.fieldError}>
                  {capErr}
                </span>
              )}
            </div>

            <div className={s.field}>
              <label className={s.label} htmlFor={maxId}>
                {t(
                  `Max Per Payment (${props.assetSymbol})`,
                  `İşlem Başına Limit (${props.assetSymbol})`,
                )}
              </label>
              <input
                id={maxId}
                name={`${prefix}_${wShort}_max`}
                className={`${s.input} ${s.mono}`}
                type="text"
                inputMode="decimal"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={g.maxPerPaymentText}
                aria-invalid={Boolean(maxErr)}
                aria-describedby={maxErr ? maxErrId : undefined}
                onChange={(e) =>
                  updatePolicyGrant(side, workerKey, {
                    maxPerPaymentText: e.target.value,
                  })
                }
              />
              {maxErr && (
                <span id={maxErrId} className={s.fieldError}>
                  {maxErr}
                </span>
              )}
            </div>

            <div className={`${s.field} ${s.fieldFull}`}>
              <label className={s.label} htmlFor={pairId}>
                {t("Owner Allowlist Pair Status", "Şirket Sahibi İzin Listesi Çift Durumu")}
              </label>
              <select
                id={pairId}
                name={`${prefix}_${wShort}_pair`}
                className={s.select}
                value={g.pairMode}
                onChange={(e) =>
                  updatePolicyGrant(side, workerKey, {
                    pairMode: e.target.value as PairMode,
                  })
                }
              >
                <option value="active">{t("Active (Pair Approved)", "Aktif (Çift Onaylandı)")}</option>
                <option value="revoked">
                  {t(
                    "Revoked After Grant (Paused -> #21 PairNotApproved)",
                    "Tahsis Sonrası İptal (Duraklatıldı -> #21 PairNotApproved)",
                  )}
                </option>
                <option value="omitted">
                  {t(
                    "Omitted (Never Approved -> #21 Grant / #9 Pay)",
                    "Hariç (Hiç Onaylanmadı -> #21 Tahsis / #9 Ödeme)",
                  )}
                </option>
              </select>
            </div>
          </div>
        </div>
      );
    };

    const labelErr = evaluation.fieldErrors[`${prefix}_label`];

    return (
      <fieldset
        className={`${s.policyCard} ${prefix === "b" ? s.policyCardB : ""}`}
      >
        <legend className={s.policyLegend}>{legendText}</legend>

        <div className={s.policyHeadMeta}>
          <span className={s.sectionEyebrow}>
            {t("Isolated Sandbox Simulation", "İzole Deneme Alanı Simülasyonu")}
          </span>
          {policyOutcome && (
            <span
              className={`${s.statusTag} ${
                policyOutcome.setupOk ? s.tagOk : s.tagWarn
              }`}
            >
              {policyOutcome.setupOk
                ? t(
                    `Setup OK (${policyOutcome.finalState.grants.length} grants)`,
                    `Kurulum Tamam (${policyOutcome.finalState.grants.length} tahsis)`,
                  )
                : t(
                    `Setup Reject: ${setupFailure?.errorCode ?? "Constraint"}`,
                    `Kurulum Reddi: ${setupFailure?.errorCode ?? "Kısıt"}`,
                  )}
            </span>
          )}
        </div>

        <div className={s.field}>
          <label className={s.label} htmlFor={labelId}>
            {t("Policy Label", "Kural Etiketi")}
          </label>
          <input
            id={labelId}
            name={`${prefix}_label`}
            className={s.input}
            type="text"
            value={localizePolicyLabel(policyDraft.label, lang)}
            aria-invalid={Boolean(labelErr)}
            aria-describedby={labelErr ? labelErrId : undefined}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                [side]: { ...prev[side], label: e.target.value },
              }))
            }
          />
          {labelErr && (
            <span id={labelErrId} className={s.fieldError}>
              {labelErr}
            </span>
          )}
        </div>

        {renderWorkerBlock("research", t("Research Grant (research)", "Araştırma Tahsisi (research)"))}
        {renderWorkerBlock("vision", t("Vision Grant (vision)", "Görsel Tahsisi (vision)"))}
      </fieldset>
    );
  };

  const fundedId = `${baseId}-funded`;
  const fundedErrId = `${baseId}-funded-err`;
  const fundedErr = evaluation.fieldErrors.funded;

  return (
    <section
      id="policy-compare"
      className={s.compareSection}
      aria-labelledby={headingId}
    >
      {/* Prominent Simulation-Only Disclaimer */}
      <div className={s.modelBanner}>
        <div className={s.modelBannerTop}>
          <span className={`${s.modelBadge} ${s.mono}`}>
            {t(
              "MODEL / SIMULATION ONLY · Independent from Active Sandbox & On-Chain State",
              "YALNIZCA MODEL / SİMÜLASYON · Aktif Deneme Alanı ve Zincir Durumundan Bağımsız",
            )}
          </span>
          <span className={`${s.statusTag} ${s.tagNeutral}`}>
            {t("Simulation Model Only · Session Untouched", "Yalnızca Simülasyon · Oturum Değişmez")}
          </span>
        </div>
        {lang === "tr" ? (
          <p className={s.modelText}>
            Kural A ve Kural B&apos;yi yerel kural motoru üzerinden bağımsız anlık görüntülerde
            paralel çalıştırır. Burada parametre düzenlemek veya senaryo çalıştırmak yukarıdaki 3
            Kademeli Kural Deneme Alanı oturumunuzu değiştirmez, Soroban RPC isteği göndermez ve
            Testnet fonu taşımaz.
          </p>
        ) : (
          <p className={s.modelText}>
            Runs Policy A and Policy B in parallel on fresh immutable{" "}
            <span className={s.mono}>SandboxState</span> snapshots via{" "}
            <span className={s.mono}>policy-engine.mjs</span>. Editing parameters or running
            presets here never modifies your active 3-Tier Sandbox session above, never sends
            Soroban RPC requests, and never moves Testnet funds.
          </p>
        )}
      </div>

      <div className={s.headerRow}>
        <div>
          <h2 id={headingId} className={s.headingTitle}>
            {t(
              "6. Policy Compare (A vs B Counterfactual Simulator)",
              "6. Kural Karşılaştırma (A vs B Karşı-Olgusal Simülatör)",
            )}
          </h2>
          <p className={s.headingSub}>
            {t(
              "Test how alternative grant caps, per-payment ceilings, and Owner pair pauses change realizable spend, first divergent decision, and projected mission refund over the exact same worker workflow.",
              "Alternatif tahsis üst limitlerinin, işlem başına tavanların ve Şirket Sahibi çift duraklatmalarının aynı çalışan iş akışı üzerinde gerçekleşen harcamayı, ilk ayrışan kararı ve öngörülen görev iadesini nasıl değiştirdiğini test edin.",
            )}
          </p>
        </div>
      </div>

      {/* Presets + Shared Funded Budget */}
      <div className={s.presetBar}>
        <span className={s.sectionEyebrow}>
          {t(
            "Comparison Presets & Shared Initial Budget",
            "Karşılaştırma Senaryoları ve Ortak Başlangıç Bütçesi",
          )}
        </span>
        <div className={s.btnRow}>
          {POLICY_COMPARE_PRESETS.map((preset) => {
            const localizedPreset = getLocalizedComparePreset(preset, lang);
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={draft.presetId === preset.id}
                className={`${s.presetBtn} ${
                  draft.presetId === preset.id ? s.presetBtnActive : ""
                }`}
                onClick={() => selectPreset(preset.id)}
              >
                {localizedPreset.title}
              </button>
            );
          })}
          <button type="button" className={s.secondaryBtn} onClick={mirrorAToB}>
            {t("Mirror A → B", "A → B Kopyala")}
          </button>
          <button
            type="button"
            className={s.secondaryBtn}
            onClick={() => selectPreset(draft.presetId)}
          >
            {t("Reset Preset", "Senaryoyu Sıfırla")}
          </button>
        </div>
        <p className={s.presetDesc}>{getLocalizedComparePreset(activePresetMeta, lang).description}</p>

        <div className={s.grantFields}>
          <div className={s.field}>
            <label className={s.label} htmlFor={fundedId}>
              {t(
                `Shared Funded Mission Budget (${props.assetSymbol})`,
                `Ortak Fonlanan Görev Bütçesi (${props.assetSymbol})`,
              )}
            </label>
            <input
              id={fundedId}
              name="shared_funded_budget"
              className={`${s.input} ${s.mono}`}
              type="text"
              inputMode="decimal"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={draft.fundedText}
              aria-invalid={Boolean(fundedErr)}
              aria-describedby={fundedErr ? fundedErrId : undefined}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, fundedText: e.target.value }))
              }
            />
            {fundedErr && (
              <span id={fundedErrId} className={s.fieldError}>
                {fundedErr}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Editable Policy A & Policy B Controls */}
      <div className={s.policyGrid}>
        {renderPolicyEditor(
          "policyA",
          "a",
          t("Policy A (Baseline)", "Kural A (Temel)"),
          comparison?.policyA ?? null,
        )}
        {renderPolicyEditor(
          "policyB",
          "b",
          t("Policy B (Candidate)", "Kural B (Aday)"),
          comparison?.policyB ?? null,
        )}
      </div>

      {/* Identical Shared Worker Workflow */}
      <div className={s.workflowBox}>
        <span className={s.sectionEyebrow}>
          {t(
            `Identical Shared Worker Workflow (${draft.workflow.length} Sequential Operations)`,
            `Aynı Ortak Çalışan İş Akışı (${draft.workflow.length} Sıralı İşlem)`,
          )}
        </span>
        <ol className={s.workflowChips}>
          {draft.workflow.map((step, idx) => (
            <li key={step.opId} className={`${s.workflowChip} ${s.mono}`}>
              #{idx + 1} {localizeWorkflowStepLabel(step.label, lang)}
              {typeof step.amountStroops === "bigint"
                ? ` (${formatStroopsToDecimal(step.amountStroops)} ${props.assetSymbol})`
                : ""}
            </li>
          ))}
        </ol>
      </div>

      {evaluation.errorMessage && !comparison && (
        <div className={`${s.divergenceCard} ${s.tagFail}`} role="alert">
          <p className={s.divergenceSummary}>{evaluation.errorMessage}</p>
        </div>
      )}

      {comparison && (
        <>
          {/* Side-by-Side Summary Metrics */}
          <div
            className={s.metricsGrid}
            aria-label={t("Policy A and B summary metrics", "Kural A ve B özet metrikleri")}
          >
            <div className={s.metricCard}>
              <div className={s.metricTitle}>
                {t("Realizable Total Spend", "Gerçekleşen Toplam Harcama")}
              </div>
              <div className={s.metricPair}>
                <div>
                  <span className={s.metricSideLabel}>{t("Policy A", "Kural A")}</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyA.realizedSpentStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
                <div>
                  <span className={s.metricSideLabel}>{t("Policy B", "Kural B")}</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyB.realizedSpentStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
              </div>
              <div className={s.metricDeltaRow}>
                <span>{t("Spend Delta (B - A)", "Harcama Farkı (B - A)")}</span>
                <strong className={`${s.deltaHighlight} ${s.mono}`}>
                  {formatSignedDelta(comparison.deltas.spentDeltaStroops, props.assetSymbol)}
                </strong>
              </div>
            </div>

            <div className={s.metricCard}>
              <div className={s.metricTitle}>
                {t("Remaining Budget (Unlocked + Allocated)", "Kalan Bütçe (Serbest + Tahsisli)")}
              </div>
              <div className={s.metricPair}>
                <div>
                  <span className={s.metricSideLabel}>{t("Policy A", "Kural A")}</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyA.remainingTotalStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
                <div>
                  <span className={s.metricSideLabel}>{t("Policy B", "Kural B")}</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyB.remainingTotalStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
              </div>
              <div className={s.metricDeltaRow}>
                <span>{t("Remaining Delta (B - A)", "Kalan Farkı (B - A)")}</span>
                <strong className={`${s.deltaHighlight} ${s.mono}`}>
                  {formatSignedDelta(
                    comparison.deltas.remainingTotalDeltaStroops,
                    props.assetSymbol,
                  )}
                </strong>
              </div>
            </div>

            <div className={s.metricCard}>
              <div className={s.metricTitle}>
                {t(
                  "Projected End-of-Mission Refund & Delta",
                  "Öngörülen Görev Sonu İadesi ve Fark",
                )}
              </div>
              <div className={s.metricPair}>
                <div>
                  <span className={s.metricSideLabel}>
                    {t("Policy A Lifecycle Refund", "Kural A Yaşam Döngüsü İadesi")}
                  </span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyA.projectedRefundStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
                <div>
                  <span className={s.metricSideLabel}>
                    {t("Policy B Lifecycle Refund", "Kural B Yaşam Döngüsü İadesi")}
                  </span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyB.projectedRefundStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
              </div>
              <div className={s.metricDeltaRow}>
                <span>
                  {t(
                    "Projected Refund Delta (B - A; funded - spent)",
                    "Öngörülen İade Farkı (B - A; fonlanan - harcanan)",
                  )}
                </span>
                <strong className={`${s.deltaHighlight} ${s.mono}`}>
                  {formatSignedDelta(comparison.deltas.refundDeltaStroops, props.assetSymbol)}
                </strong>
              </div>
            </div>
          </div>

          <div className={s.invariantStrip}>
            <div className={s.btnRow}>
              <span
                className={`${s.statusTag} ${
                  comparison.policyA.finalInvariantOk && comparison.policyB.finalInvariantOk
                    ? s.tagOk
                    : s.tagFail
                }`}
              >
                {comparison.policyA.finalInvariantOk && comparison.policyB.finalInvariantOk
                  ? t(
                      "ALL STEPS INVARIANT OK (7-DEC BIGINT)",
                      "TÜM ADIMLARDA MUHASEBE DENGESİ TAMAM (7 ONDALIK)",
                    )
                  : t("INVARIANT MISMATCH", "MUHASEBE DENGESİ UYUŞMAZLIĞI")}
              </span>
              <span className={s.mono}>
                {t("Accepted:", "Onaylanan:")} A {comparison.policyA.acceptedCount}/
                {comparison.workflowLength} vs B {comparison.policyB.acceptedCount}/
                {comparison.workflowLength} ({t("delta", "fark")}{" "}
                {comparison.deltas.acceptedStepsDelta > 0
                  ? `+${comparison.deltas.acceptedStepsDelta}`
                  : comparison.deltas.acceptedStepsDelta}
                )
              </span>
            </div>
            <span className={s.mono}>
              {t("Funded", "Fonlanan")}{" "}
              {formatStroopsToDecimal(comparison.initialConditions.fundedStroops)}{" "}
              {props.assetSymbol} · {t("Local Preflight", "Yerel Ön Kontrol")}
            </span>
          </div>

          {/* First Divergent Decision Callout */}
          <div
            className={`${s.divergenceCard} ${
              comparison.firstDivergence === null ? s.divergenceCardMatch : ""
            }`}
            role="region"
            aria-label={t("First divergent decision", "İlk ayrışan karar")}
          >
            <div className={s.divergenceHead}>
              <h3 className={s.divergenceTitle}>
                {comparison.firstDivergence
                  ? t(
                      `First Divergent Decision · Step #${comparison.firstDivergence.stepIndex + 1} (${comparison.firstDivergence.opId})`,
                      `İlk Ayrışan Karar · Adım #${comparison.firstDivergence.stepIndex + 1} (${comparison.firstDivergence.opId})`,
                    )
                  : t(
                      "First Divergent Decision · None (Same Workflow Decisions, Spend & Refund)",
                      "İlk Ayrışan Karar · Yok (Aynı İş Akışı Kararları, Harcama ve İade)",
                    )}
              </h3>
              <span
                className={`${s.statusTag} ${
                  comparison.firstDivergence || comparison.reservationSummary?.reservationDiffers
                    ? s.tagWarn
                    : s.tagOk
                } ${s.mono}`}
              >
                {comparison.firstDivergence
                  ? `A: ${comparison.firstDivergence.policyACode ?? t("OK", "ONAYLANDI")} vs B: ${comparison.firstDivergence.policyBCode ?? t("OK", "ONAYLANDI")}`
                  : comparison.reservationSummary?.reservationDiffers
                    ? t("Same Spend · Reservation Differs", "Aynı Harcama · Rezerv Farklı")
                    : t("0 Deltas", "0 Fark")}
              </span>
            </div>
            <p className={s.divergenceSummary}>
              {comparison.firstDivergence
                ? t(
                    comparison.firstDivergence.summary,
                    `Adım #${comparison.firstDivergence.stepIndex + 1} (${comparison.firstDivergence.opId}) noktasında ilk ayrışma oluştu: Kural A = ${comparison.firstDivergence.policyACode ?? "ONAYLANDI"}, Kural B = ${comparison.firstDivergence.policyBCode ?? "ONAYLANDI"}.`,
                  )
                : comparison.reservationSummary?.reservationDiffers
                  ? t(
                      `Policy A and Policy B produced the same workflow decisions, realized spend, and lifecycle refund, while differing in reserve allocation: Unlocked Reserve Delta (B - A) ${formatSignedDelta(comparison.reservationSummary.remainingUnlockedDeltaStroops, props.assetSymbol)} · Allocated Grant Cap Delta (B - A) ${formatSignedDelta(comparison.reservationSummary.remainingAllocatedDeltaStroops, props.assetSymbol)}.`,
                      `Kural A ve Kural B aynı iş akışı kararlarını, gerçekleşen harcamayı ve yaşam döngüsü iadesini üretti; ancak rezerv dağılımında ayrıştı: Serbest Rezerv Farkı (B - A) ${formatSignedDelta(comparison.reservationSummary.remainingUnlockedDeltaStroops, props.assetSymbol)} · Tahsisli Üst Limit Farkı (B - A) ${formatSignedDelta(comparison.reservationSummary.remainingAllocatedDeltaStroops, props.assetSymbol)}.`,
                    )
                  : t(
                      "Policy A and Policy B produced identical workflow decisions, reserve allocations, realized spend, and lifecycle refund.",
                      "Kural A ve Kural B aynı iş akışı kararlarını, rezerv dağılımlarını, gerçekleşen harcamayı ve yaşam döngüsü iadesini üretti.",
                    )}
            </p>
            {comparison.firstDivergence && (
              <div className={s.divergenceReasons}>
                <div className={s.reasonBox}>
                  <strong>{localizePolicyLabel(comparison.policyA.label, lang)}:</strong>{" "}
                  {localizeCompareReason(
                    comparison.firstDivergence.policyAReason,
                    comparison.firstDivergence.policyACode,
                    lang,
                  )}
                </div>
                <div className={s.reasonBox}>
                  <strong>{localizePolicyLabel(comparison.policyB.label, lang)}:</strong>{" "}
                  {localizeCompareReason(
                    comparison.firstDivergence.policyBReason,
                    comparison.firstDivergence.policyBCode,
                    lang,
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Step-by-Step Comparison Table */}
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={tableCaptionId}
            className={s.tableWrap}
          >
            <table className={s.compareTable}>
              <caption id={tableCaptionId}>
                {t(
                  `Step-by-step Policy A vs Policy B decisions (${comparison.workflowLength} shared operations)`,
                  `Adım adım Kural A vs Kural B kararları (${comparison.workflowLength} ortak işlem)`,
                )}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("Step", "Adım")}</th>
                  <th scope="col">{t("Action & Amount", "İşlem ve Tutar")}</th>
                  <th scope="col">{localizePolicyLabel(comparison.policyA.label, lang)}</th>
                  <th scope="col">{localizePolicyLabel(comparison.policyB.label, lang)}</th>
                  <th scope="col">{t("Comparison", "Karşılaştırma")}</th>
                </tr>
              </thead>
              <tbody>
                {comparison.policyA.steps.map((stepA, idx) => {
                  const stepB = comparison.policyB.steps[idx];
                  const wfStep = draft.workflow[idx];
                  const diverged =
                    stepA.ok !== stepB.ok ||
                    stepA.errorKind !== stepB.errorKind ||
                    stepA.errorCode !== stepB.errorCode;
                  const isFirstDivergence =
                    comparison.firstDivergence?.stepIndex === idx;
                  const amtText =
                    typeof wfStep?.amountStroops === "bigint"
                      ? `${formatStroopsToDecimal(wfStep.amountStroops)} ${props.assetSymbol}`
                      : typeof wfStep?.amount === "string"
                        ? `${wfStep.amount} ${props.assetSymbol}`
                        : "—";

                  return (
                    <tr
                      key={stepA.opId}
                      className={diverged ? s.divergentRow : undefined}
                    >
                      <th scope="row" className={s.mono}>
                        #{idx + 1} · {stepA.opId}
                      </th>
                      <td>
                        <div>
                          <strong>{localizeWorkflowStepLabel(stepA.label, lang)}</strong>
                        </div>
                        <div className={`${s.cellReason} ${s.mono}`}>
                          {localizeActionName(stepA.action, lang)} · {amtText}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`${s.statusTag} ${
                            stepA.ok
                              ? s.tagOk
                              : stepA.errorKind === "contract_rule"
                                ? s.tagFail
                                : s.tagWarn
                          } ${s.mono}`}
                        >
                          {stepA.ok ? t("OK", "ONAYLANDI") : stepA.errorCode ?? t("REJECTED", "REDDEDİLDİ")}
                        </span>
                        <div className={s.cellReason}>
                          {localizeCompareReason(stepA.reason, stepA.errorCode, lang)}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`${s.statusTag} ${
                            stepB.ok
                              ? s.tagOk
                              : stepB.errorKind === "contract_rule"
                                ? s.tagFail
                                : s.tagWarn
                          } ${s.mono}`}
                        >
                          {stepB.ok ? t("OK", "ONAYLANDI") : stepB.errorCode ?? t("REJECTED", "REDDEDİLDİ")}
                        </span>
                        <div className={s.cellReason}>
                          {localizeCompareReason(stepB.reason, stepB.errorCode, lang)}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`${s.statusTag} ${
                            isFirstDivergence
                              ? s.tagWarn
                              : diverged
                                ? s.tagFail
                                : s.tagNeutral
                          } ${s.mono}`}
                        >
                          {isFirstDivergence
                            ? t("FIRST DIVERGENCE", "İLK AYRIŞMA")
                            : diverged
                              ? t("DIVERGED", "AYRIŞTI")
                              : t("MATCH", "EŞLEŞTİ")}
                        </span>
                        <div className={s.cellReason}>
                          {stepA.invariantOk && stepB.invariantOk
                            ? t("Balance OK (A & B)", "Denge Tamam (A ve B)")
                            : t("Balance Mismatch", "Denge Uyuşmazlığı")}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Copy & Download Comparison JSON */}
          <div className={s.exportBar}>
            <div className={s.btnRow}>
              <button
                type="button"
                className={s.primaryBtn}
                disabled={!evaluation.jsonText}
                onClick={() => void handleCopyJson()}
              >
                {t("Copy Comparison JSON", "Karşılaştırma JSON Kopyala")}
              </button>
              <button
                type="button"
                className={s.secondaryBtn}
                disabled={!evaluation.jsonText}
                onClick={handleDownloadJson}
              >
                {t("Download Comparison JSON", "Karşılaştırma JSON İndir")}
              </button>
            </div>
            <div
              role="status"
              aria-live="polite"
              className={`${s.statusText} ${
                exportFeedback.isError ? s.statusTextError : ""
              }`}
            >
              {exportFeedback.text}
            </div>
            {evaluation.jsonText && (
              <details className={s.jsonDetails}>
                <summary className={s.jsonSummary}>
                  {t(
                    "Inspect Comparison JSON (Secret-Guarded BigInt Output)",
                    "Karşılaştırma JSON İncele (Gizli Veri Korumalı BigInt Çıktısı)",
                  )}
                </summary>
                <pre className={`${s.jsonPre} ${s.mono}`}>
                  {evaluation.jsonText}
                </pre>
              </details>
            )}
          </div>
        </>
      )}
    </section>
  );
}
