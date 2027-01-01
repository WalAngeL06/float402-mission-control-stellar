"use client";

import { useMemo, useState } from "react";
import { pickText, tx, type Lang, type LocalizedText } from "@/lib/i18n";
import {
  localizeDecisionMessage,
  missionDisplayStatus,
  type MissionDisplayStatus,
} from "@/lib/sandbox/decision-i18n";
import { useUiPreferences } from "@/lib/ui-preferences";
import {
  computeGrantView,
  createSandboxState,
  evaluateOperation,
  exportSandboxToManifest,
  formatStroopsToDecimal,
  MAX_APPROVED_PAIRS,
  MAX_GRANTS,
  parseDecimalToStroops,
  simulateMissionPlan,
  UNSUPPORTED_IN_LOCAL_ENGINE,
  validateMissionManifest,
} from "@/lib/sandbox/policy-engine.mjs";
import type {
  OperationDecision,
  RawOperationInput,
  SandboxGrantView,
  SandboxState,
} from "@/lib/sandbox/policy-engine";
import {
  buildRedactedSecretLogFields,
  compareSandboxAndReplayStates,
  containsSecretShapedValue,
  guardManifestTextForRelease,
  planSandboxProbe,
  resolveActorAlias,
  sanitizeExportableOperations,
} from "@/lib/sandbox/sandbox-export";
import type { RecordedSandboxOp, SandboxProbeId } from "@/lib/sandbox/sandbox-export";
import { MissionShell } from "@/components/mission-shell";
import PolicyComparePanel from "@/components/policy-compare-panel";
import s from "@/app/sandbox/sandbox.module.css";

export type SandboxActorSummary = {
  alias: string;
  address: string;
  role: string;
};

export type MissionSandboxProps = {
  contractId: string;
  assetContractId: string;
  assetSymbol: string;
  explorerBase: string;
  missionExpiry: number;
  grantExpiry: number;
  actors: Record<
    "owner" | "manager" | "research" | "vision" | "vendor_research" | "vendor_vision",
    SandboxActorSummary
  >;
};

type PresetId = "active_1_usdc" | "clean_unfunded" | "expired_boundary";
type LogFilter = "all" | "ok" | "contract_rule" | "local_planner";
type DecisionOutcomeKind = "ok" | "contract_rule" | "local_planner" | "clock";

type RecordedOpEntry = RecordedSandboxOp;

type MaybeLocalized = string | LocalizedText;

function renderLocalized(lang: Lang, value: MaybeLocalized): string {
  return typeof value === "string" ? value : pickText(lang, value);
}

type DecisionLogEntry = {
  id: number;
  step: number;
  outcome: DecisionOutcomeKind;
  badgeText: MaybeLocalized;
  actionLabel: MaybeLocalized;
  actorLabel: MaybeLocalized;
  sourceAccountLabel: string;
  message: MaybeLocalized;
  affectedSummary: MaybeLocalized;
  postCloseRefundSummary: MaybeLocalized | null;
  timestampUtc: string;
};

type SandboxSession = {
  preset: PresetId;
  initialNow: bigint;
  state: SandboxState;
  recordedOps: RecordedOpEntry[];
  logs: DecisionLogEntry[];
  invoiceSeq: number;
  nextLogId: number;
  nextOpSeq: number;
};

function shortAddr(addr: string, head = 6, tail = 4): string {
  if (addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

function formatEpochUtc(epochSec: bigint): string {
  const ms = Number(epochSec) * 1000;
  if (!Number.isFinite(ms)) return `t=${epochSec.toString()}`;
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

function formatDeltaDuration(seconds: bigint, lang: Lang): string {
  if (seconds <= 0n) return tx(lang, "expired", "süresi doldu");
  const totalSec = Number(seconds);
  if (!Number.isFinite(totalSec)) return `>${seconds.toString()}s`;
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3_600);
  const mins = Math.floor((totalSec % 3_600) / 60);
  if (days > 0) return tx(lang, `${days}d ${hours}h left`, `${days}g ${hours}s kaldı`);
  if (hours > 0) return tx(lang, `${hours}h ${mins}m left`, `${hours}s ${mins}dk kaldı`);
  return tx(lang, `${Math.max(1, mins)}m left`, `${Math.max(1, mins)}dk kaldı`);
}

function makeDeterministicInvoiceHex(seq: number): string {
  let hex = "";
  for (let i = 0; i < 32; i += 1) {
    const byte = (0x5a * 29 + seq * 17 + i * 13) & 0xff;
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

function missionStatusLabel(status: MissionDisplayStatus, lang: Lang): string {
  if (status === "active") return tx(lang, "ACTIVE", "AKTİF");
  if (status === "expired") return tx(lang, "EXPIRED", "SÜRESİ DOLDU");
  if (status === "closed") return tx(lang, "CLOSED", "KAPALI");
  return tx(lang, "UNFUNDED", "FONLANMADI");
}

function grantStatusText(status: number, lang: Lang): string {
  if (status === 1) return tx(lang, "REVOKED", "İPTAL EDİLDİ");
  if (status === 2) return tx(lang, "EXPIRED", "SÜRESİ DOLDU");
  if (status === 3) return tx(lang, "EXHAUSTED", "TÜKENDİ");
  return tx(lang, "ACTIVE", "AKTİF");
}

function getUnsupportedReason(code: number, fallback: string, lang: Lang): string {
  if (lang !== "tr") return fallback;
  switch (code) {
    case 1:
      return "Yerel ön kontrol, açıkça verilen veya yeni modellenen bir MissionState üzerinde çalışır; dağıtılmış bir Soroban örneğinin gerçekten başlatılmış DataKey::Mission depolamasına sahip olduğunu kanıtlamak için Soroban RPC incelemesi gerekir.";
    case 2:
      return "__constructor dağıtım sırasında (createContractV2) canlı defter zaman damgasına göre bir kez çalışır; yerel ön kontrol sözleşme dağıtım işlemlerini değil dağıtım sonrası çağrıları modeller.";
    case 17:
      return "JavaScript BigInt sınırsız duyarlılık kullanırken zincir üstü Soroban sözleşme muhasebesi sınırlı Rust i128/u32 taşma kontrollü aritmetik uygular; taşma sınırları yalnızca Soroban yürütmesiyle kanıtlanır.";
    case 20:
      return "Yerel ön kontrol, harici Stellar Asset Contract (SAC) çalıştırmadan MissionVault durumunu modeller; gerçek token bakiyeleri, trustline bayrakları, ihraççı dondurma/geri alma ve transfer farkları Soroban RPC simülasyonu veya zincir üstü mutabakat gerektirir.";
    default:
      return fallback;
  }
}

function getLocalizedProbeHint(
  probeId: SandboxProbeId,
  ready: boolean,
  enHint: string,
  lang: Lang,
): string {
  if (lang !== "tr") return enHint;
  if (!ready) {
    switch (probeId) {
      case "valid_payment":
        return "Ön koşul sağlanmadı: aktif görev, onaylı çift ve harcanabilir tahsis üst limiti gerekir.";
      case "wrong_vendor":
        return "Ön koşul sağlanmadı: aktif bir görevde tedarikçi uyuşmazlığı testi için geçerli tahsis gerekir.";
      case "exceeds_max_per_tx":
        return "Ön koşul sağlanmadı: işlem başına limit testi için aktif bir tahsis gerekir.";
      case "exceeds_remaining_cap":
        return "Ön koşul sağlanmadı: kalan üst limit testi için aktif bir tahsis gerekir.";
      case "duplicate_invoice":
        return "Ön koşul sağlanmadı: mükerrer fatura testi için önce en az bir geçerli ödeme yapılmış olmalıdır.";
      case "revoked_or_unapproved_pair":
        return "Ön koşul sağlanmadı: çift duraklatma/onaysız çift testi için uygun bir tahsis veya çift gerekir.";
      case "wrong_actor":
        return "Ön koşul sağlanmadı: yetkisiz aktör koruması testi mevcut durumda uygulanamıyor.";
      case "post_close_vs_missing_grant":
        return "Ön koşul sağlanmadı: kapatma sonrası veya eksik tahsis testi için uygun durum gerekir.";
    }
  }
  switch (probeId) {
    case "valid_payment":
      return "Aktif tahsis üzerinden onaylı tedarikçiye sınır içi geçerli ödeme yürütür.";
    case "wrong_vendor":
      return "Bağlı olmayan tedarikçi adresiyle ödeme dener → #13 InvalidVendor.";
    case "exceeds_max_per_tx":
      return "İşlem başına limiti aşan tutarla ödeme dener → #14 ExceedsMaxPerPayment.";
    case "exceeds_remaining_cap":
      return "Kalan tahsis üst limitini aşan ödeme dener → #15 ExceedsGrantRemaining.";
    case "duplicate_invoice":
      return "Önceden ödenmiş 32 baytlık fatura kimliğini yeniden gönderir → #16 InvoiceAlreadyPaid.";
    case "revoked_or_unapproved_pair":
      return "Onaylı çifti duraklatır veya onaysız çiftle işlem dener → #21 PairNotApproved.";
    case "wrong_actor":
      return "Yetkisiz imzalayan ile işlem dener → yerel koruma LOCAL_WRONG_ACTOR.";
    case "post_close_vs_missing_grant":
      return "Görev kapatma sonrası ödeme (#4 MissionNotActive) veya eksik tahsis (#9 GrantNotFound) test eder.";
  }
}

function formatPct(part: bigint, whole: bigint): string {
  if (whole === 0n) return "0.00%";
  const bps = (part * 10_000n) / whole;
  const wholePct = (bps / 100n).toString(10);
  const fracPct = (bps % 100n).toString(10).padStart(2, "0");
  return `${wholePct}.${fracPct}%`;
}

function actorDisplayName(
  addr: string,
  actors: MissionSandboxProps["actors"],
  contractId: string,
): LocalizedText {
  if (addr === actors.owner.address) {
    return { en: `${actors.owner.alias} (Owner)`, tr: `${actors.owner.alias} (Şirket Sahibi)` };
  }
  if (addr === actors.manager.address) {
    return { en: `${actors.manager.alias} (Manager)`, tr: `${actors.manager.alias} (Yönetici)` };
  }
  if (addr === actors.research.address) {
    return { en: `${actors.research.alias} (Research)`, tr: `${actors.research.alias} (Araştırma Ajanı)` };
  }
  if (addr === actors.vision.address) {
    return { en: `${actors.vision.alias} (Vision)`, tr: `${actors.vision.alias} (Görsel Ajan)` };
  }
  if (addr === actors.vendor_research.address) {
    return {
      en: `${actors.vendor_research.alias} (Vendor Research)`,
      tr: `${actors.vendor_research.alias} (Araştırma Tedarikçisi)`,
    };
  }
  if (addr === actors.vendor_vision.address) {
    return {
      en: `${actors.vendor_vision.alias} (Vendor Vision)`,
      tr: `${actors.vendor_vision.alias} (Görsel Tedarikçisi)`,
    };
  }
  if (addr === contractId) {
    return {
      en: `Vault Contract (${shortAddr(addr)})`,
      tr: `Kasa Sözleşmesi (${shortAddr(addr)})`,
    };
  }
  const short = shortAddr(addr);
  return { en: short, tr: short };
}

function actorShortAlias(addr: string, actors: MissionSandboxProps["actors"]): string {
  return resolveActorAlias(addr, actors);
}

function describeAffectedAmounts(
  decision: OperationDecision,
  attemptedAmountText: string | null,
  assetSymbol: string,
): { affectedSummary: LocalizedText; postCloseRefundSummary: LocalizedText | null } {
  if (!decision.ok) {
    const attemptSuffixEn = attemptedAmountText ? ` (attempted ${attemptedAmountText} ${assetSymbol})` : "";
    const attemptSuffixTr = attemptedAmountText ? ` (denenen ${attemptedAmountText} ${assetSymbol})` : "";
    return {
      affectedSummary: {
        en: `0.00 ${assetSymbol} moved — state unchanged${attemptSuffixEn}`,
        tr: `0.00 ${assetSymbol} taşındı — durum değişmedi${attemptSuffixTr}`,
      },
      postCloseRefundSummary: null,
    };
  }
  const prev = decision.previousState;
  const next = decision.state;

  if (decision.action === "fund") {
    const delta = next.funded - prev.funded;
    const dec = formatStroopsToDecimal(delta);
    return {
      affectedSummary: {
        en: `+${dec} ${assetSymbol} funded & unlocked`,
        tr: `+${dec} ${assetSymbol} fonlandı ve serbest bırakıldı`,
      },
      postCloseRefundSummary: null,
    };
  }
  if (decision.action === "grant") {
    const delta = next.activeAllocated - prev.activeAllocated;
    const dec = formatStroopsToDecimal(delta);
    return {
      affectedSummary: {
        en: `${dec} ${assetSymbol} allocated (unlocked -> active)`,
        tr: `${dec} ${assetSymbol} tahsis edildi (serbest -> aktif)`,
      },
      postCloseRefundSummary: null,
    };
  }
  if (decision.action === "pay") {
    const delta = next.spent - prev.spent;
    const dec = formatStroopsToDecimal(delta);
    return {
      affectedSummary: {
        en: `${dec} ${assetSymbol} paid to vendor (active -> spent)`,
        tr: `${dec} ${assetSymbol} tedarikçiye ödendi (aktif -> harcandı)`,
      },
      postCloseRefundSummary: null,
    };
  }
  if (decision.action === "revoke") {
    const returned = next.unlocked - prev.unlocked;
    const dec = formatStroopsToDecimal(returned);
    return {
      affectedSummary: {
        en: `${dec} ${assetSymbol} reclaimed (active -> unlocked)`,
        tr: `${dec} ${assetSymbol} geri alındı (aktif -> serbest)`,
      },
      postCloseRefundSummary: null,
    };
  }
  if (decision.action === "close") {
    const refundedDelta = next.refunded - prev.refunded;
    const summary: LocalizedText = {
      en: `Refunded ${formatStroopsToDecimal(refundedDelta)} ${assetSymbol} (Unlocked ${formatStroopsToDecimal(prev.unlocked)} + Active ${formatStroopsToDecimal(prev.activeAllocated)})`,
      tr: `İade edildi: ${formatStroopsToDecimal(refundedDelta)} ${assetSymbol} (Serbest ${formatStroopsToDecimal(prev.unlocked)} + Aktif ${formatStroopsToDecimal(prev.activeAllocated)})`,
    };
    return {
      affectedSummary: summary,
      postCloseRefundSummary: summary,
    };
  }
  if (decision.action === "approve_pair") {
    return {
      affectedSummary: {
        en: "Whitelist pair added (0 funds moved)",
        tr: "İzin listesi çifti eklendi (0 fon taşındı)",
      },
      postCloseRefundSummary: null,
    };
  }
  return {
    affectedSummary: {
      en: "Whitelist pair paused/revoked (grant reserve frozen, 0 funds moved)",
      tr: "İzin listesi çifti duraklatıldı/iptal edildi (tahsis rezervi donduruldu, 0 fon taşındı)",
    },
    postCloseRefundSummary: null,
  };
}

function decisionToLogEntry(
  id: number,
  step: number,
  decision: OperationDecision,
  actionLabel: MaybeLocalized,
  sourceAccount: string,
  attemptedAmountText: string | null,
  props: MissionSandboxProps,
): DecisionLogEntry {
  const { affectedSummary, postCloseRefundSummary } = describeAffectedAmounts(
    decision,
    attemptedAmountText,
    props.assetSymbol,
  );

  let outcome: DecisionOutcomeKind = "ok";
  let badgeText: LocalizedText = { en: "OK", tr: "ONAYLANDI" };
  if (!decision.ok) {
    if (decision.errorKind === "contract_rule" && decision.contractError) {
      outcome = "contract_rule";
      badgeText = {
        en: `REJECTED — Contract Rule #${decision.contractError.code} (${decision.contractError.name})`,
        tr: `REDDEDİLDİ — Sözleşme Kuralı #${decision.contractError.code} (${decision.contractError.name})`,
      };
    } else {
      outcome = "local_planner";
      badgeText = {
        en: `BLOCKED — Local Planner Guard (${decision.localErrorCode ?? "LOCAL_ERROR"})`,
        tr: `ENGELLENDİ — Yerel Planlayıcı Koruması (${decision.localErrorCode ?? "LOCAL_ERROR"})`,
      };
    }
  }

  return {
    id,
    step,
    outcome,
    badgeText,
    actionLabel,
    actorLabel: actorDisplayName(sourceAccount, props.actors, props.contractId),
    sourceAccountLabel: shortAddr(sourceAccount),
    message: {
      en: decision.message,
      tr: localizeDecisionMessage(decision.message, decision.contractError?.code ?? null, "tr"),
    },
    affectedSummary,
    postCloseRefundSummary,
    timestampUtc: formatEpochUtc(decision.state.now),
  };
}

function buildPresetSession(preset: PresetId, props: MissionSandboxProps): SandboxSession {
  const nowStart = BigInt(props.grantExpiry) - 3600n;
  let state = createSandboxState({
    contractId: props.contractId,
    assetContractId: props.assetContractId,
    owner: props.actors.owner.address,
    manager: props.actors.manager.address,
    missionExpiry: BigInt(props.missionExpiry),
    now: nowStart,
    currentLedger: 0,
  });

  if (preset === "clean_unfunded") {
    return {
      preset,
      initialNow: nowStart,
      state,
      recordedOps: [],
      logs: [
        {
          id: 1,
          step: 0,
          outcome: "clock",
          badgeText: { en: "PRESET LOADED", tr: "SENARYO YÜKLENDİ" },
          actionLabel: { en: "Clean Unfunded Vault", tr: "Temiz Fonlanmamış Kasa" },
          actorLabel: { en: "Local Sandbox", tr: "Yerel Deneme Alanı" },
          sourceAccountLabel: shortAddr(props.contractId),
          message: {
            en: "Initialized empty MissionVault state (status = 0 UNFUNDED, 0 pairs, 0 grants). Approve pairs and fund in Tier 1.",
            tr: "Boş MissionVault durumu başlatıldı (durum = 0 FONLANMADI, 0 çift, 0 tahsis). 1. Kademede çiftleri onaylayın ve fonlayın.",
          },
          affectedSummary: {
            en: `0.00 ${props.assetSymbol} funded`,
            tr: `0.00 ${props.assetSymbol} fonlandı`,
          },
          postCloseRefundSummary: null,
          timestampUtc: formatEpochUtc(state.now),
        },
      ],
      invoiceSeq: 1,
      nextLogId: 2,
      nextOpSeq: 1,
    };
  }

  const visionExpiry =
    preset === "expired_boundary" ? BigInt(props.grantExpiry) + 86_400n : BigInt(props.grantExpiry);

  const setupOps: Array<{ op: RawOperationInput; label: string }> = [
    {
      label: "approve_pair (research)",
      op: {
        opId: "preset_approve_research",
        action: "approve_pair",
        actorAlias: props.actors.owner.alias,
        sourceAccount: props.actors.owner.address,
        agent: props.actors.research.address,
        vendor: props.actors.vendor_research.address,
        timestamp: nowStart.toString(),
      },
    },
    {
      label: "approve_pair (vision)",
      op: {
        opId: "preset_approve_vision",
        action: "approve_pair",
        actorAlias: props.actors.owner.alias,
        sourceAccount: props.actors.owner.address,
        agent: props.actors.vision.address,
        vendor: props.actors.vendor_vision.address,
        timestamp: nowStart.toString(),
      },
    },
    {
      label: "fund (1.00 USDC)",
      op: {
        opId: "preset_fund",
        action: "fund",
        actorAlias: props.actors.owner.alias,
        sourceAccount: props.actors.owner.address,
        amount: "1.00",
        timestamp: nowStart.toString(),
      },
    },
    {
      label: "grant (research)",
      op: {
        opId: "preset_grant_research",
        action: "grant",
        actorAlias: props.actors.manager.alias,
        sourceAccount: props.actors.manager.address,
        grantId: "research",
        agent: props.actors.research.address,
        vendor: props.actors.vendor_research.address,
        cap: "0.40",
        maxPerPayment: "0.20",
        expiry: BigInt(props.grantExpiry).toString(),
        timestamp: nowStart.toString(),
      },
    },
    {
      label: "grant (vision)",
      op: {
        opId: "preset_grant_vision",
        action: "grant",
        actorAlias: props.actors.manager.alias,
        sourceAccount: props.actors.manager.address,
        grantId: "vision",
        agent: props.actors.vision.address,
        vendor: props.actors.vendor_vision.address,
        cap: "0.30",
        maxPerPayment: "0.25",
        expiry: visionExpiry.toString(),
        timestamp: nowStart.toString(),
      },
    },
  ];

  const recordedOps: RecordedOpEntry[] = [];
  for (const item of setupOps) {
    const res = evaluateOperation(state, item.op, { now: nowStart });
    if (res.ok) {
      state = res.state;
      recordedOps.push({
        op: item.op,
        succeeded: true,
        decision: {
          ok: true,
          errorKind: null,
          localErrorCode: null,
          contractError: null,
        },
      });
    }
  }

  if (preset === "expired_boundary") {
    const expiredNow = BigInt(props.grantExpiry);
    state = createSandboxState({
      contractId: state.contractId,
      assetContractId: state.assetContractId,
      owner: state.owner,
      manager: state.manager,
      missionExpiry: state.missionExpiry,
      now: expiredNow,
      currentLedger: state.currentLedger,
      status: state.status,
      funded: state.funded,
      spent: state.spent,
      unlocked: state.unlocked,
      activeAllocated: state.activeAllocated,
      refunded: state.refunded,
      grantCount: state.grantCount,
      approvedPairs: state.approvedPairs,
      grants: state.grants,
      paidInvoices: state.paidInvoices,
    });
    return {
      preset,
      initialNow: nowStart,
      state,
      recordedOps,
      logs: [
        {
          id: 1,
          step: 0,
          outcome: "clock",
          badgeText: { en: "PRESET LOADED", tr: "SENARYO YÜKLENDİ" },
          actionLabel: { en: "Expired Boundary Demo", tr: "Süre Dolumu Sınır Demosu" },
          actorLabel: { en: "Local Sandbox", tr: "Yerel Deneme Alanı" },
          sourceAccountLabel: shortAddr(props.contractId),
          message: {
            en: "Clock positioned at research grant expiry (now == grant.expiry). Paying on 'research' triggers #11 GrantExpired while 'vision' remains active and Owner revoke() reclaims unused reserve.",
            tr: "Saat research tahsisinin bitiş anına ayarlandı (now == grant.expiry). 'research' üzerinden ödeme #11 GrantExpired tetiklerken 'vision' aktif kalır ve Şirket Sahibi revoke() ile kullanılmayan rezervi geri alır.",
          },
          affectedSummary: {
            en: `1.00 ${props.assetSymbol} funded · 0.70 allocated · 0.30 unlocked`,
            tr: `1.00 ${props.assetSymbol} fonlandı · 0.70 tahsisli · 0.30 serbest`,
          },
          postCloseRefundSummary: null,
          timestampUtc: formatEpochUtc(state.now),
        },
      ],
      invoiceSeq: 1,
      nextLogId: 2,
      nextOpSeq: 1,
    };
  }

  return {
    preset,
    initialNow: nowStart,
    state,
    recordedOps,
    logs: [
      {
        id: 1,
        step: 0,
        outcome: "clock",
        badgeText: { en: "PRESET LOADED", tr: "SENARYO YÜKLENDİ" },
        actionLabel: { en: "Active Mission (1.00 USDC)", tr: "Aktif Görev (1.00 USDC)" },
        actorLabel: { en: "Local Sandbox", tr: "Yerel Deneme Alanı" },
        sourceAccountLabel: shortAddr(props.contractId),
        message: {
          en: "Loaded Active Mission with 1.00 USDC funded, 2 approved pairs, 0.40 USDC 'research' grant (max 0.20), 0.30 USDC 'vision' grant (max 0.25), and 0.30 USDC unlocked reserve.",
          tr: "1.00 USDC fonlanmış Aktif Görev yüklendi: 2 onaylı çift, 0.40 USDC 'research' tahsisi (işlem başı maks. 0.20), 0.30 USDC 'vision' tahsisi (işlem başı maks. 0.25) ve 0.30 USDC serbest rezerv.",
        },
        affectedSummary: {
          en: `1.00 ${props.assetSymbol} funded · 0.70 allocated · 0.30 unlocked`,
          tr: `1.00 ${props.assetSymbol} fonlandı · 0.70 tahsisli · 0.30 serbest`,
        },
        postCloseRefundSummary: null,
        timestampUtc: formatEpochUtc(state.now),
      },
    ],
    invoiceSeq: 1,
    nextLogId: 2,
    nextOpSeq: 1,
  };
}

type WorkerGrantCardProps = {
  view: SandboxGrantView;
  props: MissionSandboxProps;
  contractId: string;
  missionStatus: number;
  paidInvoices: readonly string[];
  suggestedInvoice: string;
  onExecutePay: (payload: {
    grantId: string;
    amount: string;
    vendor: string;
    invoiceId: string;
    sourceAccount: string;
  }) => boolean;
  onExecuteRevoke: (grantId: string, sourceAccount: string) => void;
};

function WorkerGrantCard({
  view,
  props,
  contractId,
  missionStatus,
  paidInvoices,
  suggestedInvoice,
  onExecutePay,
  onExecuteRevoke,
}: WorkerGrantCardProps) {
  const { lang, t } = useUiPreferences();
  const [amount, setAmount] = useState("0.12");
  const [vendorChoice, setVendorChoice] = useState<string>(view.vendor);
  const [customVendor, setCustomVendor] = useState<string>("");
  const [manualInvoiceId, setManualInvoiceId] = useState<string | null>(null);
  const [signer, setSigner] = useState<string>(view.agent);
  const invoiceId = manualInvoiceId ?? suggestedInvoice;

  const isPausedPair = !view.pairApproved && !view.revoked && missionStatus !== 2;
  const isBlocked = view.computedStatus === 1 || view.computedStatus === 2;
  const spentNum = Number((view.spent * 100n) / (view.cap > 0n ? view.cap : 1n));
  const statusLabel = grantStatusText(view.computedStatus, lang);

  const cardRoleTitle =
    view.grantId === "research"
      ? t("Worker: Research Agent", "Çalışan: Araştırma Ajanı")
      : view.grantId === "vision"
        ? t("Worker: Vision Agent", "Çalışan: Görsel Ajan")
        : t(`Worker Grant: ${view.grantId}`, `Çalışan Tahsisi: ${view.grantId}`);

  const boundVendorName =
    view.vendor === props.actors.vendor_research.address
      ? props.actors.vendor_research.alias
      : view.vendor === props.actors.vendor_vision.address
        ? props.actors.vendor_vision.alias
        : shortAddr(view.vendor);

  const resolvedVendor = vendorChoice === "__custom__" ? customVendor.trim() : vendorChoice;

  return (
    <article
      className={`${s.workerCard} ${
        isPausedPair ? s.workerCardPaused : isBlocked ? s.workerCardBlocked : ""
      }`}
    >
      <div className={`${s.virtualStrip} ${isBlocked ? s.virtualStripBlocked : ""}`}>
        <div className={s.virtualChipRow}>
          <span className={s.virtualChip} aria-hidden="true" />
          <div>
            <div className={s.virtualTitle}>{cardRoleTitle}</div>
            <div className={`${s.virtualAddr} ${s.mono}`}>
              grantId: <strong>{view.grantId}</strong> · {t("agent", "ajan")} {shortAddr(view.agent)}
            </div>
          </div>
        </div>
        <div className={s.btnRow}>
          {isPausedPair && (
            <span className={`${s.roleTag} ${s.roleTagAmber}`}>
              {t("PAUSED (Pair Not Approved)", "DURAKLATILDI (Çift Onaysız)")}
            </span>
          )}
          <span
            className={`${s.roleTag} ${
              view.computedStatus === 0
                ? s.roleTagTeal
                : view.computedStatus === 1
                  ? s.roleTagCrimson
                  : view.computedStatus === 2
                    ? s.roleTagAmber
                    : s.roleTagMuted
            }`}
          >
            {statusLabel}
          </span>
        </div>
      </div>

      <div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: "12px",
            marginBottom: "6px",
          }}
        >
          <span style={{ color: "var(--text-dim)" }}>
            {t("Spent:", "Harcanan:")}{" "}
            <strong className={s.mono}>
              {formatStroopsToDecimal(view.spent)} {props.assetSymbol}
            </strong>{" "}
            / {formatStroopsToDecimal(view.cap)} {props.assetSymbol}
          </span>
          <span className={s.mono} style={{ color: "var(--muted)" }}>
            {formatPct(view.spent, view.cap)}
          </span>
        </div>
        <div className={s.progressTrack}>
          <div
            className={`${s.progressFill} ${
              isPausedPair
                ? s.progressFillPaused
                : isBlocked
                  ? s.progressFillBlocked
                  : ""
            }`}
            style={{ width: `${Math.min(100, Math.max(4, spentNum))}%` }}
          />
        </div>
      </div>

      <div className={s.nodeMetrics}>
        <div>
          <small>{t("Grant Cap", "Tahsis Üst Limiti")}</small>
          <b className={s.mono}>
            {formatStroopsToDecimal(view.cap)} {props.assetSymbol}
          </b>
        </div>
        <div>
          <small>{t("Max / Payment", "İşlem Başına Limit")}</small>
          <b className={s.mono}>
            {formatStroopsToDecimal(view.maxPerPayment)} {props.assetSymbol}
          </b>
        </div>
        <div>
          <small>
            {isPausedPair
              ? t("Paused-Reserved (Locked)", "Duraklatıldı-Rezerve (Kilitli)")
              : t("Remaining", "Kalan")}
          </small>
          <b
            className={`${s.mono} ${
              isPausedPair
                ? s.valAmber
                : view.remaining > 0n
                  ? s.valTeal
                  : ""
            }`}
          >
            {formatStroopsToDecimal(view.remaining)} {props.assetSymbol}
          </b>
        </div>
      </div>

      <div className={s.vendorBox}>
        <div>
          <div style={{ fontSize: "11px", color: isPausedPair ? "var(--amber)" : "var(--muted)" }}>
            {t("Vendor Binding", "Tedarikçi Bağlantısı")} ·{" "}
            {view.pairApproved
              ? t("Owner-Approved Pair", "Şirket Sahibi Onaylı Çift")
              : t("Pair Not Approved (#21)", "Çift Onaylı Değil (#21)")}
          </div>
          <div className={s.mono} style={{ fontWeight: 700, fontSize: "12px" }}>
            {boundVendorName} ({shortAddr(view.vendor)})
          </div>
        </div>
        <div className={s.btnRow}>
          <span className={`${s.roleTag} ${view.pairApproved ? s.roleTagTeal : s.roleTagAmber}`}>
            {view.pairApproved ? t("Pair Approved", "Çift Onaylandı") : t("Pair Paused", "Çift Duraklatıldı")}
          </span>
          <button
            type="button"
            className={s.actionBtnCrimson}
            onClick={() => onExecuteRevoke(view.grantId, props.actors.owner.address)}
          >
            {view.revoked
              ? t("Test Double-Revoke (#18)", "Çift İptal Testi (#18)")
              : t("Revoke Grant (Owner)", "Tahsisi İptal Et (Şirket Sahibi)")}
          </button>
        </div>
      </div>

      {isPausedPair && (
        <div className={s.pausedBanner} role="note">
          {lang === "tr" ? (
            <>
              <strong>Çift Duraklatıldı (Geri Alınabilir):</strong> Sahip{" "}
              <span className={s.mono}>({shortAddr(view.agent)}, {shortAddr(view.vendor)})</span>{" "}
              çiftini iptal etti. Kalan{" "}
              <span className={s.mono}>
                {formatStroopsToDecimal(view.remaining)} {props.assetSymbol}
              </span>{" "}
              Sahip çifti yeniden onaylayana kadar rezerve kalır (<span className={s.mono}>#21 PairNotApproved</span>).
            </>
          ) : (
            <>
              <strong>Pair Paused (Reversible):</strong> Owner revoked{" "}
              <span className={s.mono}>({shortAddr(view.agent)}, {shortAddr(view.vendor)})</span>.
              Remaining <span className={s.mono}>{formatStroopsToDecimal(view.remaining)} {props.assetSymbol}</span>{" "}
              stays reserved until Owner re-approves the pair (<span className={s.mono}>#21 PairNotApproved</span>).
            </>
          )}
        </div>
      )}

      <div className={s.subPanel}>
        <div className={s.subPanelTitle}>
          <span>{t("Execute Worker Payment (pay)", "Çalışan Ödemesi Yürüt (pay)")}</span>
          <span className={s.mono} style={{ fontSize: "10.5px", color: "var(--muted)" }}>
            {t("exp:", "bitiş:")} {formatEpochUtc(view.expiry)}
          </span>
        </div>

        <div className={s.formGrid}>
          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor={`pay-amt-${view.grantId}`}>
              {t(`Amount (${props.assetSymbol})`, `Tutar (${props.assetSymbol})`)}
            </label>
            <input
              id={`pay-amt-${view.grantId}`}
              className={`${s.input} ${s.mono}`}
              type="text"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.12"
            />
          </div>

          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor={`pay-signer-${view.grantId}`}>
              {t("Signing Account (sourceAccount)", "İmzalayan Hesap (sourceAccount)")}
            </label>
            <select
              id={`pay-signer-${view.grantId}`}
              className={s.select}
              value={signer}
              onChange={(e) => setSigner(e.target.value)}
            >
              <option value={view.agent}>
                {t(
                  `Grant Agent (${actorShortAlias(view.agent, props.actors)})`,
                  `Tahsis Ajanı (${actorShortAlias(view.agent, props.actors)})`,
                )}
              </option>
              <option value={props.actors.owner.address}>
                {t("Wrong Actor: Owner (LOCAL_WRONG_ACTOR)", "Yanlış Aktör: Şirket Sahibi (LOCAL_WRONG_ACTOR)")}
              </option>
              <option value={props.actors.manager.address}>
                {t("Wrong Actor: Manager (LOCAL_WRONG_ACTOR)", "Yanlış Aktör: Yönetici (LOCAL_WRONG_ACTOR)")}
              </option>
              <option value={contractId}>
                {t(
                  "Contract C... (LOCAL_INVALID_SOURCE_ACCOUNT)",
                  "Sözleşme C... (LOCAL_INVALID_SOURCE_ACCOUNT)",
                )}
              </option>
            </select>
          </div>

          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor={`pay-vendor-${view.grantId}`}>
              {t("Vendor Recipient", "Alıcı Tedarikçi")}
            </label>
            <select
              id={`pay-vendor-${view.grantId}`}
              className={s.select}
              value={vendorChoice}
              onChange={(e) => setVendorChoice(e.target.value)}
            >
              <option value={props.actors.vendor_research.address}>
                {props.actors.vendor_research.alias} ({shortAddr(props.actors.vendor_research.address)})
              </option>
              <option value={props.actors.vendor_vision.address}>
                {props.actors.vendor_vision.alias} ({shortAddr(props.actors.vendor_vision.address)})
              </option>
              {view.vendor !== props.actors.vendor_research.address &&
                view.vendor !== props.actors.vendor_vision.address && (
                  <option value={view.vendor}>
                    {t(`Bound Vendor (${shortAddr(view.vendor)})`, `Bağlı Tedarikçi (${shortAddr(view.vendor)})`)}
                  </option>
                )}
              <option value="__custom__">{t("Custom StrKey Address…", "Özel StrKey Adresi…")}</option>
            </select>
          </div>

          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor={`pay-inv-${view.grantId}`}>
              {t("Invoice ID (64 hex, no 0x)", "Fatura Kimliği (64 hex, 0x olmadan)")}
            </label>
            <input
              id={`pay-inv-${view.grantId}`}
              className={`${s.input} ${s.mono}`}
              type="text"
              value={invoiceId}
              onChange={(e) => setManualInvoiceId(e.target.value)}
            />
          </div>

          {vendorChoice === "__custom__" && (
            <div className={`${s.field} ${s.fieldFull}`}>
              <label className={s.fieldLabel} htmlFor={`pay-custom-vendor-${view.grantId}`}>
                {t("Custom Vendor StrKey", "Özel Tedarikçi StrKey")}
              </label>
              <input
                id={`pay-custom-vendor-${view.grantId}`}
                className={`${s.input} ${s.mono}`}
                type="text"
                value={customVendor}
                onChange={(e) => setCustomVendor(e.target.value)}
                placeholder="G..."
              />
            </div>
          )}
        </div>

        <div className={s.btnRow}>
          <button
            type="button"
            className={s.actionBtn}
            onClick={() => {
              const ok = onExecutePay({
                grantId: view.grantId,
                amount: amount.trim(),
                vendor: resolvedVendor,
                invoiceId: invoiceId.trim(),
                sourceAccount: signer,
              });
              if (ok) {
                setManualInvoiceId(null);
              }
            }}
          >
            {t(`Pay ${props.assetSymbol}`, `${props.assetSymbol} Öde`)}
          </button>
          <button
            type="button"
            className={s.actionBtnSecondary}
            onClick={() => setManualInvoiceId(null)}
          >
            {t("Fresh Invoice Hex", "Yeni Fatura Hex")}
          </button>
          {paidInvoices.length > 0 && (
            <button
              type="button"
              className={s.actionBtnSecondary}
              onClick={() => setManualInvoiceId(paidInvoices[0])}
            >
              {t("Replay Paid (#16)", "Ödenmişi Tekrarla (#16)")}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export default function MissionSandbox(props: MissionSandboxProps) {
  const { lang, t } = useUiPreferences();
  const [session, setSession] = useState<SandboxSession>(() =>
    buildPresetSession("active_1_usdc", props),
  );

  // Tier 1 (Owner) state
  const [ownerSigner, setOwnerSigner] = useState<string>(props.actors.owner.address);
  const [fundAmount, setFundAmount] = useState<string>("0.50");
  const [pairAgentChoice, setPairAgentChoice] = useState<string>(props.actors.research.address);
  const [pairVendorChoice, setPairVendorChoice] = useState<string>(
    props.actors.vendor_research.address,
  );
  const [customPairAgent, setCustomPairAgent] = useState<string>("");
  const [customPairVendor, setCustomPairVendor] = useState<string>("");

  // Tier 2 (Manager) state
  const [managerSigner, setManagerSigner] = useState<string>(props.actors.manager.address);
  const [newGrantId, setNewGrantId] = useState<string>("analytics");
  const [newGrantAgentChoice, setNewGrantAgentChoice] = useState<string>(
    props.actors.research.address,
  );
  const [newGrantVendorChoice, setNewGrantVendorChoice] = useState<string>(
    props.actors.vendor_research.address,
  );
  const [customGrantAgent, setCustomGrantAgent] = useState<string>("");
  const [customGrantVendor, setCustomGrantVendor] = useState<string>("");
  const [newGrantCap, setNewGrantCap] = useState<string>("0.20");
  const [newGrantMaxPerTx, setNewGrantMaxPerTx] = useState<string>("0.10");
  const [newGrantExpiryInput, setNewGrantExpiryInput] = useState<string>(
    String(props.grantExpiry),
  );

  // Log & Manifest export controls
  const [logFilter, setLogFilter] = useState<LogFilter>("all");
  const [includeRejectedInManifest, setIncludeRejectedInManifest] = useState<boolean>(false);
  const [copyFeedback, setCopyFeedback] = useState<MaybeLocalized | null>(null);

  const state = session.state;

  const switchPreset = (preset: PresetId) => {
    setSession(buildPresetSession(preset, props));
    setOwnerSigner(props.actors.owner.address);
    setManagerSigner(props.actors.manager.address);
    setNewGrantExpiryInput(String(props.grantExpiry));
    setCopyFeedback(null);
  };

  const applyOperationsBatch = (
    items: Array<{
      op: RawOperationInput;
      label: string;
      attemptedAmountText?: string | null;
    }>,
  ): boolean => {
    let currentState = session.state;
    const nextRecorded = [...session.recordedOps];
    const addedLogs: DecisionLogEntry[] = [];
    let invSeq = session.invoiceSeq;
    let logId = session.nextLogId;
    let opSeq = session.nextOpSeq;
    let allOk = true;

    for (const item of items) {
      if (
        containsSecretShapedValue(item.op) ||
        containsSecretShapedValue(item.label) ||
        containsSecretShapedValue(item.attemptedAmountText)
      ) {
        allOk = false;
        const redacted = buildRedactedSecretLogFields(
          typeof item.op?.action === "string" ? item.op.action : null,
        );
        addedLogs.push({
          id: logId,
          step: logId - 1,
          outcome: "local_planner",
          ...redacted,
          postCloseRefundSummary: null,
          timestampUtc: formatEpochUtc(currentState.now),
        });
        logId += 1;
        continue;
      }

      const stampedOp: RawOperationInput = {
        opId: item.op.opId ?? `op_${String(opSeq).padStart(3, "0")}`,
        actorAlias:
          item.op.actorAlias ??
          actorShortAlias(
            typeof item.op.sourceAccount === "string" ? item.op.sourceAccount : "",
            props.actors,
          ),
        timestamp: currentState.now.toString(),
        ...item.op,
      };
      opSeq += 1;

      const decision = evaluateOperation(currentState, stampedOp, {
        now: currentState.now,
      });

      const sourceStr =
        typeof stampedOp.sourceAccount === "string" ? stampedOp.sourceAccount : "";
      addedLogs.push(
        decisionToLogEntry(
          logId,
          logId - 1,
          decision,
          item.label,
          sourceStr,
          item.attemptedAmountText ?? null,
          props,
        ),
      );
      logId += 1;

      const decisionSummary = {
        ok: decision.ok,
        errorKind: decision.errorKind,
        localErrorCode: decision.localErrorCode,
        contractError: decision.contractError,
      } as const;

      if (decision.ok) {
        currentState = decision.state;
        nextRecorded.push({ op: stampedOp, succeeded: true, decision: decisionSummary });
        if (decision.action === "pay") {
          invSeq += 1;
        }
      } else {
        allOk = false;
        nextRecorded.push({ op: stampedOp, succeeded: false, decision: decisionSummary });
      }
    }

    setSession((prev) => ({
      ...prev,
      state: currentState,
      recordedOps: nextRecorded,
      logs: [...addedLogs.reverse(), ...prev.logs],
      invoiceSeq: invSeq,
      nextLogId: logId,
      nextOpSeq: opSeq,
    }));
    return allOk;
  };

  const advanceClock = (label: MaybeLocalized, targetNow: bigint) => {
    setSession((prev) => {
      const nextNow = targetNow > prev.state.now ? targetNow : prev.state.now;
      const nextState = createSandboxState({
        contractId: prev.state.contractId,
        assetContractId: prev.state.assetContractId,
        owner: prev.state.owner,
        manager: prev.state.manager,
        missionExpiry: prev.state.missionExpiry,
        now: nextNow,
        currentLedger: prev.state.currentLedger,
        status: prev.state.status,
        funded: prev.state.funded,
        spent: prev.state.spent,
        unlocked: prev.state.unlocked,
        activeAllocated: prev.state.activeAllocated,
        refunded: prev.state.refunded,
        grantCount: prev.state.grantCount,
        approvedPairs: prev.state.approvedPairs,
        grants: prev.state.grants,
        paidInvoices: prev.state.paidInvoices,
      });

      const labelEn = typeof label === "string" ? label : label.en;
      const labelTr = typeof label === "string" ? label : label.tr;
      const remaining = prev.state.missionExpiry - nextNow;

      const clockLog: DecisionLogEntry = {
        id: prev.nextLogId,
        step: prev.nextLogId - 1,
        outcome: "clock",
        badgeText: { en: "SANDBOX CLOCK", tr: "DENEME ALANI SAATİ" },
        actionLabel: { en: `Clock: ${labelEn}`, tr: `Saat: ${labelTr}` },
        actorLabel: { en: "Local Simulation Clock", tr: "Yerel Simülasyon Saati" },
        sourceAccountLabel: "local_preflight",
        message: {
          en: `Advanced simulated timestamp from ${formatEpochUtc(prev.state.now)} (${prev.state.now.toString()}) to ${formatEpochUtc(nextNow)} (${nextNow.toString()}).`,
          tr: `Simüle edilen zaman damgası ${formatEpochUtc(prev.state.now)} (${prev.state.now.toString()}) değerinden ${formatEpochUtc(nextNow)} (${nextNow.toString()}) değerine ilerletildi.`,
        },
        affectedSummary:
          nextNow >= prev.state.missionExpiry
            ? {
                en: "Clock is now at/past missionExpiry (#5 MissionExpired active)",
                tr: "Saat artık missionExpiry anında/ötesinde (#5 MissionExpired aktif)",
              }
            : {
                en: `Mission expiry ${formatDeltaDuration(remaining, "en")}`,
                tr: `Görev bitişi: ${formatDeltaDuration(remaining, "tr")}`,
              },
        postCloseRefundSummary: null,
        timestampUtc: formatEpochUtc(nextNow),
      };

      return {
        ...prev,
        state: nextState,
        logs: [clockLog, ...prev.logs],
        nextLogId: prev.nextLogId + 1,
      };
    });
  };

  // Grant views via single policy engine
  const grantViews = useMemo(
    () => state.grants.map((g) => computeGrantView(state, g)),
    [state],
  );

  // Parsed preview for Fund input
  const fundStroopsPreview = useMemo(() => {
    try {
      const sVal = parseDecimalToStroops(fundAmount.trim());
      return `${sVal.toString()} stroops`;
    } catch {
      return tx(
        lang,
        "Invalid 7-decimal input (will trigger LOCAL_INVALID_AMOUNT)",
        "Geçersiz 7 ondalıklı giriş (LOCAL_INVALID_AMOUNT tetikler)",
      );
    }
  }, [fundAmount, lang]);

  const probePlans = useMemo(
    () => ({
      valid_payment: planSandboxProbe("valid_payment", state, props.actors, {
        invoiceSeq: session.invoiceSeq,
        nextOpSeq: session.nextOpSeq,
      }),
      wrong_vendor: planSandboxProbe("wrong_vendor", state, props.actors, {
        invoiceSeq: session.invoiceSeq,
        nextOpSeq: session.nextOpSeq,
      }),
      exceeds_max_per_tx: planSandboxProbe("exceeds_max_per_tx", state, props.actors, {
        invoiceSeq: session.invoiceSeq,
        nextOpSeq: session.nextOpSeq,
      }),
      exceeds_remaining_cap: planSandboxProbe("exceeds_remaining_cap", state, props.actors, {
        invoiceSeq: session.invoiceSeq,
        nextOpSeq: session.nextOpSeq,
      }),
      duplicate_invoice: planSandboxProbe("duplicate_invoice", state, props.actors, {
        invoiceSeq: session.invoiceSeq,
        nextOpSeq: session.nextOpSeq,
      }),
      revoked_or_unapproved_pair: planSandboxProbe(
        "revoked_or_unapproved_pair",
        state,
        props.actors,
        {
          invoiceSeq: session.invoiceSeq,
          nextOpSeq: session.nextOpSeq,
        },
      ),
      wrong_actor: planSandboxProbe("wrong_actor", state, props.actors, {
        invoiceSeq: session.invoiceSeq,
        nextOpSeq: session.nextOpSeq,
      }),
      post_close_vs_missing_grant: planSandboxProbe(
        "post_close_vs_missing_grant",
        state,
        props.actors,
        {
          invoiceSeq: session.invoiceSeq,
          nextOpSeq: session.nextOpSeq,
        },
      ),
    }),
    [props.actors, session.invoiceSeq, session.nextOpSeq, state],
  );

  const recordPreconditionNotice = (actionLabel: string, reason: string) => {
    setSession((prev) => {
      const noticeEntry: DecisionLogEntry = {
        id: prev.nextLogId,
        step: prev.nextLogId - 1,
        outcome: "local_planner",
        badgeText: { en: "PRECONDITION NOT MET", tr: "ÖN KOŞUL SAĞLANMADI" },
        actionLabel,
        actorLabel: { en: "Local Sandbox Probe Planner", tr: "Yerel Deneme Alanı Test Planlayıcısı" },
        sourceAccountLabel: shortAddr(prev.state.contractId),
        message: reason,
        affectedSummary: {
          en: `0.00 ${props.assetSymbol} moved — state unchanged (no prep spend executed)`,
          tr: `0.00 ${props.assetSymbol} taşındı — durum değişmedi (hazırlık harcaması yürütülmedi)`,
        },
        postCloseRefundSummary: null,
        timestampUtc: formatEpochUtc(prev.state.now),
      };
      return {
        ...prev,
        logs: [noticeEntry, ...prev.logs],
        nextLogId: prev.nextLogId + 1,
      };
    });
  };

  const runPlannedProbe = (probeId: SandboxProbeId) => {
    const plan = probePlans[probeId];
    if (!plan.ready || !plan.batch || plan.batch.length === 0) {
      recordPreconditionNotice(
        plan.actionLabel,
        plan.reason ?? "Precondition not met in current mission state.",
      );
      return;
    }
    applyOperationsBatch(plan.batch.map((item) => ({ ...item })));
  };

  // Filtered Decision Logs
  const filteredLogs = useMemo(() => {
    if (logFilter === "all") return session.logs;
    return session.logs.filter((entry) => entry.outcome === logFilter);
  }, [logFilter, session.logs]);

  // Manifest Export + Full Replay Verification (with Secret/Malformed Sanitization)
  const sanitizedExport = useMemo(
    () =>
      sanitizeExportableOperations(session.recordedOps, {
        includeRejected: includeRejectedInManifest,
      }),
    [includeRejectedInManifest, session.recordedOps],
  );

  const exportedManifest = useMemo(() => {
    const workersMap = new Map<
      string,
      {
        alias: string;
        address: string;
        grantId: string;
        vendorAlias: string;
        vendorAddress: string;
        capStroops: string;
        maxPerPaymentStroops: string;
        expiry: string;
      }
    >();

    for (const g of state.grants) {
      workersMap.set(g.grantId, {
        alias: actorShortAlias(g.agent, props.actors),
        address: g.agent,
        grantId: g.grantId,
        vendorAlias: actorShortAlias(g.vendor, props.actors),
        vendorAddress: g.vendor,
        capStroops: g.cap.toString(),
        maxPerPaymentStroops: g.maxPerPayment.toString(),
        expiry: g.expiry.toString(),
      });
    }

    // Include valid rejected grant probe definitions when explicitly exported with includeRejectedInManifest
    for (const op of sanitizedExport.operations) {
      if (op.action === "grant" && typeof op.grantId === "string" && !workersMap.has(op.grantId)) {
        const agentAddr = typeof op.agent === "string" ? op.agent : "";
        const vendorAddr = typeof op.vendor === "string" ? op.vendor : "";
        try {
          const capVal =
            op.capStroops !== undefined
              ? BigInt(String(op.capStroops))
              : parseDecimalToStroops(String(op.cap));
          const maxVal =
            op.maxPerPaymentStroops !== undefined
              ? BigInt(String(op.maxPerPaymentStroops))
              : parseDecimalToStroops(String(op.maxPerPayment));
          const expVal = BigInt(String(op.expiry));
          if (capVal > 0n && maxVal > 0n && maxVal <= capVal && expVal <= state.missionExpiry) {
            workersMap.set(op.grantId, {
              alias: actorShortAlias(agentAddr, props.actors),
              address: agentAddr,
              grantId: op.grantId,
              vendorAlias: actorShortAlias(vendorAddr, props.actors),
              vendorAddress: vendorAddr,
              capStroops: capVal.toString(),
              maxPerPaymentStroops: maxVal.toString(),
              expiry: expVal.toString(),
            });
          }
        } catch {
          // Malformed grant fields already excluded by sanitizeExportableOperations
        }
      }
    }

    return exportSandboxToManifest(state, {
      ownerAlias: props.actors.owner.alias,
      managerAlias: props.actors.manager.alias,
      workers: Array.from(workersMap.values()),
      initialTimestamp: session.initialNow.toString(),
      evaluationTimestamp: state.now.toString(),
      operations: sanitizedExport.operations,
    });
  }, [props.actors, sanitizedExport.operations, session.initialNow, state]);

  const manifestJson = useMemo(
    () => JSON.stringify(exportedManifest, null, 2),
    [exportedManifest],
  );

  const manifestValidation = useMemo(
    () => validateMissionManifest(exportedManifest),
    [exportedManifest],
  );

  const offlineReplayCheck = useMemo(
    () => simulateMissionPlan(exportedManifest),
    [exportedManifest],
  );

  const replayComparison = useMemo(
    () => compareSandboxAndReplayStates(state, sanitizedExport.entries, offlineReplayCheck),
    [offlineReplayCheck, sanitizedExport.entries, state],
  );

  const releaseGuard = useMemo(
    () =>
      guardManifestTextForRelease(
        manifestJson,
        manifestValidation,
        exportedManifest,
        replayComparison,
      ),
    [exportedManifest, manifestJson, manifestValidation, replayComparison],
  );

  const handleCopyManifest = async () => {
    if (!releaseGuard.ok) {
      setCopyFeedback(
        releaseGuard.reason ?? {
          en: "Blocked invalid or secret-contaminated manifest.",
          tr: "Geçersiz veya gizli veri içeren manifest engellendi.",
        },
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(manifestJson);
      setCopyFeedback({
        en: "Copied sanitized manifest JSON to clipboard.",
        tr: "Temizlenmiş manifest JSON panoya kopyalandı.",
      });
    } catch {
      setCopyFeedback({
        en: "Clipboard unavailable — use Download manifest.json or copy from preview.",
        tr: "Pano kullanılamıyor — manifest.json İndir düğmesini kullanın veya önizlemeden kopyalayın.",
      });
    }
  };

  const handleDownloadManifest = () => {
    if (!releaseGuard.ok) {
      setCopyFeedback(
        releaseGuard.reason ?? {
          en: "Blocked invalid or secret-contaminated manifest.",
          tr: "Geçersiz veya gizli veri içeren manifest engellendi.",
        },
      );
      return;
    }
    const blob = new Blob([manifestJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "float402-sandbox-manifest.json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setCopyFeedback({
      en: "Downloaded float402-sandbox-manifest.json.",
      tr: "float402-sandbox-manifest.json indirildi.",
    });
  };

  const resolvedPairAgent =
    pairAgentChoice === "__custom__" ? customPairAgent.trim() : pairAgentChoice;
  const resolvedPairVendor =
    pairVendorChoice === "__custom__" ? customPairVendor.trim() : pairVendorChoice;
  const resolvedGrantAgent =
    newGrantAgentChoice === "__custom__" ? customGrantAgent.trim() : newGrantAgentChoice;
  const resolvedGrantVendor =
    newGrantVendorChoice === "__custom__" ? customGrantVendor.trim() : newGrantVendorChoice;

  const refundablePreview = state.unlocked + state.activeAllocated;
  const displayStatus = missionDisplayStatus(state.status, state.now, state.missionExpiry);
  const missionLabel = missionStatusLabel(displayStatus, lang);
  const currentInvoiceSuggestion = makeDeterministicInvoiceHex(session.invoiceSeq);

  return (
    <>
      <MissionShell
        active="sandbox"
        rightSlot={
          <>
            <span className={s.simPill}>
              <span className={s.netDotAmber} />
              {t(
                "STELLAR TESTNET · LOCAL PREFLIGHT · 0 TXS",
                "STELLAR TESTNET · YEREL ÖN KONTROL · 0 İŞLEM",
              )}
            </span>
            <a
              className={`${s.contractChip} ${s.mono}`}
              href={`${props.explorerBase}/contract/${props.contractId}`}
              target="_blank"
              rel="noreferrer"
            >
              {t("Vault v2", "Kasa v2")} {shortAddr(props.contractId)} ↗
            </a>
            <a
              className={`${s.netPill} ${s.mono}`}
              href={`${props.explorerBase}/contract/${props.assetContractId}`}
              target="_blank"
              rel="noreferrer"
            >
              {props.assetSymbol} SAC · {t("7 dec", "7 ondalık")}
            </a>
          </>
        }
      />

      <main className={s.shell}>
      {/* Concise Non-Dismissible Simulation Notice with Collapsible Technical Scope */}
      <section
        className={s.simBanner}
        aria-label={t("Local policy sandbox disclaimer", "Yerel kural deneme alanı uyarısı")}
      >
        <div className={s.simBannerHead}>
          <h2 className={s.simBannerTitle}>
            {t(
              "LOCAL POLICY SANDBOX — SIMULATED (NOT ON-CHAIN · ZERO FUNDS MOVED)",
              "YEREL KURAL DENEME ALANI — SİMÜLASYON (ZİNCİR ÜSTÜ DEĞİL · 0 FON TAŞINDI)",
            )}
          </h2>
          <span className={s.simLayerPill}>
            {t("Local Preflight · 0 On-Chain Txs", "Yerel Ön Kontrol · 0 Zincir İşlemi")}
          </span>
        </div>
        <details style={{ marginTop: "6px" }}>
          <summary style={{ cursor: "pointer", fontSize: "12px", fontWeight: 700, color: "var(--amber)" }}>
            {t("Technical Scope & Engine Details", "Teknik Kapsam ve Motor Ayrıntıları")}
          </summary>
          {lang === "tr" ? (
            <p className={s.simBannerBody} style={{ marginTop: "8px" }}>
              Bu sayfadaki her işlem tarayıcınızda{" "}
              <span className={s.mono}>web/src/lib/sandbox/policy-engine.mjs</span> üzerinden yerel
              olarak değerlendirilir. Burada hiçbir Soroban RPC gönderimi, imzalama anahtarı veya
              Testnet/Mainnet token transferi gerçekleşmez. Aşağıdaki sözleşme hataları yerel ön
              kontrol kapsamı dışındadır ve yalnızca Soroban RPC simülasyonu veya zincir üstü
              yürütme ile kanıtlanabilir:
            </p>
          ) : (
            <p className={s.simBannerBody} style={{ marginTop: "8px" }}>
              Every action on this page evaluates locally in your browser via{" "}
              <span className={s.mono}>web/src/lib/sandbox/policy-engine.mjs</span>. No Soroban RPC
              submissions, no signing keys, and no Testnet or Mainnet token transfers occur here.
              Contract errors explicitly marked{" "}
              <span className={s.mono}>UNSUPPORTED_IN_LOCAL_ENGINE</span> are out of local preflight
              scope and can only be proven by Soroban RPC simulation or on-chain execution:
            </p>
          )}
          <div className={s.unsupportedGrid}>
            {UNSUPPORTED_IN_LOCAL_ENGINE.map((entry) => (
              <div key={entry.code} className={s.unsupportedCard}>
                <div className={`${s.unsupportedTitle} ${s.mono}`}>
                  #{entry.code} {entry.name}
                </div>
                <div className={s.unsupportedReason}>
                  {getUnsupportedReason(entry.code, entry.reason, lang)}
                </div>
              </div>
            ))}
          </div>
        </details>
      </section>

      <section className={s.hero}>
        <div>
          <p className={s.eyebrow}>
            {t(
              "Interactive 3-Tier Policy Builder & Local Preflight Simulator",
              "Etkileşimli 3 Kademeli Kural Oluşturucu ve Yerel Simülasyon",
            )}
          </p>
          <h1 className={s.heroH1}>
            {t(
              "Design, stress-test, and export scoped AI treasury budgets before signing",
              "İmzalamadan önce sınırlı AI hazine bütçelerini tasarlayın, stres testinden geçirin ve dışa aktarın",
            )}
          </h1>
          {lang === "tr" ? (
            <p className={s.heroLede}>
              Şirket Sahibi çift izin listelerini, Yönetici tahsis tavanlarını, Çalışan fatura
              korumalarını, geri alınabilir çift duraklatmalarını, kalıcı iptalleri, süre dolumlarını
              ve kapanış iadelerini deneyin — ardından çevrimdışı SDK planlaması için deterministik
              bir <span className={s.mono}>manifest.json</span> dışa aktarın.
            </p>
          ) : (
            <p className={s.heroLede}>
              Experiment with Owner pair allowlists, Manager grant ceilings, Worker invoice guards,
              reversible pair pauses, permanent revocations, clock expiries, and close refunds — then
              export a deterministic <span className={s.mono}>manifest.json</span> for offline SDK
              planning.
            </p>
          )}
        </div>
      </section>

      {/* Preset Switcher + Reset + Sandbox Clock */}
      <section
        className={s.controlBand}
        aria-label={t("Sandbox presets and clock controls", "Deneme alanı senaryoları ve saat kontrolleri")}
      >
        <div className={s.controlGroup}>
          <span className={s.controlLabel}>{t("Mission Presets", "Görev Senaryoları")}</span>
          <div className={s.btnRow}>
            <button
              type="button"
              aria-pressed={session.preset === "active_1_usdc"}
              className={`${s.presetBtn} ${
                session.preset === "active_1_usdc" ? s.presetBtnActive : ""
              }`}
              onClick={() => switchPreset("active_1_usdc")}
            >
              {t(`Active Mission (1.00 ${props.assetSymbol})`, `Aktif Görev (1.00 ${props.assetSymbol})`)}
            </button>
            <button
              type="button"
              aria-pressed={session.preset === "clean_unfunded"}
              className={`${s.presetBtn} ${
                session.preset === "clean_unfunded" ? s.presetBtnActive : ""
              }`}
              onClick={() => switchPreset("clean_unfunded")}
            >
              {t("Clean Unfunded Vault", "Temiz Fonlanmamış Kasa")}
            </button>
            <button
              type="button"
              aria-pressed={session.preset === "expired_boundary"}
              className={`${s.presetBtn} ${
                session.preset === "expired_boundary" ? s.presetBtnActive : ""
              }`}
              onClick={() => switchPreset("expired_boundary")}
            >
              {t("Expired Boundary Demo", "Süre Dolumu Demosu")}
            </button>
            <button
              type="button"
              className={s.resetBtn}
              onClick={() => switchPreset(session.preset)}
            >
              {t("Reset", "Sıfırla")}
            </button>
          </div>
        </div>

        <div className={s.controlGroup}>
          <span className={s.controlLabel}>
            {t("Simulated Clock:", "Simülasyon Saati:")}{" "}
            <strong className={s.mono}>{formatEpochUtc(state.now)}</strong> (
            {state.now >= state.missionExpiry
              ? t("PAST MISSION EXPIRY (#5)", "GÖREV SÜRESİ DOLDU (#5)")
              : formatDeltaDuration(state.missionExpiry - state.now, lang)}
            )
          </span>
          <div className={s.btnRow}>
            <button
              type="button"
              className={s.actionBtnSecondary}
              onClick={() => advanceClock({ en: "+15 min", tr: "+15 dk" }, state.now + 900n)}
            >
              {t("+15 min", "+15 dk")}
            </button>
            <button
              type="button"
              className={s.actionBtnSecondary}
              onClick={() => advanceClock({ en: "+1 hour", tr: "+1 saat" }, state.now + 3600n)}
            >
              {t("+1 hour", "+1 saat")}
            </button>
            <button
              type="button"
              className={s.actionBtnSecondary}
              onClick={() => advanceClock({ en: "+7 days", tr: "+7 gün" }, state.now + 604_800n)}
            >
              {t("+7 days", "+7 gün")}
            </button>
            <button
              type="button"
              className={s.actionBtnAmber}
              onClick={() =>
                advanceClock(
                  { en: "Jump Past Mission Expiry", tr: "Görev Bitişini Geç" },
                  state.missionExpiry + 1n,
                )
              }
            >
              {t("Jump Past Mission Expiry", "Görev Bitişini Geç")}
            </button>
          </div>
        </div>
      </section>

      {/* Live Accounting & Invariant Bar */}
      <section
        className={s.sectionCard}
        aria-label={t("Simulated treasury state and invariant", "Simüle edilen hazine durumu ve değişmez")}
      >
        <div className={s.bandHeader}>
          <div className={s.btnRow}>
            <h2 className={s.bandTitle}>
              {t("1. Live Sandbox Accounting & Invariant", "1. Canlı Deneme Alanı Muhasebesi ve Dengesi")}
            </h2>
            <span
              className={`${s.roleTag} ${
                displayStatus === "active"
                  ? s.roleTagTeal
                  : displayStatus === "expired" || displayStatus === "closed"
                    ? s.roleTagAmber
                    : s.roleTagMuted
              }`}
            >
              {missionLabel} ({state.status})
            </span>
          </div>
          <span className={`${s.bandMeta} ${s.mono}`}>
            {t(
              `${state.grantCount}/${MAX_GRANTS} lifetime grants · ${state.approvedPairs.length}/${MAX_APPROVED_PAIRS} approved pairs · ${state.paidInvoices.length} paid ${state.paidInvoices.length === 1 ? "invoice" : "invoices"}`,
              `${state.grantCount}/${MAX_GRANTS} toplam tahsis · ${state.approvedPairs.length}/${MAX_APPROVED_PAIRS} onaylı çift · ${state.paidInvoices.length} ödenmiş fatura`,
            )}
          </span>
        </div>

        <div className={s.kpiGrid}>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("Mission Status", "Görev Durumu")}</div>
            <div
              className={`${s.kpiValue} ${s.mono} ${
                displayStatus === "active"
                  ? s.valTeal
                  : displayStatus === "unfunded"
                    ? ""
                    : s.valAmber
              }`}
              data-testid="sandbox-mission-status"
            >
              {missionLabel}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {t("exp", "bitiş")} {formatEpochUtc(state.missionExpiry)}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("Funded", "Fonlanan")}</div>
            <div className={`${s.kpiValue} ${s.mono}`}>
              {formatStroopsToDecimal(state.funded)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>{state.funded.toString()} stroops</div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("Spent", "Harcanan")}</div>
            <div className={`${s.kpiValue} ${s.valTeal} ${s.mono}`}>
              {formatStroopsToDecimal(state.spent)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>{state.spent.toString()} stroops</div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("Unlocked Reserve", "Serbest Rezerv")}</div>
            <div className={`${s.kpiValue} ${s.valAmber} ${s.mono}`}>
              {formatStroopsToDecimal(state.unlocked)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>{state.unlocked.toString()} stroops</div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("Active Allocated", "Aktif Tahsisli")}</div>
            <div className={`${s.kpiValue} ${s.valAccent} ${s.mono}`}>
              {formatStroopsToDecimal(state.activeAllocated)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {state.activeAllocated.toString()} stroops
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("Refunded on Close", "Kapanışta İade")}</div>
            <div className={`${s.kpiValue} ${s.valAmber} ${s.mono}`}>
              {formatStroopsToDecimal(state.refunded)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>{state.refunded.toString()} stroops</div>
          </div>
        </div>

        <div className={s.invariantBar}>
          <span className={`${s.invariantBadge} ${state.invariantOk ? "" : s.invariantFail}`}>
            {state.invariantOk
              ? t("INVARIANT OK (7-DEC BIGINT)", "MUHASEBE DENGESİ TAMAM (7 ONDALIK)")
              : t("INVARIANT MISMATCH", "MUHASEBE DENGESİ UYUŞMAZLIĞI")}
          </span>
          <span className={`${s.invariantEq} ${s.mono}`}>
            {t("funded", "yatırılan")} ({formatStroopsToDecimal(state.funded)}) =={" "}
            {t("spent", "harcanan")} ({formatStroopsToDecimal(state.spent)}) +{" "}
            {t("unlocked", "serbest")} ({formatStroopsToDecimal(state.unlocked)}) +{" "}
            {t("active_allocated", "aktif tahsis")} (
            {formatStroopsToDecimal(state.activeAllocated)}) + {t("refunded", "iade")} (
            {formatStroopsToDecimal(state.refunded)})
          </span>
        </div>
      </section>

      {/* 1-Click Violation & Policy Probe Deck */}
      <section
        className={s.sectionCard}
        aria-label={t("1-click policy and violation probes", "Tek tıkla kural ve ihlal testleri")}
      >
        <div className={s.bandHeader}>
          <h2 className={s.bandTitle}>
            {t("2. 1-Click Policy & Boundary Probes", "2. Tek Tıkla Kural ve Sınır Testleri")}
          </h2>
          <span className={s.bandMeta}>
            {t(
              "Contrast valid execution, Soroban contract rules (#4–#21), and Local Planner Guards (LOCAL_*)",
              "Geçerli yürütmeyi, Soroban sözleşme kurallarını (#4–#21) ve Yerel Planlayıcı Korumalarını (LOCAL_*) karşılaştırın",
            )}
          </span>
        </div>

        <div className={s.probeGrid}>
          <button
            type="button"
            data-probe-id="valid_payment"
            className={`${s.probeBtn} ${probePlans.valid_payment.ready ? s.probeBtnOk : ""}`}
            onClick={() => runPlannedProbe("valid_payment")}
          >
            <span className={s.probeTitle}>
              {t(`Valid Payment (${props.assetSymbol})`, `Geçerli Ödeme (${props.assetSymbol})`)}
            </span>
            <span className={s.probeSub}>
              {getLocalizedProbeHint(
                "valid_payment",
                probePlans.valid_payment.ready,
                probePlans.valid_payment.summaryHint,
                lang,
              )}
            </span>
          </button>

          <button
            type="button"
            data-probe-id="wrong_vendor"
            className={`${s.probeBtn} ${probePlans.wrong_vendor.ready ? s.probeBtnContract : ""}`}
            onClick={() => runPlannedProbe("wrong_vendor")}
          >
            <span className={s.probeTitle}>
              {t("Wrong Vendor (#13 InvalidVendor)", "Yanlış Tedarikçi (#13 InvalidVendor)")}
            </span>
            <span className={s.probeSub}>
              {getLocalizedProbeHint(
                "wrong_vendor",
                probePlans.wrong_vendor.ready,
                probePlans.wrong_vendor.summaryHint,
                lang,
              )}
            </span>
          </button>

          <button
            type="button"
            data-probe-id="exceeds_max_per_tx"
            className={`${s.probeBtn} ${probePlans.exceeds_max_per_tx.ready ? s.probeBtnContract : ""}`}
            onClick={() => runPlannedProbe("exceeds_max_per_tx")}
          >
            <span className={s.probeTitle}>
              {t(
                "Exceeds Max/Tx (#14 ExceedsMaxPerPayment)",
                "İşlem Başına Limiti Aşar (#14 ExceedsMaxPerPayment)",
              )}
            </span>
            <span className={s.probeSub}>
              {getLocalizedProbeHint(
                "exceeds_max_per_tx",
                probePlans.exceeds_max_per_tx.ready,
                probePlans.exceeds_max_per_tx.summaryHint,
                lang,
              )}
            </span>
          </button>

          <button
            type="button"
            data-probe-id="exceeds_remaining_cap"
            className={`${s.probeBtn} ${probePlans.exceeds_remaining_cap.ready ? s.probeBtnContract : ""}`}
            onClick={() => runPlannedProbe("exceeds_remaining_cap")}
          >
            <span className={s.probeTitle}>
              {t(
                "Exceeds Remaining Cap (#15 ExceedsGrantRemaining)",
                "Kalan Üst Limiti Aşar (#15 ExceedsGrantRemaining)",
              )}
            </span>
            <span className={s.probeSub}>
              {getLocalizedProbeHint(
                "exceeds_remaining_cap",
                probePlans.exceeds_remaining_cap.ready,
                probePlans.exceeds_remaining_cap.summaryHint,
                lang,
              )}
            </span>
          </button>

          <button
            type="button"
            data-probe-id="duplicate_invoice"
            className={`${s.probeBtn} ${probePlans.duplicate_invoice.ready ? s.probeBtnContract : ""}`}
            onClick={() => runPlannedProbe("duplicate_invoice")}
          >
            <span className={s.probeTitle}>
              {t(
                "Duplicate Invoice ID (#16 InvoiceAlreadyPaid)",
                "Mükerrer Fatura Kimliği (#16 InvoiceAlreadyPaid)",
              )}
            </span>
            <span className={s.probeSub}>
              {getLocalizedProbeHint(
                "duplicate_invoice",
                probePlans.duplicate_invoice.ready,
                probePlans.duplicate_invoice.summaryHint,
                lang,
              )}
            </span>
          </button>

          <button
            type="button"
            data-probe-id="revoked_or_unapproved_pair"
            className={`${s.probeBtn} ${probePlans.revoked_or_unapproved_pair.ready ? s.probeBtnContract : ""}`}
            onClick={() => runPlannedProbe("revoked_or_unapproved_pair")}
          >
            <span className={s.probeTitle}>
              {t(
                "Revoked / Unapproved Pair (#21 PairNotApproved)",
                "İptal / Onaysız Çift (#21 PairNotApproved)",
              )}
            </span>
            <span className={s.probeSub}>
              {getLocalizedProbeHint(
                "revoked_or_unapproved_pair",
                probePlans.revoked_or_unapproved_pair.ready,
                probePlans.revoked_or_unapproved_pair.summaryHint,
                lang,
              )}
            </span>
          </button>

          <button
            type="button"
            data-probe-id="wrong_actor"
            className={`${s.probeBtn} ${probePlans.wrong_actor.ready ? s.probeBtnGuard : ""}`}
            onClick={() => runPlannedProbe("wrong_actor")}
          >
            <span className={s.probeTitle}>
              {t("Wrong Actor (LOCAL_WRONG_ACTOR)", "Yanlış Aktör (LOCAL_WRONG_ACTOR)")}
            </span>
            <span className={s.probeSub}>
              {getLocalizedProbeHint(
                "wrong_actor",
                probePlans.wrong_actor.ready,
                probePlans.wrong_actor.summaryHint,
                lang,
              )}
            </span>
          </button>

          <button
            type="button"
            data-probe-id="post_close_vs_missing_grant"
            className={`${s.probeBtn} ${probePlans.post_close_vs_missing_grant.ready ? s.probeBtnContract : ""}`}
            onClick={() => runPlannedProbe("post_close_vs_missing_grant")}
          >
            <span className={s.probeTitle}>
              {state.status === 1
                ? t("Close & Probe Post-Close (#4 vs #9)", "Kapat ve Kapanış Sonrası Test Et (#4 vs #9)")
                : t("Post-Close Pay / Missing Grant (#4 vs #9)", "Kapanış Sonrası Ödeme / Eksik Tahsis (#4 vs #9)")}
            </span>
            <span className={s.probeSub}>
              {getLocalizedProbeHint(
                "post_close_vs_missing_grant",
                probePlans.post_close_vs_missing_grant.ready,
                probePlans.post_close_vs_missing_grant.summaryHint,
                lang,
              )}
            </span>
          </button>
        </div>
      </section>

      {/* Visual Interactive 3-Tier Budget Tree */}
      <section
        className={s.sectionCard}
        aria-label={t("Interactive 3-tier budget tree", "Etkileşimli 3 kademeli bütçe ağacı")}
      >
        <div className={s.bandHeader}>
          <h2 className={s.bandTitle}>
            {t("3. Interactive 3-Tier Budget Tree", "3. Etkileşimli 3 Kademeli Bütçe Ağacı")}
          </h2>
          <span className={`${s.bandMeta} ${s.mono}`}>
            {t(
              "Owner Allowlist → Scoped Manager Delegation → Worker Payment Execution",
              "Sahip İzin Listesi → Sınırlı Yönetici Yetkisi → Çalışan Ödeme Yürütmesi",
            )}
          </span>
        </div>

        <div className={s.treeCanvas}>
          {/* TIER 1: OWNER */}
          <div className={`${s.tierNode} ${s.tierNodeOwner}`}>
            <div className={s.nodeTop}>
              <div>
                <div className={s.nodeRole}>
                  {t("1. Corporate Treasury (Owner)", "1. Kurumsal Hazine (Şirket Sahibi)")}
                </div>
                <div className={`${s.nodeAddr} ${s.mono}`}>
                  {shortAddr(state.owner)} · approve_pair(), revoke_pair(), fund(), revoke(), close()
                </div>
              </div>
              <div className={s.btnRow}>
                <span className={`${s.roleTag} ${s.roleTagAccent}`}>
                  {t("Full Treasury Custody", "Tam Hazine Yetkisi")}
                </span>
                <span
                  className={`${s.roleTag} ${
                    state.status === 1
                      ? s.roleTagTeal
                      : state.status === 2
                        ? s.roleTagAmber
                        : s.roleTagMuted
                  }`}
                >
                  {missionLabel}
                </span>
              </div>
            </div>

            <div className={s.nodeMetrics}>
              <div>
                <small>{t("Vault Liability (Unlocked + Active)", "Kasa Yükümlülüğü (Serbest + Aktif)")}</small>
                <b className={s.mono}>
                  {formatStroopsToDecimal(refundablePreview)} {props.assetSymbol}
                </b>
              </div>
              <div>
                <small>{t("Unallocated Reserve", "Tahsis Edilmemiş Rezerv")}</small>
                <b className={`${s.mono} ${s.valAmber}`}>
                  {formatStroopsToDecimal(state.unlocked)} {props.assetSymbol}
                </b>
              </div>
              <div>
                <small>{t("Refunded on Close", "Kapanışta İade")}</small>
                <b className={`${s.mono} ${s.valTeal}`}>
                  {formatStroopsToDecimal(state.refunded)} {props.assetSymbol}
                </b>
              </div>
            </div>

            <div className={s.tierPanels}>
              {/* Fund & Close */}
              <div className={s.subPanel}>
                <div className={s.subPanelTitle}>
                  <span>{t("Fund Vault & Close Mission", "Kasayı Fonla ve Görevi Kapat")}</span>
                  <span className={`${s.roleTag} ${s.roleTagAccent}`}>
                    {t("Owner Only", "Yalnızca Şirket Sahibi")}
                  </span>
                </div>

                <div className={s.field}>
                  <label className={s.fieldLabel} htmlFor="owner-signer-select">
                    {t("Acting Signer (sourceAccount)", "İşlemi İmzalayan (sourceAccount)")}
                  </label>
                  <select
                    id="owner-signer-select"
                    className={s.select}
                    value={ownerSigner}
                    onChange={(e) => setOwnerSigner(e.target.value)}
                  >
                    <option value={state.owner}>
                      {t(
                        `Owner (${props.actors.owner.alias}) — Authorized`,
                        `Şirket Sahibi (${props.actors.owner.alias}) — Yetkili`,
                      )}
                    </option>
                    <option value={state.manager}>
                      {t(
                        `Manager (${props.actors.manager.alias}) — LOCAL_WRONG_ACTOR`,
                        `Yönetici (${props.actors.manager.alias}) — LOCAL_WRONG_ACTOR`,
                      )}
                    </option>
                    <option value={props.actors.research.address}>
                      {t("Research Agent — LOCAL_WRONG_ACTOR", "Araştırma Ajanı — LOCAL_WRONG_ACTOR")}
                    </option>
                    <option value={state.contractId}>
                      {t(
                        "Vault Contract C... — LOCAL_INVALID_SOURCE_ACCOUNT",
                        "Kasa Sözleşmesi C... — LOCAL_INVALID_SOURCE_ACCOUNT",
                      )}
                    </option>
                  </select>
                </div>

                <div className={s.field}>
                  <label className={s.fieldLabel} htmlFor="owner-fund-amount">
                    {t(`Fund Amount (${props.assetSymbol})`, `Fon Tutarı (${props.assetSymbol})`)} ·{" "}
                    <span className={s.mono}>{fundStroopsPreview}</span>
                  </label>
                  <input
                    id="owner-fund-amount"
                    className={`${s.input} ${s.mono}`}
                    type="text"
                    value={fundAmount}
                    onChange={(e) => setFundAmount(e.target.value)}
                    placeholder="0.50"
                  />
                </div>

                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.actionBtn}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: `Owner Fund (${fundAmount.trim()} ${props.assetSymbol})`,
                          attemptedAmountText: fundAmount.trim(),
                          op: {
                            action: "fund",
                            sourceAccount: ownerSigner,
                            amount: fundAmount.trim(),
                          },
                        },
                      ])
                    }
                  >
                    {t(`Fund ${props.assetSymbol}`, `${props.assetSymbol} Fonla`)}
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => setFundAmount("0.25")}
                  >
                    0.25
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => setFundAmount("1.00")}
                  >
                    1.00
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnAmber}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: `Close Mission (refunds ${formatStroopsToDecimal(refundablePreview)} ${props.assetSymbol})`,
                          op: {
                            action: "close",
                            sourceAccount: ownerSigner,
                          },
                        },
                      ])
                    }
                  >
                    {t(
                      `Close Mission (Refund ${formatStroopsToDecimal(refundablePreview)} ${props.assetSymbol})`,
                      `Görevi Kapat (İade ${formatStroopsToDecimal(refundablePreview)} ${props.assetSymbol})`,
                    )}
                  </button>
                </div>
              </div>

              {/* Allowlist Pair Manager */}
              <div className={s.subPanel}>
                <div className={s.subPanelTitle}>
                  <span>
                    {t(
                      `Owner Allowlist (${state.approvedPairs.length}/${MAX_APPROVED_PAIRS} Pairs)`,
                      `Şirket Sahibi İzin Listesi (${state.approvedPairs.length}/${MAX_APPROVED_PAIRS} Çift)`,
                    )}
                  </span>
                  <span className={`${s.roleTag} ${s.roleTagTeal}`}>
                    {t("Reversible Pause", "Geri Alınabilir Duraklatma")}
                  </span>
                </div>

                <div className={s.pairList}>
                  {state.approvedPairs.length === 0 ? (
                    <div style={{ fontSize: "12px", color: "var(--muted)" }}>
                      {t(
                        "No approved (agent, vendor) pairs. Approve a pair below before allocating grants.",
                        "Onaylı (ajan, tedarikçi) çifti yok. Tahsis oluşturmadan önce aşağıdan bir çift onaylayın.",
                      )}
                    </div>
                  ) : (
                    state.approvedPairs.map((pair) => (
                      <div key={`${pair.agent}-${pair.vendor}`} className={s.pairRow}>
                        <span className={s.mono}>
                          {actorShortAlias(pair.agent, props.actors)} ({shortAddr(pair.agent)}) →{" "}
                          {actorShortAlias(pair.vendor, props.actors)} ({shortAddr(pair.vendor)})
                        </span>
                        <button
                          type="button"
                          className={s.actionBtnCrimson}
                          onClick={() =>
                            applyOperationsBatch([
                              {
                                label: `revoke_pair (${actorShortAlias(pair.agent, props.actors)}, ${actorShortAlias(pair.vendor, props.actors)})`,
                                op: {
                                  action: "revoke_pair",
                                  sourceAccount: ownerSigner,
                                  agent: pair.agent,
                                  vendor: pair.vendor,
                                },
                              },
                            ])
                          }
                        >
                          {t("Revoke Pair", "Çifti İptal Et")}
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <div className={s.formGrid}>
                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="pair-agent-select">
                      {t("Agent StrKey", "Ajan StrKey")}
                    </label>
                    <select
                      id="pair-agent-select"
                      className={s.select}
                      value={pairAgentChoice}
                      onChange={(e) => setPairAgentChoice(e.target.value)}
                    >
                      <option value={props.actors.research.address}>
                        Research ({shortAddr(props.actors.research.address)})
                      </option>
                      <option value={props.actors.vision.address}>
                        Vision ({shortAddr(props.actors.vision.address)})
                      </option>
                      <option value="__custom__">{t("Custom StrKey…", "Özel StrKey…")}</option>
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="pair-vendor-select">
                      {t("Vendor StrKey", "Tedarikçi StrKey")}
                    </label>
                    <select
                      id="pair-vendor-select"
                      className={s.select}
                      value={pairVendorChoice}
                      onChange={(e) => setPairVendorChoice(e.target.value)}
                    >
                      <option value={props.actors.vendor_research.address}>
                        {t("Vendor Research", "Tedarikçi Research")} (
                        {shortAddr(props.actors.vendor_research.address)})
                      </option>
                      <option value={props.actors.vendor_vision.address}>
                        {t("Vendor Vision", "Tedarikçi Vision")} (
                        {shortAddr(props.actors.vendor_vision.address)})
                      </option>
                      <option value="__custom__">{t("Custom StrKey…", "Özel StrKey…")}</option>
                    </select>
                  </div>

                  {pairAgentChoice === "__custom__" && (
                    <div className={s.field}>
                      <label className={s.fieldLabel} htmlFor="pair-custom-agent">
                        {t("Custom Agent Address", "Özel Ajan Adresi")}
                      </label>
                      <input
                        id="pair-custom-agent"
                        className={`${s.input} ${s.mono}`}
                        value={customPairAgent}
                        onChange={(e) => setCustomPairAgent(e.target.value)}
                        placeholder={t(
                          "G... worker account key (C... cannot sign pay)",
                          "G... çalışan hesap anahtarı (C... pay imzalayamaz)",
                        )}
                      />
                    </div>
                  )}

                  {pairVendorChoice === "__custom__" && (
                    <div className={s.field}>
                      <label className={s.fieldLabel} htmlFor="pair-custom-vendor">
                        {t("Custom Vendor Address", "Özel Tedarikçi Adresi")}
                      </label>
                      <input
                        id="pair-custom-vendor"
                        className={`${s.input} ${s.mono}`}
                        value={customPairVendor}
                        onChange={(e) => setCustomPairVendor(e.target.value)}
                        placeholder="G..."
                      />
                    </div>
                  )}
                </div>

                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.actionBtn}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: `approve_pair (${actorShortAlias(resolvedPairAgent, props.actors)}, ${actorShortAlias(resolvedPairVendor, props.actors)})`,
                          op: {
                            action: "approve_pair",
                            sourceAccount: ownerSigner,
                            agent: resolvedPairAgent,
                            vendor: resolvedPairVendor,
                          },
                        },
                      ])
                    }
                  >
                    {t("Approve Pair", "Çifti Onayla")}
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: "approve_pair (research, vendor_research)",
                          op: {
                            action: "approve_pair",
                            sourceAccount: ownerSigner,
                            agent: props.actors.research.address,
                            vendor: props.actors.vendor_research.address,
                          },
                        },
                      ])
                    }
                  >
                    {t("Approve Research Pair", "Research Çiftini Onayla")}
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: "approve_pair (vision, vendor_vision)",
                          op: {
                            action: "approve_pair",
                            sourceAccount: ownerSigner,
                            agent: props.actors.vision.address,
                            vendor: props.actors.vendor_vision.address,
                          },
                        },
                      ])
                    }
                  >
                    {t("Approve Vision Pair", "Vision Çiftini Onayla")}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className={s.connectorV} aria-hidden="true" />

          {/* TIER 2: MANAGER */}
          <div className={`${s.tierNode} ${s.tierNodeManager}`}>
            <div className={s.nodeTop}>
              <div>
                <div className={s.nodeRole}>
                  {t("2. Mission Manager (Scoped Delegator)", "2. Görev Yöneticisi (Sınırlı Yetki)")}
                </div>
                <div className={`${s.nodeAddr} ${s.mono}`}>
                  {shortAddr(state.manager)} ·{" "}
                  {t("grant() only to Owner-approved pairs", "yalnızca Sahip onaylı çiftlere grant()")}
                </div>
              </div>
              <span className={`${s.roleTag} ${s.roleTagCrimson}`}>
                {t(
                  "0 Withdraw · 0 Close · 0 Allowlist Authority",
                  "0 Çekim · 0 Kapanış · 0 İzin Listesi Yetkisi",
                )}
              </span>
            </div>

            <div className={s.nodeMetrics}>
              <div>
                <small>{t("Active Allocated", "Aktif Tahsisli")}</small>
                <b className={`${s.mono} ${s.valAccent}`}>
                  {formatStroopsToDecimal(state.activeAllocated)} {props.assetSymbol}
                </b>
              </div>
              <div>
                <small>{t("Cumulative Spent", "Kümülatif Harcanan")}</small>
                <b className={`${s.mono} ${s.valTeal}`}>
                  {formatStroopsToDecimal(state.spent)} {props.assetSymbol}
                </b>
              </div>
              <div>
                <small>{t("Lifetime Grants", "Toplam Tahsisler")}</small>
                <b className={s.mono}>
                  {state.grantCount} / {MAX_GRANTS}
                </b>
              </div>
            </div>

            <div className={s.tierPanels}>
              <div className={`${s.subPanel} ${s.subPanelFull}`}>
                <div className={s.subPanelTitle}>
                  <span>{t("Allocate Grant (grant)", "Tahsis Oluştur (grant)")}</span>
                  <span className={`${s.roleTag} ${s.roleTagAmber}`}>
                    {t(
                      "Requires Approved Pair + Unlocked Reserve",
                      "Onaylı Çift + Serbest Rezerv Gerekir",
                    )}
                  </span>
                </div>

                <div className={s.formGridThree}>
                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-id-input">
                      <span lang="en" style={{ textTransform: "none" }}>
                        grant_id (^[A-Za-z0-9_]&#123;1,32&#125;$)
                      </span>
                    </label>
                    <input
                      id="grant-id-input"
                      className={`${s.input} ${s.mono}`}
                      value={newGrantId}
                      onChange={(e) => setNewGrantId(e.target.value)}
                      placeholder="analytics"
                    />
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-signer-select">
                      {t("Acting Signer (sourceAccount)", "İşlemi İmzalayan (sourceAccount)")}
                    </label>
                    <select
                      id="grant-signer-select"
                      className={s.select}
                      value={managerSigner}
                      onChange={(e) => setManagerSigner(e.target.value)}
                    >
                      <option value={state.manager}>
                        {t(
                          `Manager (${props.actors.manager.alias}) — Authorized`,
                          `Yönetici (${props.actors.manager.alias}) — Yetkili`,
                        )}
                      </option>
                      <option value={state.owner}>
                        {t(
                          `Owner (${props.actors.owner.alias}) — LOCAL_WRONG_ACTOR`,
                          `Şirket Sahibi (${props.actors.owner.alias}) — LOCAL_WRONG_ACTOR`,
                        )}
                      </option>
                      <option value={props.actors.research.address}>
                        {t("Research Agent — LOCAL_WRONG_ACTOR", "Araştırma Ajanı — LOCAL_WRONG_ACTOR")}
                      </option>
                      <option value={state.contractId}>
                        {t(
                          "Vault Contract C... — LOCAL_INVALID_SOURCE_ACCOUNT",
                          "Kasa Sözleşmesi C... — LOCAL_INVALID_SOURCE_ACCOUNT",
                        )}
                      </option>
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-expiry-input">
                      {t("Expiry (UNIX epoch sec)", "Bitiş (UNIX epoch sn)")}
                    </label>
                    <input
                      id="grant-expiry-input"
                      className={`${s.input} ${s.mono}`}
                      value={newGrantExpiryInput}
                      onChange={(e) => setNewGrantExpiryInput(e.target.value)}
                    />
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-agent-select">
                      {t("Worker Agent", "Çalışan Ajan")}
                    </label>
                    <select
                      id="grant-agent-select"
                      className={s.select}
                      value={newGrantAgentChoice}
                      onChange={(e) => setNewGrantAgentChoice(e.target.value)}
                    >
                      <option value={props.actors.research.address}>
                        Research ({shortAddr(props.actors.research.address)})
                      </option>
                      <option value={props.actors.vision.address}>
                        Vision ({shortAddr(props.actors.vision.address)})
                      </option>
                      <option value="__custom__">{t("Custom StrKey…", "Özel StrKey…")}</option>
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-vendor-select">
                      {t("Vendor Recipient", "Alıcı Tedarikçi")}
                    </label>
                    <select
                      id="grant-vendor-select"
                      className={s.select}
                      value={newGrantVendorChoice}
                      onChange={(e) => setNewGrantVendorChoice(e.target.value)}
                    >
                      <option value={props.actors.vendor_research.address}>
                        {t("Vendor Research", "Tedarikçi Research")} (
                        {shortAddr(props.actors.vendor_research.address)})
                      </option>
                      <option value={props.actors.vendor_vision.address}>
                        {t("Vendor Vision", "Tedarikçi Vision")} (
                        {shortAddr(props.actors.vendor_vision.address)})
                      </option>
                      <option value="__custom__">{t("Custom StrKey…", "Özel StrKey…")}</option>
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-cap-input">
                      {t(
                        `Cap / Max Per Tx (${props.assetSymbol})`,
                        `Üst Limit / İşlem Başına Limit (${props.assetSymbol})`,
                      )}
                    </label>
                    <div className={s.formGrid}>
                      <input
                        id="grant-cap-input"
                        aria-label={t("Grant cap", "Tahsis üst limiti")}
                        className={`${s.input} ${s.mono}`}
                        value={newGrantCap}
                        onChange={(e) => setNewGrantCap(e.target.value)}
                        placeholder="0.20"
                      />
                      <input
                        id="grant-max-input"
                        aria-label={t("Max per payment", "İşlem başına limit")}
                        className={`${s.input} ${s.mono}`}
                        value={newGrantMaxPerTx}
                        onChange={(e) => setNewGrantMaxPerTx(e.target.value)}
                        placeholder="0.10"
                      />
                    </div>
                  </div>

                  {newGrantAgentChoice === "__custom__" && (
                    <div className={s.field}>
                      <label className={s.fieldLabel} htmlFor="grant-custom-agent">
                        {t("Custom Agent Address", "Özel Ajan Adresi")}
                      </label>
                      <input
                        id="grant-custom-agent"
                        className={`${s.input} ${s.mono}`}
                        value={customGrantAgent}
                        onChange={(e) => setCustomGrantAgent(e.target.value)}
                        placeholder={t(
                          "G... worker account key (C... cannot sign pay)",
                          "G... çalışan hesap anahtarı (C... pay imzalayamaz)",
                        )}
                      />
                    </div>
                  )}

                  {newGrantVendorChoice === "__custom__" && (
                    <div className={s.field}>
                      <label className={s.fieldLabel} htmlFor="grant-custom-vendor">
                        {t("Custom Vendor Address", "Özel Tedarikçi Adresi")}
                      </label>
                      <input
                        id="grant-custom-vendor"
                        className={`${s.input} ${s.mono}`}
                        value={customGrantVendor}
                        onChange={(e) => setCustomGrantVendor(e.target.value)}
                        placeholder="G..."
                      />
                    </div>
                  )}
                </div>

                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.actionBtn}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: `Manager grant '${newGrantId.trim()}' (${newGrantCap.trim()} ${props.assetSymbol})`,
                          attemptedAmountText: newGrantCap.trim(),
                          op: {
                            action: "grant",
                            sourceAccount: managerSigner,
                            grantId: newGrantId.trim(),
                            agent: resolvedGrantAgent,
                            vendor: resolvedGrantVendor,
                            cap: newGrantCap.trim(),
                            maxPerPayment: newGrantMaxPerTx.trim(),
                            expiry: newGrantExpiryInput.trim(),
                          },
                        },
                      ])
                    }
                  >
                    {t("Allocate Grant", "Tahsis Oluştur")}
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => setNewGrantExpiryInput((state.now + 3600n).toString())}
                  >
                    {t("Expiry: Now + 1h", "Bitiş: Şimdi + 1s")}
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => setNewGrantExpiryInput(state.missionExpiry.toString())}
                  >
                    {t("Expiry: Mission End", "Bitiş: Görev Sonu")}
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => {
                      setNewGrantId(`research_${state.grantCount + 1}`);
                      setNewGrantAgentChoice(props.actors.research.address);
                      setNewGrantVendorChoice(props.actors.vendor_research.address);
                      setNewGrantCap("0.15");
                      setNewGrantMaxPerTx("0.10");
                      setNewGrantExpiryInput(state.missionExpiry.toString());
                    }}
                  >
                    {t("Preset: Research Top-Up", "Şablon: Research Takviye")}
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnCrimson}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: "Manager Boundary: approve_pair() → LOCAL_WRONG_ACTOR",
                          op: {
                            action: "approve_pair",
                            sourceAccount: state.manager,
                            agent: props.actors.research.address,
                            vendor: props.actors.vendor_vision.address,
                          },
                        },
                      ])
                    }
                  >
                    {t(
                      "Test Manager approve_pair() (LOCAL_WRONG_ACTOR)",
                      "Yönetici approve_pair() Testi (LOCAL_WRONG_ACTOR)",
                    )}
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnCrimson}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: "Manager Boundary: Exceeds Unlocked (#7 InsufficientUnlocked)",
                          attemptedAmountText: formatStroopsToDecimal(state.unlocked + 100_000n),
                          op: {
                            action: "grant",
                            sourceAccount: state.manager,
                            grantId: `over_unlocked_${session.nextOpSeq}`,
                            agent: props.actors.research.address,
                            vendor: props.actors.vendor_research.address,
                            cap: formatStroopsToDecimal(state.unlocked + 100_000n),
                            maxPerPayment: formatStroopsToDecimal(state.unlocked + 100_000n),
                            expiry: state.missionExpiry.toString(),
                          },
                        },
                      ])
                    }
                  >
                    {t("Test #7 InsufficientUnlocked", "#7 InsufficientUnlocked Testi")}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className={s.connectorV} aria-hidden="true" />
          <div className={s.branchSplit} aria-hidden="true" />

          {/* TIER 3: WORKER GRANTS */}
          {grantViews.length === 0 ? (
            <div className={s.emptyWorkers}>
              {lang === "tr" ? (
                <>
                  <strong>Henüz oluşturulmuş tahsis yok.</strong> 1. Kademede bir (ajan,
                  tedarikçi) çifti onaylayıp USDC fonlayın, ardından 2. Kademede tahsis oluşturun
                  — veya yukarıdaki Test Panosunda <span className={s.mono}>#9 GrantNotFound</span>{" "}
                  / <span className={s.mono}>#4 MissionNotActive</span> testlerini çalıştırın.
                </>
              ) : (
                <>
                  <strong>No grants allocated yet.</strong> Approve an (agent, vendor) pair and fund
                  USDC in Tier 1, then allocate a grant in Tier 2 — or test{" "}
                  <span className={s.mono}>#9 GrantNotFound</span> /{" "}
                  <span className={s.mono}>#4 MissionNotActive</span> in the Probe Deck above.
                </>
              )}
            </div>
          ) : (
            <div className={s.workerGrid}>
              {grantViews.map((gv) => (
                <WorkerGrantCard
                  key={gv.grantId}
                  view={gv}
                  props={props}
                  contractId={state.contractId}
                  missionStatus={state.status}
                  paidInvoices={state.paidInvoices}
                  suggestedInvoice={currentInvoiceSuggestion}
                  onExecutePay={(payload) =>
                    applyOperationsBatch([
                      {
                        label: `Worker Pay '${payload.grantId}' (${payload.amount} ${props.assetSymbol})`,
                        attemptedAmountText: payload.amount,
                        op: {
                          action: "pay",
                          sourceAccount: payload.sourceAccount,
                          grantId: payload.grantId,
                          vendor: payload.vendor,
                          invoiceId: payload.invoiceId,
                          amount: payload.amount,
                        },
                      },
                    ])
                  }
                  onExecuteRevoke={(grantId, sourceAccount) =>
                    applyOperationsBatch([
                      {
                        label: `Owner Revoke Grant '${grantId}'`,
                        op: {
                          action: "revoke",
                          sourceAccount,
                          grantId,
                        },
                      },
                    ])
                  }
                />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Bottom Split: Honest Decision Log & Manifest Export */}
      <section
        className={s.bottomGrid}
        aria-label={t("Decision timeline and manifest export", "Karar zaman çizelgesi ve manifest dışa aktarımı")}
      >
        {/* Decision Log */}
        <div className={s.panelCard}>
          <div className={s.panelHead}>
            <h2>{t(`4. Honest Decision Log (${session.logs.length})`, `4. Şeffaf Karar Günlüğü (${session.logs.length})`)}</h2>
            <div className={s.btnRow}>
              {(
                [
                  ["all", t("All", "Tümü")],
                  ["ok", t("OK", "Onaylandı")],
                  ["contract_rule", t("Contract #N", "Sözleşme Hatası")],
                  ["local_planner", t("Local Guard", "Yerel Koruma")],
                ] as const
              ).map(([filterKey, label]) => (
                <button
                  key={filterKey}
                  type="button"
                  aria-pressed={logFilter === filterKey}
                  className={`${s.presetBtn} ${logFilter === filterKey ? s.presetBtnActive : ""}`}
                  onClick={() => setLogFilter(filterKey)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className={s.logList} aria-live="polite">
            {filteredLogs.map((entry) => (
              <div
                key={entry.id}
                className={`${s.logEntry} ${
                  entry.outcome === "ok"
                    ? s.logEntryOk
                    : entry.outcome === "contract_rule"
                      ? s.logEntryContract
                      : entry.outcome === "local_planner"
                        ? s.logEntryGuard
                        : ""
                }`}
              >
                <div className={s.logTop}>
                  <span
                    className={`${s.roleTag} ${
                      entry.outcome === "ok"
                        ? s.roleTagTeal
                        : entry.outcome === "contract_rule"
                          ? s.roleTagCrimson
                          : entry.outcome === "local_planner"
                            ? s.roleTagAmber
                            : s.roleTagAccent
                    }`}
                  >
                    {renderLocalized(lang, entry.badgeText)}
                  </span>
                  <span className={`${s.mono}`} style={{ fontSize: "11px", color: "var(--muted)" }}>
                    #{entry.step} · {entry.timestampUtc} · {t("Local Preflight", "Yerel Ön Kontrol")}
                  </span>
                </div>

                <div className={s.logMsg}>
                  <strong>{renderLocalized(lang, entry.actionLabel)}:</strong>{" "}
                  {renderLocalized(lang, entry.message)}
                </div>

                <div className={`${s.logEffects} ${s.mono}`}>
                  {renderLocalized(lang, entry.affectedSummary)}
                  {entry.postCloseRefundSummary
                    ? ` · ${t("Post-Close Summary:", "Kapanış Sonrası Özeti:")} ${renderLocalized(lang, entry.postCloseRefundSummary)}`
                    : ""}
                </div>

                <div className={s.logMeta}>
                  <span>
                    {t("Actor:", "Aktör:")} {renderLocalized(lang, entry.actorLabel)}
                  </span>
                  <span className={s.mono}>
                    {t("source:", "kaynak:")} {entry.sourceAccountLabel}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Manifest Export */}
        <div className={s.panelCard}>
          <div className={s.panelHead}>
            <h2>
              {t("5. Manifest Export (SDK Planner)", "5. Kural Dosyası Dışa Aktarımı (SDK)")}
            </h2>
            <span
              className={`${s.roleTag} ${
                manifestValidation.ok && replayComparison.ok && releaseGuard.ok
                  ? s.roleTagTeal
                  : s.roleTagCrimson
              }`}
            >
              {manifestValidation.ok && replayComparison.ok && releaseGuard.ok
                ? t(
                    "Schema & Replay Verified (Local Preflight)",
                    "Şema ve Tekrar Doğrulandı (Yerel Ön Kontrol)",
                  )
                : t("Export Blocked / Divergence", "Dışa Aktarım Engellendi / Sapma")}
            </span>
          </div>

          <div className={s.btnRow}>
            <button
              type="button"
              className={s.actionBtn}
              disabled={!releaseGuard.ok}
              onClick={() => void handleCopyManifest()}
            >
              {t("Copy Manifest JSON", "Manifest JSON Kopyala")}
            </button>
            <button
              type="button"
              className={s.actionBtnSecondary}
              disabled={!releaseGuard.ok}
              onClick={handleDownloadManifest}
            >
              {t("Download manifest.json", "manifest.json İndir")}
            </button>
          </div>

          {copyFeedback && (
            <div style={{ fontSize: "12px", color: "var(--teal)" }} role="status">
              {renderLocalized(lang, copyFeedback)}
            </div>
          )}

          <label className={s.checkRow}>
            <input
              type="checkbox"
              checked={includeRejectedInManifest}
              onChange={(e) => setIncludeRejectedInManifest(e.target.checked)}
            />
            <span>
              {t(
                "Include valid rejected contract/actor probes (malformed & secret inputs stay excluded)",
                "Geçerli reddedilen sözleşme/aktör testlerini dahil et (bozuk ve gizli girişler hariç tutulur)",
              )}
            </span>
          </label>

          {(sanitizedExport.excludedSecretCount > 0 || sanitizedExport.excludedMalformedCount > 0) && (
            <div style={{ fontSize: "12px", color: "var(--crimson)" }} role="status">
              {t(
                `Sanitized from export: ${sanitizedExport.excludedSecretCount} secret-shaped · ${sanitizedExport.excludedMalformedCount} malformed input(s).`,
                `Dışa aktarımdan temizlendi: ${sanitizedExport.excludedSecretCount} gizli biçimli · ${sanitizedExport.excludedMalformedCount} bozuk giriş.`,
              )}
            </div>
          )}

          <div className={`${s.cliBox} ${s.mono}`}>
            node sdk/cli.mjs --manifest float402-sandbox-manifest.json --offline --json
          </div>
          <div style={{ fontSize: "12px", color: "var(--ink-2)" }}>
            {t("Or via npm:", "Veya npm ile:")}{" "}
            <span className={s.mono}>
              npm run --silent sdk:plan -- --manifest float402-sandbox-manifest.json --offline --json
            </span>
          </div>

          <div
            style={{
              fontSize: "12px",
              color: replayComparison.ok ? "var(--teal)" : "var(--amber)",
            }}
          >
            {t("Offline Replay Self-Check:", "Çevrimdışı Tekrar Öz-Kontrolü:")}{" "}
            <strong className={s.mono}>
              {replayComparison.ok
                ? t(
                    `PASS (${offlineReplayCheck.summary.succeededCount}/${offlineReplayCheck.summary.totalOperations} succeeded, status: ${missionLabel}, balance OK)`,
                    `GEÇTİ (${offlineReplayCheck.summary.succeededCount}/${offlineReplayCheck.summary.totalOperations} başarılı, durum: ${missionLabel}, muhasebe dengesi tamam)`,
                  )
                : t(
                    `FAILED (${replayComparison.mismatches[0] ?? offlineReplayCheck.message})`,
                    `BAŞARISIZ (${replayComparison.mismatches[0] ?? offlineReplayCheck.message})`,
                  )}
            </strong>
          </div>

          <div className={s.honestyBox}>
            {lang === "tr" ? (
              <>
                <strong>Harici İmzalayıcı Gereksinimi:</strong> Manifest dışa aktarımı yalnızca
                imzasız işlemler hazırlar. Gerçek Stellar Testnet işlemleri göndermek için harici
                Sahip, Yönetici ve Çalışan imzalama anahtarları (<span className={s.mono}>S...</span>{" "}
                gizli anahtarları burada asla kabul edilmez) ve açık insan onayı gerekir.
              </>
            ) : (
              <>
                <strong>External Signer Requirement:</strong> Exporting a manifest prepares unsigned
                operations only. Submitting real Stellar Testnet transactions requires external
                Owner, Manager, and Worker signing keys (<span className={s.mono}>S...</span> seeds are
                never accepted here) and explicit human approval.
              </>
            )}
          </div>

          <pre
            className={`${s.jsonPreview} ${s.mono}`}
            aria-label={t("Exported manifest JSON preview", "Dışa aktarılan manifest JSON önizlemesi")}
          >
            {manifestJson}
          </pre>
        </div>
      </section>

      <PolicyComparePanel
        contractId={props.contractId}
        assetContractId={props.assetContractId}
        assetSymbol={props.assetSymbol}
        missionExpiry={props.missionExpiry}
        grantExpiry={props.grantExpiry}
        actors={props.actors}
      />

      </main>

      <footer className={s.footer}>
        {lang === "tr" ? (
          <div>
            <strong>Yalnızca Tarayıcı İçi Yerel Ön Kontrol:</strong> Tam sayı 7 ondalıklı{" "}
            <span className={s.mono}>bigint</span> stroops ile{" "}
            <span className={s.mono}>web/src/lib/sandbox/policy-engine.mjs</span> kullanır. Sıfır{" "}
            <span className={s.mono}>S...</span> gizli anahtarı, sıfır RPC yazımı ve sıfır zincir
            üstü işlem.
          </div>
        ) : (
          <div>
            <strong>Browser-Safe Local Preflight Only:</strong> Uses{" "}
            <span className={s.mono}>web/src/lib/sandbox/policy-engine.mjs</span> with integer
            7-decimal <span className={s.mono}>bigint</span> stroops. Zero{" "}
            <span className={s.mono}>S...</span> secret keys, zero RPC writes, and zero on-chain
            transactions.
          </div>
        )}
        <div className={s.mono}>
          {props.assetSymbol} SAC {shortAddr(props.assetContractId)} ·{" "}
          {t("Testnet Passphrase Enforced", "Testnet Ağ Kimliği Zorunlu")}
        </div>
      </footer>
    </>
  );
}
