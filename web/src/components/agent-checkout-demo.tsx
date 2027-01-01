"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MissionShell } from "@/components/mission-shell";
import { tx, type Lang } from "@/lib/i18n";
import { useUiPreferences } from "@/lib/ui-preferences";
import {
  CHECKOUT_RECOVERY_STORAGE_KEY,
  canRunIdempotentRetry,
  canRunTamperedConflict,
  doesQuoteMatchForm,
  isLoopbackBrowserHostname,
  markRecordSettled,
  parseStoredRecoveryRecord,
  prepareAmbiguousAuthorizeRecord,
  reconcileRecoveryWithServerState,
  resolveLocalCheckoutOrigin,
  type CheckoutRecoveryRecord,
  type ServerJobSummary,
} from "@/lib/checkout/checkout-state";
import { selectCheckoutFetch, type CheckoutFetch } from "@/lib/checkout/browser-checkout";
import type { ActorKey, ActorInfo } from "@/lib/stellar/evidence";
import { shortAddress, stroopsToDecimal } from "@/lib/stellar/format";
import s from "@/app/checkout/checkout.module.css";

const LOOPBACK_BASE_URL = "http://127.0.0.1:4021";
const REQUEST_TIMEOUT_MS = 2500;

// One engine per tab, so the simulated session survives moving between pages.
let checkoutFetch: CheckoutFetch | null = null;
function requireCheckoutFetch(): CheckoutFetch {
  if (!checkoutFetch) throw new Error("Checkout engine is not ready.");
  return checkoutFetch;
}

type AgentCheckoutDemoProps = {
  contractId: string;
  assetContractId: string;
  assetSymbol: string;
  explorerBase: string;
  actors: Record<ActorKey, ActorInfo>;
};

type DatasetMeta = {
  id: string;
  title: string;
  subtitle: string;
  unitLabel: string;
};

type GrantStateView = {
  grantId: string;
  agent: string;
  vendor: string;
  capStroops: string;
  spentStroops: string;
  remainingStroops: string;
  maxPerPaymentStroops: string;
  expiry: string;
  revoked: boolean;
  computedStatus: number;
  pairApproved: boolean;
};

type CheckoutLedgerState = {
  status: number;
  sessionId?: string;
  currentNowSec?: string;
  missionExpiry?: string;
  fundedStroops: string;
  spentStroops: string;
  unlockedStroops: string;
  activeAllocatedStroops: string;
  refundedStroops: string;
  invariantOk: boolean;
  invariant: {
    ok: boolean;
    fundedStroops: string;
    accountSumStroops: string;
    liabilityStroops: string;
    reason: string | null;
  };
  grants: GrantStateView[];
  approvedPairs: Array<{ agent: string; vendor: string }>;
  paidInvoices: string[];
  settlementMode: string;
  x402Compliant: boolean;
  sessionPersistence: string;
};

type QuotePayload = {
  sessionId?: string;
  ok?: boolean;
  paymentRequired?: boolean;
  jobId: string;
  invoiceId: string;
  vendorAddress: string;
  vendorAlias: string;
  currency: string;
  decimals: number;
  amountStroops: string;
  requestFingerprint: string;
  datasetId: string;
  settlementMode?: string;
  x402Compliant?: boolean;
  sessionPersistence?: string;
};

type ReceiptPayload = {
  receiptId: string;
  jobId: string;
  invoiceId: string;
  grantId: string;
  agentAlias: string;
  vendorAlias: string;
  vendorAddress: string;
  datasetId: string;
  currency: string;
  amountStroops: string;
  amountFormatted: string;
  requestFingerprint: string;
  settledAtUtc: string;
  verificationLayer: string;
  settlementMode: string;
  x402Compliant: boolean;
  sessionPersistence: string;
};

type HttpLogEntry = {
  id: number;
  method: string;
  path: string;
  status: number | string;
  debited: boolean | null;
  idempotentReplay: boolean;
  summary: string;
  atUtc: string;
};

type ConnectionStatus = "checking" | "online" | "offline";

function formatStroopsSafe(raw: string | undefined, symbol: string): string {
  if (!raw || !/^\d+$/.test(raw)) return `0.00 ${symbol}`;
  return `${stroopsToDecimal(BigInt(raw))} ${symbol}`;
}

function previewAmountLabel(raw: string, symbol: string, lang: Lang): string {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return tx(
      lang,
      "Malformed integer stroops (server will reject with 400)",
      "Geçersiz tam sayı stroop değeri (sunucu 400 ile reddeder)",
    );
  }
  const val = BigInt(trimmed);
  if (val <= 0n) {
    return tx(
      lang,
      "Zero amount (server will reject with 400)",
      "Sıfır tutar (sunucu 400 ile reddeder)",
    );
  }
  return `${stroopsToDecimal(val)} ${symbol} (${trimmed} stroops)`;
}

function localizeDatasetTitle(ds: DatasetMeta, lang: Lang): string {
  if (lang !== "tr") return ds.title;
  if (ds.id === "q4-agent-spend") return "Q4 Ajan Bütçe Dağılımı ve Harcaması";
  if (ds.id === "q4-vendor-mix") return "Q4 Onaylı Tedarikçi Ödeme Dağılımı";
  return ds.title;
}

function localizeConnError(raw: string, lang: Lang): string {
  if (lang !== "tr") return raw;
  if (/failed to fetch|networkerror|load failed|aborted|abort/i.test(raw)) {
    return "Yerel 127.0.0.1:4021 sunucusuna ulaşılamadı veya zaman aşımına uğradı.";
  }
  if (/unexpected response/i.test(raw)) {
    return "Yerel sunucu beklenmeyen bir yanıt döndürdü.";
  }
  return raw;
}

function localizeReconcileNotice(
  lang: Lang,
  reconciled: ReturnType<typeof reconcileRecoveryWithServerState>,
  saved: CheckoutRecoveryRecord,
): string | null {
  if (!reconciled.notice) return null;
  if (lang !== "tr") return reconciled.notice;
  const invShort = saved.job.invoiceId.slice(0, 10);
  if (reconciled.outcome === "session_changed") {
    return `Önceki bellek içi oturum sona erdi (sunucu yeniden başlatıldı veya oturum sıfırlandı). Kayıtlı iş ${saved.job.jobId} (fatura ${invShort}...) temizlendi — yeni bir demo akışı için yeni bir 402 ödeme isteği alın.`;
  }
  if (reconciled.outcome === "missing_on_server") {
    return `Kayıtlı iş ${saved.job.jobId} sunucuda bulunamadı; yeni bir 402 ödeme isteği alın.`;
  }
  if (reconciled.outcome === "reconciled_settled") {
    return saved.phase === "ambiguous"
      ? `Aynı fatura (${invShort}...) uzlaştırıldı: sunucu ${saved.job.jobId} işini zaten tamamlamış (0 ek çekim).`
      : `Etkin sunucu oturumundan tamamlanmış ${saved.job.jobId} işi geri yüklendi.`;
  }
  if (reconciled.outcome === "ambiguous_still_unsettled") {
    return `Önceki yetkilendirme yanıtı düştü ve ${saved.job.jobId} hâlâ ödenmedi (teklif aşamasında). İkinci bir iş oluşturmadan tam olarak ${invShort}... faturasını göndermek için Aynı Faturayı Uzlaştır / Yeniden Dene düğmesine tıklayın.`;
  }
  if (reconciled.outcome === "quoted_ready") {
    return `Aynı oturum için ödenmemiş 402 ödeme isteği ${saved.job.jobId} geri yüklendi.`;
  }
  return reconciled.notice;
}

function readRecoveryFromStorage(): CheckoutRecoveryRecord | null {
  if (typeof window === "undefined") return null;
  try {
    return parseStoredRecoveryRecord(
      window.sessionStorage.getItem(CHECKOUT_RECOVERY_STORAGE_KEY),
    );
  } catch {
    return null;
  }
}

function writeRecoveryToStorage(record: CheckoutRecoveryRecord | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!record) {
      window.sessionStorage.removeItem(CHECKOUT_RECOVERY_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(CHECKOUT_RECOVERY_STORAGE_KEY, JSON.stringify(record));
    }
  } catch {
    // Ignore storage quota / disabled storage cleanly
  }
}

async function fetchCheckoutJson(path: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await requireCheckoutFetch()(path, {
      ...init,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { status: res.status, ok: res.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

export default function AgentCheckoutDemo(props: AgentCheckoutDemoProps) {
  const { lang, t } = useUiPreferences();
  const { contractId, assetContractId, assetSymbol, actors } = props;
  const langRef = useRef<Lang>(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  const [connStatus, setConnStatus] = useState<ConnectionStatus>("checking");
  const [connError, setConnError] = useState<string | null>(null);
  const [browserHostname, setBrowserHostname] = useState<string>("");
  const [origin, setOrigin] = useState<string>(() => resolveLocalCheckoutOrigin(null));
  const [serverSessionId, setServerSessionId] = useState<string | null>(null);
  const [datasets, setDatasets] = useState<DatasetMeta[]>([
    {
      id: "q4-agent-spend",
      title: "Q4 Agent Budget Allocation & Spend",
      subtitle: "Scoped MissionVault v2 treasury bars (USDC, 7 decimals)",
      unitLabel: "USDC",
    },
    {
      id: "q4-vendor-mix",
      title: "Q4 Approved Vendor Settlement Mix",
      subtitle: "Owner-whitelisted vendor share across Testnet MissionVault v2",
      unitLabel: "USDC",
    },
  ]);
  const [ledgerState, setLedgerState] = useState<CheckoutLedgerState | null>(null);
  const [jobCount, setJobCount] = useState(0);

  // Request builder controls
  const [selectedDataset, setSelectedDataset] = useState<string>("q4-agent-spend");
  const [amountStroopsInput, setAmountStroopsInput] = useState<string>("1200000");
  const [selectedVendor, setSelectedVendor] = useState<string>(
    props.actors.vendor_research.address,
  );

  // Active flow state
  const [activeQuote, setActiveQuote] = useState<QuotePayload | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptPayload | null>(null);
  const [recoveryRecord, setRecoveryRecord] = useState<CheckoutRecoveryRecord | null>(null);
  const [artifactBlobUrl, setArtifactBlobUrl] = useState<string | null>(null);
  const [artifactHeadersInfo, setArtifactHeadersInfo] = useState<string | null>(null);
  const [artifactDeliveryStatus, setArtifactDeliveryStatus] = useState<
    "idle" | "delivered" | "failed"
  >("idle");
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const [rawResponsePreview, setRawResponsePreview] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{
    tone: "neutral" | "ok" | "warn" | "brake";
    text: string;
  } | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [httpLogs, setHttpLogs] = useState<HttpLogEntry[]>([]);

  const logCounterRef = useRef(1);
  const activeBlobUrlRef = useRef<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const artifactVersion = useRef(0);
  const connectionVersion = useRef(0);
  const revokeArtifactUrl = useCallback(() => {
    artifactVersion.current++;
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
    setArtifactBlobUrl(null);
    setArtifactHeadersInfo(null);
  }, []);

  useEffect(() => {
    const artifacts = artifactVersion;
    const connections = connectionVersion;
    return () => {
      artifacts.current++;
      connections.current++;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
      }
    };
  }, []);

  const appendLog = useCallback(
    (entry: Omit<HttpLogEntry, "id" | "atUtc">) => {
      const id = logCounterRef.current;
      logCounterRef.current += 1;
      setHttpLogs((prev) => [
        {
          id,
          atUtc: new Date().toISOString().slice(11, 19) + "Z",
          ...entry,
        },
        ...prev.slice(0, 24),
      ]);
    },
    [],
  );

  const loadSettledArtifact = useCallback(
    async (jobId: string): Promise<boolean | undefined> => {
      revokeArtifactUrl();
      setArtifactDeliveryStatus("idle");
      const version = artifactVersion.current;
      let candidate: string | undefined;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const res = await requireCheckoutFetch()(`/api/jobs/${jobId}/artifact.svg`, {
          method: "GET",
          signal: controller.signal,
          headers: { Accept: "image/svg+xml" },
        });
        const contentType = res.headers.get("content-type") ?? "unknown";
        const csp = res.headers.get("content-security-policy") ?? "none";
        if (res.status !== 200) {
          throw new Error(`Artifact fetch returned HTTP ${res.status}`);
        }
        if (contentType.split(";")[0].trim().toLowerCase() !== "image/svg+xml") {
          throw new Error("Expected an SVG image response.");
        }
        const svgText = await res.text();
        const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
        const root = doc.documentElement;
        if (doc.querySelector("parsererror") || root.localName !== "svg" ||
            root.namespaceURI !== "http://www.w3.org/2000/svg") {
          throw new Error("Invalid SVG document.");
        }
        if (version !== artifactVersion.current) return;
        const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
        candidate = URL.createObjectURL(blob);
        const preview = new Image();
        preview.src = candidate;
        await Promise.race([
          preview.decode(),
          new Promise<never>((_, reject) => {
            const fail = () => reject(new Error("SVG decode timed out."));
            if (controller.signal.aborted) fail();
            else controller.signal.addEventListener("abort", fail, { once: true });
          }),
        ]);
        if (version !== artifactVersion.current) return;
        if (!preview.naturalWidth || !preview.naturalHeight) throw new Error("Empty SVG image.");
        activeBlobUrlRef.current = candidate;
        setArtifactBlobUrl(candidate);
        candidate = undefined;
        setArtifactHeadersInfo(`Content-Type: ${contentType} · CSP: ${csp}`);
        setArtifactDeliveryStatus("delivered");
        setArtifactError(null);
        appendLog({
          method: "GET",
          path: `/api/jobs/${jobId}/artifact.svg`,
          status: res.status,
          debited: false,
          idempotentReplay: false,
          summary: tx(
            langRef.current,
            `Fetched SVG artifact (${blob.size} bytes, ${contentType})`,
            `SVG çıktısı alındı (${blob.size} bayt, ${contentType})`,
          ),
        });
        return true;
      } catch (err) {
        if (version !== artifactVersion.current) return;
        const errMsg =
          err instanceof Error
            ? err.message
            : tx(langRef.current, "Artifact delivery failed.", "Çıktı teslimatı başarısız oldu.");
        revokeArtifactUrl();
        setArtifactDeliveryStatus("failed");
        setArtifactError(errMsg);
        appendLog({
          method: "GET",
          path: `/api/jobs/${jobId}/artifact.svg`,
          status: "FAIL",
          debited: false,
          idempotentReplay: false,
          summary: tx(
            langRef.current,
            `Artifact delivery failed (${errMsg}) — payment already settled; retry SVG download (0 debit).`,
            `Çıktı teslimatı başarısız (${errMsg}) — ödeme zaten tamamlandı; SVG indirmeyi yeniden deneyin (0 çekim).`,
          ),
        });
        return false;
      } finally {
        if (candidate) URL.revokeObjectURL(candidate);
        clearTimeout(timer);
      }
    },
    [appendLog, revokeArtifactUrl],
  );

  const checkServerAndLoad = useCallback(
    async () => {
      const connection = ++connectionVersion.current;
      artifactVersion.current++;
      const host = typeof window !== "undefined" ? window.location.hostname : "";
      const currentOrigin = typeof window !== "undefined" ? window.location.origin : "";
      if (host) setBrowserHostname(host);
      setOrigin(resolveLocalCheckoutOrigin(currentOrigin));

      checkoutFetch ??= selectCheckoutFetch(host, LOOPBACK_BASE_URL, {
        contractId,
        assetContractId,
        assetSymbol,
        actors,
      });

      setConnStatus((prev) => (prev === "online" ? "online" : "checking"));
      try {
        const saved = readRecoveryFromStorage();
        const query = saved ? "?recoverJob=" + encodeURIComponent(saved.job.jobId) : "";
        const [healthRes, stateRes] = await Promise.all([
          fetchCheckoutJson("/api/health", { method: "GET" }),
          fetchCheckoutJson("/api/state" + query, { method: "GET" }),
        ]);
        if (connection !== connectionVersion.current) return;
        if (!healthRes.ok || !stateRes.ok || !stateRes.data?.state) {
          throw new Error("Local server returned unexpected response.");
        }
        if (Array.isArray(healthRes.data.datasets)) {
          setDatasets(healthRes.data.datasets);
        }
        const nextSessionId = String(
          stateRes.data.sessionId ?? healthRes.data.sessionId ?? "",
        );
        const jobsList: ServerJobSummary[] = Array.isArray(stateRes.data.jobs)
          ? stateRes.data.jobs
          : [];
        setServerSessionId(nextSessionId);
        setLedgerState(stateRes.data.state);
        setJobCount(stateRes.data.jobCount ?? jobsList.length);
        setConnStatus("online");
        setConnError(null);

        // Reconcile any persisted quote / ambiguous authorize / settled job on reload
        if (saved && nextSessionId) {
          let probedJob: ServerJobSummary | null = stateRes.data.recoveryJob ?? null;
          if (!probedJob && saved.sessionId === nextSessionId) {
            try {
              const jobProbe = await fetchCheckoutJson(`/api/jobs/${saved.job.jobId}`, {
                method: "GET",
              });
              if (!jobProbe.ok && jobProbe.status !== 404) throw new Error("Lookup unavailable");
              if (jobProbe.ok && jobProbe.data?.job) {
                probedJob = jobProbe.data.job as ServerJobSummary;
              }
            } catch {
              if (!jobsList.some(job => job.jobId === saved.job.jobId)) {
                // An incomplete recent history and a transient error do not prove absence.
                throw new Error("Invoice lookup unavailable. Saved invoice preserved. Reconnect to retry.");
              }
            }
          }

          if (connection !== connectionVersion.current) return;
          const reconciled = reconcileRecoveryWithServerState({
            saved,
            serverSessionId: nextSessionId,
            serverJobs: jobsList,
            probedJob,
          });

          if (reconciled.clearStorage) {
            writeRecoveryToStorage(null);
            setRecoveryRecord(null);
            setActiveQuote(null);
            setActiveReceipt(null);
            revokeArtifactUrl();
            setArtifactDeliveryStatus("idle");
            setArtifactError(null);
          } else if (reconciled.outcome === "reconciled_settled") {
            setActiveQuote(reconciled.activeQuote as QuotePayload);
            setActiveReceipt(reconciled.activeReceipt as ReceiptPayload);
            setSelectedDataset(reconciled.activeQuote.datasetId);
            setAmountStroopsInput(reconciled.activeQuote.amountStroops);
            setSelectedVendor(reconciled.activeQuote.vendorAddress);
            const delivered = await loadSettledArtifact(reconciled.activeQuote.jobId);
            if (delivered === undefined) return;
            const updated = markRecordSettled(
              nextSessionId,
              reconciled.activeQuote,
              reconciled.activeReceipt,
              delivered,
            );
            setRecoveryRecord(updated);
            writeRecoveryToStorage(updated);
            if (!delivered) {
              setStatusMessage({
                tone: "brake",
                text: tx(
                  langRef.current,
                  `Reconciled settled invoice ${reconciled.activeQuote.invoiceId.slice(0, 10)}... (0 duplicate debit), but SVG artifact fetch failed. Use Retry SVG Download.`,
                  `Tamamlanmış ${reconciled.activeQuote.invoiceId.slice(0, 10)}... faturası uzlaştırıldı (0 mükerrer çekim), ancak SVG çıktısı alınamadı. SVG İndirmeyi Yeniden Dene düğmesini kullanın.`,
                ),
              });
              return;
            }
          } else if (
            reconciled.outcome === "ambiguous_still_unsettled" ||
            reconciled.outcome === "quoted_ready"
          ) {
            setActiveQuote(reconciled.activeQuote as QuotePayload);
            setActiveReceipt(null);
            revokeArtifactUrl();
            setArtifactDeliveryStatus("idle");
            setSelectedDataset(reconciled.activeQuote.datasetId);
            setAmountStroopsInput(reconciled.activeQuote.amountStroops);
            setSelectedVendor(reconciled.activeQuote.vendorAddress);
            setRecoveryRecord(reconciled.record);
            writeRecoveryToStorage(reconciled.record);
          }

          const localizedNotice = localizeReconcileNotice(langRef.current, reconciled, saved);
          if (localizedNotice) {
            setStatusMessage({
              tone:
                reconciled.outcome === "reconciled_settled"
                  ? "ok"
                  : reconciled.outcome === "session_changed" ||
                      reconciled.outcome === "ambiguous_still_unsettled"
                    ? "warn"
                    : "neutral",
              text: localizedNotice,
            });
          }
        }
      } catch (err) {
        if (connection !== connectionVersion.current) return;
        revokeArtifactUrl();
        setLedgerState(null);
        setConnStatus("offline");
        setConnError(
          err instanceof Error
            ? err.message
            : "Connection to http://127.0.0.1:4021 refused or timed out.",
        );
      }
    },
    [loadSettledArtifact, revokeArtifactUrl, contractId, assetContractId, assetSymbol, actors],
  );

  useEffect(() => {
    void checkServerAndLoad();
  }, [checkServerAndLoad]);

  const handleCopyCommand = async (cmd: string, label: string) => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    try {
      await navigator.clipboard.writeText(cmd);
      setCopyFeedback(t(`Copied ${label}: ${cmd}`, `${label} kopyalandı: ${cmd}`));
    } catch {
      setCopyFeedback(
        t(`Copy unavailable; run manually: ${cmd}`, `Kopyalama kullanılamıyor; elle çalıştırın: ${cmd}`),
      );
    }
    copyTimerRef.current = setTimeout(() => {
      setCopyFeedback(null);
      copyTimerRef.current = null;
    }, 3000);
  };

  const [quoteEdited, setQuoteEdited] = useState(false);
  const invalidateUnpaidQuote = () => {
    if (recoveryRecord?.phase !== "quoted") return;
    setQuoteEdited(true);
    writeRecoveryToStorage(null);
  };

  const handleRequestQuote = async () => {
    if (recoveryRecord?.phase === "ambiguous") return;
    if (recoveryRecord?.phase === "quoted") {
      setRecoveryRecord(null);
      writeRecoveryToStorage(null);
      setActiveQuote(null);
    }
    connectionVersion.current++;
    setBusy(true);
    try {
      const res = await fetchCheckoutJson("/api/jobs/chart", {
        method: "POST",
        body: JSON.stringify({
          datasetId: selectedDataset,
          amountStroops: amountStroopsInput.trim(),
          vendorAddress: selectedVendor,
        }),
      });
      if (Number.isSafeInteger(res.data?.jobCount)) setJobCount(res.data.jobCount);
      setRawResponsePreview(JSON.stringify(res.data, null, 2));
      if (res.status === 402 && res.data?.paymentRequired) {
        if (!res.data.sessionId) throw new Error("Missing quote session");
        setServerSessionId(res.data.sessionId);
        setLedgerState(res.data.state);
        setActiveQuote(res.data);
        setQuoteEdited(false);
        setActiveReceipt(null);
        revokeArtifactUrl();
        setArtifactDeliveryStatus("idle");
        setArtifactError(null);
        const rec: CheckoutRecoveryRecord = {
          sessionId: res.data.sessionId,
          job: res.data,
          phase: "quoted",
          receipt: null,
          updatedAtUtc: new Date().toISOString(),
        };
        setRecoveryRecord(rec);
        writeRecoveryToStorage(rec);
        setStatusMessage({
          tone: "neutral",
          text: t(
            `HTTP 402 Payment Required quoted for ${res.data.jobId} (${formatStroopsSafe(res.data.amountStroops, props.assetSymbol)}). Ready to authorize.`,
            `${res.data.jobId} için HTTP 402 Ödeme İsteği oluşturuldu (${formatStroopsSafe(res.data.amountStroops, props.assetSymbol)}). Yetkilendirmeye hazır.`,
          ),
        });
        appendLog({
          method: "POST",
          path: "/api/jobs/chart",
          status: 402,
          debited: false,
          idempotentReplay: false,
          summary: t(
            `402 Quote ${res.data.jobId} (${res.data.datasetId}, ${res.data.amountStroops} stroops)`,
            `402 Ödeme İsteği ${res.data.jobId} (${res.data.datasetId}, ${res.data.amountStroops} stroop)`,
          ),
        });
      } else {
        // A2: Invalidate stale activeQuote on 400/403/5xx while preserving any ambiguous recovery ID
        setActiveQuote(null);
        setStatusMessage({
          tone: "brake",
          text: t(
            `Quote rejected (HTTP ${res.status}): ${res.data?.message ?? "Request invalid."} Previous quote cleared so Authorize cannot spend stale terms.`,
            `Ödeme isteği reddedildi (HTTP ${res.status}): ${res.data?.message ?? "İstek geçersiz."} Yetkilendirmenin eski koşullarla harcama yapmaması için önceki teklif temizlendi.`,
          ),
        });
        appendLog({
          method: "POST",
          path: "/api/jobs/chart",
          status: res.status,
          debited: false,
          idempotentReplay: false,
          summary: t(
            `Rejected quote (${res.data?.error ?? res.status}) — stale quote cleared`,
            `Teklif reddedildi (${res.data?.error ?? res.status}) — eski teklif temizlendi`,
          ),
        });
      }
    } catch (err) {
      // A2: Also clear stale quote on timeout / network failure, preserving ambiguous recovery
      setActiveQuote(null);
      const errMsg =
        err instanceof Error
          ? err.message
          : t("Network/timeout failure", "Ağ veya zaman aşımı hatası");
      setStatusMessage({
        tone: "brake",
        text: t(
          `Quote request failed (${errMsg}). Stale quote disabled — request a fresh quote when connected.`,
          `Ödeme isteği başarısız oldu (${errMsg}). Eski teklif devre dışı bırakıldı — bağlandığınızda yeni bir teklif isteyin.`,
        ),
      });
      appendLog({
        method: "POST",
        path: "/api/jobs/chart",
        status: "ERR",
        debited: false,
        idempotentReplay: false,
        summary: t(
          `Quote request failed (${errMsg}) — stale quote disabled`,
          `Ödeme isteği başarısız (${errMsg}) — eski teklif devre dışı`,
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const authorizeExistingQuote = async (
    quote: QuotePayload,
    overrides: Record<string, unknown> = {},
    label = "Policy Authorize",
    trackAmbiguousRecovery = false,
  ) => {
    const activeSess = quote.sessionId ?? serverSessionId ?? ledgerState?.sessionId ?? "session";
    if (trackAmbiguousRecovery) {
      const pending = prepareAmbiguousAuthorizeRecord(activeSess, quote);
      setRecoveryRecord(pending);
      writeRecoveryToStorage(pending);
    }

    const body = {
      invoiceId: quote.invoiceId,
      datasetId: quote.datasetId,
      amountStroops: quote.amountStroops,
      vendorAddress: quote.vendorAddress,
      requestFingerprint: quote.requestFingerprint,
      ...overrides,
    };

    let res;
    try {
      res = await fetchCheckoutJson(`/api/jobs/${quote.jobId}/authorize`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (res.status >= 500 || (res.ok && (!res.data?.ok ||
          res.data.receipt?.jobId !== quote.jobId || res.data.receipt?.invoiceId !== quote.invoiceId))) {
        throw new Error('Settlement unconfirmed (HTTP ' + res.status + ')');
      }
    } catch (err) {
      // A1: Dropped HTTP authorize response -> preserve ambiguous quote/invoice ID! NEVER create a second job!
      const errMsg = err instanceof Error ? err.message : "Network drop/abort";
      if (trackAmbiguousRecovery) {
        const ambiguous = prepareAmbiguousAuthorizeRecord(activeSess, quote);
        setRecoveryRecord(ambiguous);
        writeRecoveryToStorage(ambiguous);
        setStatusMessage({
          tone: "brake",
          text: t(
            `AMBIGUOUS AUTHORIZE OUTCOME: Response dropped on wire for ${quote.jobId} (invoice ${quote.invoiceId.slice(0, 12)}...: ${errMsg}). Do NOT mint a new quote — click Reconcile / Retry Same Invoice.`,
            `BELİRSİZ YETKİLENDİRME SONUCU: ${quote.jobId} için yanıt bağlantıda düştü (fatura ${quote.invoiceId.slice(0, 12)}...: ${errMsg}). Yeni teklif OLUŞTURMAYIN — Aynı Faturayı Uzlaştır / Yeniden Dene düğmesine tıklayın.`,
          ),
        });
        appendLog({
          method: "POST",
          path: `/api/jobs/${quote.jobId}/authorize`,
          status: "DROPPED",
          debited: null,
          idempotentReplay: false,
          summary: t(
            `${label} dropped (${errMsg}) — same-invoice recovery active for ${quote.jobId}`,
            `${label} düştü (${errMsg}) — ${quote.jobId} için aynı fatura kurtarma etkin`,
          ),
        });
      } else {
        setStatusMessage({
          tone: "warn",
          text: t(
            `${label}: no valid response (${errMsg}).`,
            `${label}: geçerli yanıt alınamadı (${errMsg}).`,
          ),
        });
      }
      return null;
    }

    if (Number.isSafeInteger(res.data?.jobCount)) setJobCount(res.data.jobCount);
    setRawResponsePreview(JSON.stringify(res.data, null, 2));
    if (res.data?.state) {
      setLedgerState(res.data.state);
    }
    if (res.data?.sessionId) {
      setServerSessionId(String(res.data.sessionId));
    }

    if (res.status === 200 && res.data?.ok) {
      setActiveQuote(quote);
      setActiveReceipt(res.data.receipt);
      const delivered = await loadSettledArtifact(quote.jobId);
      if (delivered === undefined) return;
      const settledRec = markRecordSettled(
        String(res.data.sessionId ?? activeSess),
        quote,
        res.data.receipt,
        delivered,
      );
      setRecoveryRecord(settledRec);
      writeRecoveryToStorage(settledRec);

      const replayTag = res.data.idempotentReplay
        ? t("Idempotent Replay (0 debit)", "Mükerrer İşlem Tekrarı (0 çekim)")
        : t("Settled (-debit)", "Tamamlandı (-çekim)");
      if (!delivered) {
        setStatusMessage({
          tone: "brake",
          text: t(
            `${label} -> PAID / SETTLED (${res.data.receipt?.amountFormatted ?? ""} ${props.assetSymbol}), but SVG artifact delivery failed (paid ≠ delivered). Click Retry SVG Download (0 debit).`,
            `${label} -> ÖDENDİ / TAMAMLANDI (${res.data.receipt?.amountFormatted ?? ""} ${props.assetSymbol}), ancak SVG çıktısı teslim edilemedi (ödendi ≠ teslim edildi). SVG İndirmeyi Yeniden Dene (0 çekim) düğmesine tıklayın.`,
          ),
        });
      } else {
        setStatusMessage({
          tone: "ok",
          text: `${label} -> HTTP 200 ${replayTag}: ${res.data.receipt?.amountFormatted ?? ""} ${props.assetSymbol}.`,
        });
      }
      appendLog({
        method: "POST",
        path: `/api/jobs/${quote.jobId}/authorize`,
        status: 200,
        debited: Boolean(res.data.debited),
        idempotentReplay: Boolean(res.data.idempotentReplay),
        summary: `${label}: ${replayTag}${delivered ? "" : t(" (artifact fetch failed)", " (çıktı indirilemedi)")}`,
      });
      return res;
    }

    // Explicit HTTP rejection from server (4xx -> guaranteed 0 debit)
    if (trackAmbiguousRecovery && res.status < 500) {
      const quotedBack: CheckoutRecoveryRecord = {
        sessionId: String(res.data?.sessionId ?? activeSess),
        job: quote,
        phase: "quoted",
        receipt: null,
        updatedAtUtc: new Date().toISOString(),
      };
      setRecoveryRecord(quotedBack);
      writeRecoveryToStorage(quotedBack);
    }

    setStatusMessage({
      tone: "brake",
      text: t(
        `${label} -> HTTP ${res.status} Rejected (debited: false): ${res.data?.message ?? res.data?.error ?? "Policy error"}`,
        `${label} -> HTTP ${res.status} Reddedildi (çekim: yok): ${res.data?.message ?? res.data?.error ?? "Politika hatası"}`,
      ),
    });
    appendLog({
      method: "POST",
      path: `/api/jobs/${quote.jobId}/authorize`,
      status: res.status,
      debited: false,
      idempotentReplay: false,
      summary: t(
        `${label} rejected (${res.data?.contractError ? `#${res.data.contractError.code} ${res.data.contractError.name}` : res.data?.error ?? res.status})`,
        `${label} reddedildi (${res.data?.contractError ? `#${res.data.contractError.code} ${res.data.contractError.name}` : res.data?.error ?? res.status})`,
      ),
    });
    return res;
  };

  const handleAuthorizeCurrent = async () => {
    if (!activeQuote || !canAuthorizeCurrent) return;
    connectionVersion.current++;
    setBusy(true);
    try {
      await authorizeExistingQuote(
        activeQuote,
        {},
        t("Authorize Quoted Job", "Teklif Edilen İşi Yetkilendir"),
        true,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleReconcileAmbiguous = async () => {
    const targetQuote = recoveryRecord?.job ?? activeQuote;
    if (!targetQuote) return;
    connectionVersion.current++;
    setBusy(true);
    try {
      const jobRes = await fetchCheckoutJson(`/api/jobs/${targetQuote.jobId}`, {
        method: "GET",
      });
      if (Number.isSafeInteger(jobRes.data?.jobCount)) setJobCount(jobRes.data.jobCount);
      setRawResponsePreview(JSON.stringify(jobRes.data, null, 2));
      if (jobRes.data?.state) setLedgerState(jobRes.data.state);

      if (jobRes.status === 404 || (jobRes.data?.sessionId && jobRes.data.sessionId !== (recoveryRecord?.sessionId ?? serverSessionId))) {
        writeRecoveryToStorage(null);
        setRecoveryRecord(null);
        setActiveQuote(null);
        setActiveReceipt(null);
        revokeArtifactUrl();
        setStatusMessage({
          tone: "warn",
          text: t(
            `Saved invoice ${targetQuote.jobId} is no longer in the active ephemeral session (server restarted or reset). Request a new 402 quote cleanly.`,
            `Kayıtlı fatura ${targetQuote.jobId} artık etkin geçici oturumda değil (sunucu yeniden başlatıldı veya sıfırlandı). Temiz bir 402 ödeme isteği oluşturun.`,
          ),
        });
        return;
      }

      const job = jobRes.data?.job;
      if (!jobRes.ok || job?.jobId !== targetQuote.jobId || job.invoiceId !== targetQuote.invoiceId ||
          (job.status !== "quoted" && !(job.status === "settled" &&
            job.receipt?.jobId === job.jobId && job.receipt?.invoiceId === job.invoiceId))) {
        throw new Error("Unconfirmed job identity or status");
      }
      if (job.status === "settled") {
        const reconciledReceipt = jobRes.data.job.receipt as ReceiptPayload;
        setActiveQuote(targetQuote);
        setActiveReceipt(reconciledReceipt);
        const delivered = await loadSettledArtifact(targetQuote.jobId);
        if (delivered === undefined) return;
        const settledRec = markRecordSettled(
          String(jobRes.data.sessionId ?? serverSessionId ?? "active"),
          targetQuote,
          reconciledReceipt,
          delivered,
        );
        setRecoveryRecord(settledRec);
        writeRecoveryToStorage(settledRec);
        appendLog({
          method: "GET",
          path: `/api/jobs/${targetQuote.jobId}`,
          status: 200,
          debited: false,
          idempotentReplay: true,
          summary: t(
            `Reconciled already-settled invoice ${targetQuote.invoiceId.slice(0, 10)}... (0 extra debit)`,
            `Zaten tamamlanmış ${targetQuote.invoiceId.slice(0, 10)}... faturası uzlaştırıldı (0 ek çekim)`,
          ),
        });
        setStatusMessage({
          tone: delivered ? "ok" : "brake",
          text: delivered
            ? t(
                `Reconciled existing settlement for ${targetQuote.jobId} (invoice ${targetQuote.invoiceId.slice(0, 10)}..., 0 duplicate debit).`,
                `${targetQuote.jobId} için mevcut ödeme uzlaştırıldı (fatura ${targetQuote.invoiceId.slice(0, 10)}..., 0 mükerrer çekim).`,
              )
            : t(
                `Reconciled settlement for ${targetQuote.jobId} (0 extra debit), but SVG artifact download failed — click Retry SVG Download.`,
                `${targetQuote.jobId} ödemesi uzlaştırıldı (0 ek çekim), ancak SVG çıktısı indirilemedi — SVG İndirmeyi Yeniden Dene düğmesine tıklayın.`,
              ),
        });
        return;
      }

      // Still quoted -> retry POST /authorize on EXACT same job/invoice
      await authorizeExistingQuote(
        targetQuote,
        {},
        t("Retry Same Invoice", "Aynı Faturayı Yeniden Dene"),
        true,
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Reconcile request failed";
      setStatusMessage({
        tone: "brake",
        text: t(
          `Could not reach server to reconcile ${targetQuote.jobId} (${errMsg}). Ambiguous recovery identity preserved.`,
          `${targetQuote.jobId} uzlaştırması için sunucuya ulaşılamadı (${errMsg}). Belirsiz kurtarma kimliği korundu.`,
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRetrySvgDownload = async () => {
    if (!activeReceipt) return;
    connectionVersion.current++;
    setBusy(true);
    try {
      const delivered = await loadSettledArtifact(activeReceipt.jobId);
      if (delivered === undefined) return;
      if (delivered && serverSessionId && activeQuote) {
        const settledRec = markRecordSettled(
          serverSessionId,
          activeQuote,
          activeReceipt,
          true,
        );
        setRecoveryRecord(settledRec);
        writeRecoveryToStorage(settledRec);
        setStatusMessage({
          tone: "ok",
          text: t(
            `Artifact SVG delivered for ${activeReceipt.jobId} (0 extra debit).`,
            `${activeReceipt.jobId} için SVG çıktısı teslim edildi (0 ek çekim).`,
          ),
        });
      } else if (!delivered) {
        setStatusMessage({
          tone: "brake",
          text: t(
            `Artifact download retry failed again (0 extra debit; job ${activeReceipt.jobId} remains settled).`,
            `Çıktı indirme denemesi yeniden başarısız oldu (0 ek çekim; ${activeReceipt.jobId} işi tamamlanmış durumda kalır).`,
          ),
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleIdempotentRetry = async () => {
    const check = canRunIdempotentRetry(activeQuote, activeReceipt, recoveryRecord);
    if (!check.allowed) {
      const reason = t(
        check.reason,
        "Ön koşul sağlanmadı: önce bir grafik işi isteyip yetkilendirin (veya belirsiz bir yetkilendirmeyi uzlaştırın). Mükerrer işlem koruması asla yeni bir iş oluşturmaz veya bakiye düşmez.",
      );
      setStatusMessage({ tone: "warn", text: reason });
      appendLog({
        method: "LOCAL",
        path: "PRECONDITION_NOT_MET",
        status: "BLOCKED",
        debited: false,
        idempotentReplay: false,
        summary: reason,
      });
      return;
    }
    if (recoveryRecord?.phase === "ambiguous") {
      await handleReconcileAmbiguous();
      return;
    }
    connectionVersion.current++;
    setBusy(true);
    try {
      await authorizeExistingQuote(
        check.targetQuote as QuotePayload,
        {},
        t("Idempotent Retry", "Mükerrer İşlem Tekrarı"),
        false,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTamperedConflict = async () => {
    const check = canRunTamperedConflict(activeQuote, activeReceipt, recoveryRecord);
    if (!check.allowed) {
      const reason =
        recoveryRecord?.phase === "ambiguous"
          ? t(
              check.reason,
              "Belirsiz yetkilendirme sonucu bekliyor: Kurcalanmış İstek testi yerine önce mevcut faturayı uzlaştırın veya yeniden deneyin.",
            )
          : t(
              check.reason,
              "Ön koşul sağlanmadı: önce en az bir grafik işini tamamlayın (0.12 USDC), ardından 0 ek çekimle Kurcalanmış İstek (409 Çakışma) testini çalıştırın.",
            );
      setStatusMessage({ tone: "warn", text: reason });
      appendLog({
        method: "LOCAL",
        path: "PRECONDITION_NOT_MET",
        status: "BLOCKED",
        debited: false,
        idempotentReplay: false,
        summary: reason,
      });
      return;
    }
    const settledQuote = check.targetQuote as QuotePayload;
    connectionVersion.current++;
    setBusy(true);
    try {
      const swappedDataset =
        settledQuote.datasetId === "q4-agent-spend" ? "q4-vendor-mix" : "q4-agent-spend";
      await authorizeExistingQuote(
        settledQuote,
        { datasetId: swappedDataset },
        t("Tampered Payload (409 Probe)", "Kurcalanmış İstek (409 Yoklaması)"),
        false,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleNegativePolicyProbe = async (
    probeKind: "over_max" | "over_cap" | "bad_vendor" | "wrong_actor",
  ) => {
    if (recoveryRecord?.phase === "ambiguous") return;
    connectionVersion.current++;
    setBusy(true);
    try {
      const researchGrant = ledgerState?.grants.find((g) => g.grantId === "research");
      const remaining = researchGrant ? BigInt(researchGrant.remainingStroops) : 4_000_000n;

      const quotePayload: Record<string, unknown> = {
        datasetId: selectedDataset,
        amountStroops: "1200000",
        vendorAddress: props.actors.vendor_research.address,
      };
      let authOverrides: Record<string, unknown> = {};
      let label = "Policy Probe";

      if (probeKind === "over_max") {
        quotePayload.amountStroops = "2500000";
        label = t("Over Max/Tx 0.25 USDC (#14)", "Tek İşlem Limiti Aşımı 0.25 USDC (#14)");
      } else if (probeKind === "over_cap") {
        if (recoveryRecord?.phase === "quoted") {
          throw new Error(
            t(
              "Finish the current quote before starting setup debits.",
              "Hazırlık çekimlerine başlamadan önce mevcut ödeme isteğini tamamlayın.",
            ),
          );
        }
        if (remaining >= 1_200_000n && !researchGrant?.revoked) {
          let rem = remaining;
          while (rem >= 1_200_000n) {
            const stepAmt = rem > 2_000_000n ? "2000000" : "1200000";
            const stepQ = await fetchCheckoutJson("/api/jobs/chart", {
              method: "POST",
              body: JSON.stringify({ datasetId: selectedDataset, amountStroops: stepAmt }),
            });
            if (stepQ.status !== 402 || !stepQ.data?.jobId) throw new Error("Setup quote failed");
            const stepQuote: QuotePayload = stepQ.data;
            if (stepQuote.sessionId !== serverSessionId) {
              throw new Error(
                t(
                  "Session changed. Reconnect before running setup.",
                  "Oturum değişti. Hazırlığı çalıştırmadan önce yeniden bağlanın.",
                ),
              );
            }
            const stepA = await authorizeExistingQuote(
              stepQuote,
              {},
              t("Consume Cap Step", "Limit Tüketim Adımı"),
              true,
            );
            if (!stepA || stepA.status !== 200) return;
            rem -= BigInt(stepAmt);
          }
        }
        quotePayload.amountStroops = "1200000";
        label = t("Over Grant Remaining (#15)", "Kalan Tahsis Limiti Aşımı (#15)");
      } else if (probeKind === "bad_vendor") {
        quotePayload.vendorAddress = props.actors.vendor_vision.address;
        label = t("Unauthorized Vendor (#13)", "Yetkisiz Tedarikçi (#13)");
      } else if (probeKind === "wrong_actor") {
        authOverrides = { sourceAccount: props.actors.manager.address };
        label = t("Wrong Actor: Manager (LOCAL_WRONG_ACTOR)", "Yanlış Aktör: Yönetici (LOCAL_WRONG_ACTOR)");
      }

      const qRes = await fetchCheckoutJson("/api/jobs/chart", {
        method: "POST",
        body: JSON.stringify(quotePayload),
      });
      if (Number.isSafeInteger(qRes.data?.jobCount)) setJobCount(qRes.data.jobCount);
      if (qRes.status !== 402 || !qRes.data?.jobId) {
        setRawResponsePreview(JSON.stringify(qRes.data, null, 2));
        return;
      }
      const probeQuote: QuotePayload = qRes.data;
      if (probeQuote.sessionId !== serverSessionId) {
        throw new Error(
          t(
            "Session changed. Reconnect before running probes.",
            "Oturum değişti. Yoklamaları çalıştırmadan önce yeniden bağlanın.",
          ),
        );
      }
      await authorizeExistingQuote(probeQuote, { ...authOverrides, rejectOnly: true }, label, false);
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : t("Probe request failed", "Yoklama isteği başarısız oldu");
      setStatusMessage({
        tone: "brake",
        text: t(`${probeKind} probe failed (${errMsg}).`, `Yoklama başarısız oldu (${errMsg}).`),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleForgedPaidProbe = async () => {
    connectionVersion.current++;
    setBusy(true);
    try {
      const res = await fetchCheckoutJson("/api/jobs/chart", {
        method: "POST",
        body: JSON.stringify({
          datasetId: selectedDataset,
          paid: true,
          receipt: { forged: true },
          approvalToken: "forged-token",
          bypassPolicy: true,
        }),
      });
      if (Number.isSafeInteger(res.data?.jobCount)) setJobCount(res.data.jobCount);
      setRawResponsePreview(JSON.stringify(res.data, null, 2));
      setStatusMessage({
        tone: res.status === 403 ? "ok" : "brake",
        text: t(
          `Forged paid:true Probe -> HTTP ${res.status} (${res.data?.error ?? "Rejected"}, debited: ${String(res.data?.debited)})`,
          `Sahte paid:true Yoklaması -> HTTP ${res.status} (${res.data?.error ?? "Reddedildi"}, çekim: ${String(res.data?.debited)})`,
        ),
      });
      appendLog({
        method: "POST",
        path: "/api/jobs/chart",
        status: res.status,
        debited: false,
        idempotentReplay: false,
        summary: t(
          `Forged paid:true rejected with HTTP ${res.status}`,
          `Sahte paid:true isteği HTTP ${res.status} ile reddedildi`,
        ),
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Forged probe request failed";
      setStatusMessage({
        tone: "brake",
        text: t(`Forged probe failed (${errMsg}).`, `Sahte kanıt yoklaması başarısız (${errMsg}).`),
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePolicyControl = async (
    endpoint: "/api/policy/revoke-grant" | "/api/policy/revoke-pair" | "/api/policy/reset",
    label: string,
  ) => {
    connectionVersion.current++;
    setBusy(true);
    try {
      const res = await fetchCheckoutJson(endpoint, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (Number.isSafeInteger(res.data?.jobCount)) setJobCount(res.data.jobCount);
      setRawResponsePreview(JSON.stringify(res.data, null, 2));
      if (res.data?.state) {
        setLedgerState(res.data.state);
      }
      if (res.data?.sessionId) {
        setServerSessionId(String(res.data.sessionId));
      }
      if (endpoint === "/api/policy/reset") {
        setActiveQuote(null);
        setActiveReceipt(null);
        setRecoveryRecord(null);
        writeRecoveryToStorage(null);
        revokeArtifactUrl();
        setArtifactDeliveryStatus("idle");
        setArtifactError(null);
        setJobCount(0);
      }
      setStatusMessage({
        tone: res.ok ? "ok" : "brake",
        text: `${label} -> HTTP ${res.status}: ${res.data?.message ?? ""}`,
      });
      appendLog({
        method: "POST",
        path: endpoint,
        status: res.status,
        debited: false,
        idempotentReplay: false,
        summary: `${label} (${res.status})`,
      });
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : t("Policy control failed", "Kural kontrolü başarısız oldu");
      setStatusMessage({
        tone: "brake",
        text: t(`${label} failed (${errMsg}).`, `${label} başarısız oldu (${errMsg}).`),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadSvg = () => {
    if (!artifactBlobUrl || !activeReceipt) return;
    const link = document.createElement("a");
    link.href = artifactBlobUrl;
    link.download = `${activeReceipt.jobId}.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const researchGrant = ledgerState?.grants.find((g) => g.grantId === "research");
  const isOnline = connStatus === "online" && ledgerState !== null;
  const inBrowser = browserHostname !== "" && !isLoopbackBrowserHostname(browserHostname);
  const engineLabel = inBrowser
    ? t("in-browser simulation", "tarayıcı içi simülasyon")
    : "127.0.0.1:4021";
  const quoteMatchesForm = !quoteEdited && doesQuoteMatchForm(activeQuote, {
    datasetId: selectedDataset,
    amountStroops: amountStroopsInput,
    vendorAddress: selectedVendor,
  });
  const isCurrentQuoteAlreadySettled = Boolean(
    activeQuote && activeReceipt && activeQuote.jobId === activeReceipt.jobId,
  );
  const canAuthorizeCurrent = Boolean(
    activeQuote &&
      quoteMatchesForm &&
      !isCurrentQuoteAlreadySettled &&
      recoveryRecord?.phase !== "ambiguous",
  );
  const retryPrecheck = canRunIdempotentRetry(activeQuote, activeReceipt, recoveryRecord);
  const tamperPrecheck = canRunTamperedConflict(activeQuote, activeReceipt, recoveryRecord);

  const localRunGuide = (
            <div className={s.cliGridTwo}>
              <div className={s.cliTermBox}>
                <div>
                  <strong>
                    {t(
                      "Terminal 1 — Local Checkout Server (127.0.0.1:4021)",
                      "Terminal 1 — Yerel Ödeme Sunucusu (127.0.0.1:4021)",
                    )}
                  </strong>
                </div>
                <div className={s.mono}>npm ci</div>
                <div className={s.mono}>npm run demo:agent-checkout</div>
              </div>
              <div className={s.cliTermBox}>
                <div>
                  <strong>
                    {t(
                      `Terminal 2 — Local Web UI (${origin}/checkout)`,
                      `Terminal 2 — Yerel Web Arayüzü (${origin}/checkout)`,
                    )}
                  </strong>
                </div>
                <div className={s.mono}>cd web &amp;&amp; npm ci &amp;&amp; npm run build &amp;&amp; npm run start</div>
                <div className={s.mono}>
                  {t(`Open: ${origin}/checkout`, `Açın: ${origin}/checkout`)}
                </div>
              </div>
            </div>
  );

  return (
    <>
      <MissionShell
        active="checkout"
        rightSlot={
          <>
            <span
              className={`${s.simPill} ${
                connStatus === "online"
                  ? s.onlinePill
                  : connStatus === "offline"
                    ? s.offlinePill
                    : ""
              }`}
            >
              <span
                className={`${s.dot} ${
                  connStatus === "online"
                    ? s.dotOk
                    : connStatus === "offline"
                      ? s.dotBrake
                      : s.dotAmber
                }`}
              />
              {connStatus === "online"
                ? inBrowser
                  ? t("SIMULATION · RUNS IN THIS BROWSER", "SİMÜLASYON · BU TARAYICIDA ÇALIŞIR")
                  : t("LOOPBACK 127.0.0.1:4021 CONNECTED", "YEREL 127.0.0.1:4021 BAĞLI")
                : connStatus === "offline"
                  ? t("LOCAL SERVER OFFLINE", "YEREL SUNUCU ÇEVRİMDIŞI")
                  : t("STARTING...", "BAŞLATILIYOR...")}
            </span>
            <a
              className={`${s.contractChip} ${s.mono}`}
              href={`${props.explorerBase}/contract/${props.contractId}`}
              target="_blank"
              rel="noreferrer"
            >
              {t("Vault v2", "Kasa v2")} {shortAddress(props.contractId)} ↗
            </a>
          </>
        }
      />

      <main className={s.shell}>
        {/* Concise Simulation & Ephemeral Notice with Collapsible Technical Details */}
        <section
          className={s.simBanner}
          aria-label={t("Ephemeral simulation disclaimer", "Geçici simülasyon bildirimi")}
        >
          <div className={s.simBannerHead}>
            <h2 className={s.simBannerTitle}>
              {t(
                "LOCAL AGENT CHECKOUT SIMULATION — EPHEMERAL SESSION (NOT STANDARD x402 · 0 ON-CHAIN TXS)",
                "YEREL AJAN ÖDEME AKIŞI SİMÜLASYONU — GEÇİCİ OTURUM (STANDART x402 DEĞİL · 0 ZİNCİR İŞLEMİ)",
              )}
            </h2>
            <span className={s.simLayerPill}>
              {t("Local Simulation Only · Excluded from CFO Receipt", "Yalnızca Yerel Simülasyon · CFO Makbuzundan Hariç")}
            </span>
          </div>
          <details style={{ marginTop: "6px" }}>
            <summary style={{ cursor: "pointer", fontSize: "12px", fontWeight: 700, color: "var(--warn)" }}>
              {t("Technical Scope & Session Details", "Teknik Kapsam ve Oturum Ayrıntıları")}
            </summary>
            <p className={s.simBannerBody} style={{ marginTop: "6px" }}>
              {inBrowser ? (
                t(
                  "The checkout engine runs inside this browser tab. It answers with the same status codes as the local HTTP server (402, 200, 403, 409), but no request leaves the page. Reloading starts a new session. It moves no real USDC, is not standard x402, and is excluded from the Testnet CFO receipt.",
                  "Ödeme motoru bu tarayıcı sekmesinde çalışır. Yerel HTTP sunucusuyla aynı durum kodlarını (402, 200, 403, 409) verir ama sayfadan hiçbir istek çıkmaz. Sayfa yenilenince yeni oturum başlar. Gerçek USDC hareket etmez, standart x402 değildir ve Testnet CFO makbuzuna dahil edilmez.",
                )
              ) : lang === "tr" ? (
                <>
                  Bu etkileşimli demo yalnızca yerel geri döngüde (
                  <span className={s.mono}>{origin}/checkout</span> →{" "}
                  <span className={s.mono}>{LOOPBACK_BASE_URL}</span>, yalnızca yerel CORS ile)
                  çalışır ve harcama yetkisini{" "}
                  <span className={s.mono}>web/src/lib/sandbox/policy-engine.mjs</span> üzerinden
                  değerlendirir. Oturum bellek içidir (sunucu yeniden başlatılınca bakiyeler
                  sıfırlanır), gerçek USDC hareket ettirmez (standart x402 protokolü değildir) ve{" "}
                  <span className={s.mono}>/panel</span> Testnet CFO makbuzlarından kesinlikle
                  hariçtir.
                </>
              ) : (
                <>
                  This interactive demo runs strictly on loopback (
                  <span className={s.mono}>{origin}/checkout</span> →{" "}
                  <span className={s.mono}>{LOOPBACK_BASE_URL}</span> with loopback-only CORS) and
                  evaluates spending authority via{" "}
                  <span className={s.mono}>web/src/lib/sandbox/policy-engine.mjs</span>. State uses
                  an in-memory ephemeral session (restarting the server resets balances), moves zero
                  real USDC (not standard x402), and is strictly excluded from{" "}
                  <span className={s.mono}>/panel</span> Testnet CFO receipts.
                </>
              )}
            </p>
          </details>
        </section>

        <section className={s.hero}>
          <div className={s.heroCopy}>
            <p className={s.eyebrow}>
              {t(
                "LOCAL CHECKOUT · HTTP 402 Quote → Policy Authorize → Two-Phase Atomic SVG Delivery",
                "YEREL ÖDEME AKIŞI · HTTP 402 Ödeme İsteği → Kural Yetkilendirme → İki Aşamalı Atomik SVG Teslimatı",
              )}
            </p>
            <h1 className={s.heroH1}>
              {t("Agent Service Checkout Demo", "Ajan Ödeme Akışı Demosu")}
            </h1>
            <p className={s.heroLede}>
              {inBrowser ? (
                t(
                  "Ask for a chart, get a 402 price quote, let the policy approve the payment, and receive the SVG. Then try to cheat it. Everything is simulated in your browser; no real money moves.",
                  "Bir grafik isteyin, 402 fiyat teklifini alın, ödemeyi kural motoru onaylasın ve SVG'yi teslim alın. Sonra sistemi kandırmayı deneyin. Her şey tarayıcınızda simüle edilir; gerçek para hareket etmez.",
                )
              ) : lang === "tr" ? (
                <>
                  Yerel <span className={s.mono}>127.0.0.1:4021</span> sunucusuna karşı gerçek HTTP
                  402 ödeme isteğini, Araştırma Ajanı için Soroban kural yetkilendirmesini, iki
                  aşamalı atomik SVG üretimini, aynı fatura kurtarmayı, kurcalanmış 409 reddini ve
                  negatif güvenlik yoklamalarını test edin.
                </>
              ) : (
                <>
                  Test real HTTP 402 payment quoting, Soroban policy authorization for the Research
                  Worker, two-phase atomic SVG rendering, same-invoice recovery, tampered 409
                  rejection, and negative security probes against loopback{" "}
                  <span className={s.mono}>127.0.0.1:4021</span>.
                </>
              )}
            </p>
          </div>
          {isOnline && (
            <div className={s.heroActions}>
              <button
                type="button"
                className={s.secondaryBtn}
                disabled={busy}
                onClick={() => void checkServerAndLoad()}
              >
                {inBrowser
                  ? t("Refresh Session State", "Oturum Durumunu Yenile")
                  : t("Refresh / Reconnect 127.0.0.1:4021", "127.0.0.1:4021 Yenile / Bağlan")}
              </button>
              <button
                type="button"
                className={s.limeBtn}
                disabled={busy}
                onClick={() =>
                  void handlePolicyControl(
                    "/api/policy/reset",
                    t("Reset Session", "Oturumu Sıfırla"),
                  )
                }
              >
                {t("Reset Ephemeral Session", "Geçici Oturumu Sıfırla")}
              </button>
            </div>
          )}
        </section>

        {/* Honest Offline / Hosted Gate — ZERO Silent Mock Fallback */}
        {!isOnline && (
          <section
            className={s.offlineCard}
            aria-label={t("Local server offline instructions", "Yerel sunucu çevrimdışı talimatları")}
          >
            <div className={s.bandHeader}>
              <h2 className={s.bandTitle}>
                {connStatus === "checking"
                  ? t("Starting the checkout demo...", "Ödeme demosu başlatılıyor...")
                  : t(
                      "Local Checkout Server Unreachable (127.0.0.1:4021)",
                      "Yerel Ödeme Sunucusuna Ulaşılamıyor (127.0.0.1:4021)",
                    )}
              </h2>
              <span className={`${s.badge} ${s.badgeBrake}`}>
                {t("Zero Silent Browser Mock Fallback", "Sessiz Sahte Tarayıcı Verisi Yok")}
              </span>
            </div>
            <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--text-2)" }}>
              {t(
                "Start the loopback-only checkout server and local Next.js app using the two terminal commands below, then click Retry Connection.",
                "Aşağıdaki iki terminal komutuyla yerel ödeme sunucusunu ve Next.js uygulamasını başlatın, ardından Bağlantıyı Yeniden Dene düğmesine tıklayın.",
              )}{" "}
              {connError ? (
                <span className={s.mono}>({localizeConnError(connError, lang)})</span>
              ) : null}
            </p>

            {localRunGuide}

            <div className={s.cliRow}>
              <button
                type="button"
                className={s.primaryBtn}
                onClick={() =>
                  void handleCopyCommand(
                    "npm run demo:agent-checkout",
                    t("Terminal 1 command", "Terminal 1 komutu"),
                  )
                }
              >
                {t("Copy Start Command", "Başlatma Komutunu Kopyala")}
              </button>
              <button
                type="button"
                className={s.secondaryBtn}
                onClick={() =>
                  void handleCopyCommand(
                    `${origin}/checkout`,
                    t("Local URL", "Yerel adres"),
                  )
                }
              >
                {t("Copy Local URL", "Yerel Adresi Kopyala")}
              </button>
              <button
                type="button"
                className={s.limeBtn}
                disabled={busy}
                onClick={() => void checkServerAndLoad()}
              >
                {connStatus === "checking"
                  ? t("Checking...", "Kontrol ediliyor...")
                  : t("Retry Connection (127.0.0.1:4021)", "Bağlantıyı Yeniden Dene (127.0.0.1:4021)")}
              </button>
            </div>
            {copyFeedback && (
              <div style={{ marginTop: "0.55rem", fontSize: "0.8rem", color: "var(--ok)" }} role="status">
                {copyFeedback}
              </div>
            )}

            <div style={{ marginTop: "1.35rem" }}>
              <div className={s.bandHeader}>
                <h3 className={s.bandTitle}>
                  {t(
                    "Static Flow Preview (Local Server Offline — Non-Interactive)",
                    "Statik Akış Önizlemesi (Yerel Sunucu Çevrimdışı — Etkileşimsiz)",
                  )}
                </h3>
                <span className={`${s.badge} ${s.badgeWarn}`}>
                  {t("Preview Only · Not Executed", "Yalnızca Önizleme · Çalıştırılmadı")}
                </span>
              </div>
              <div className={s.previewGrid}>
                <article className={s.previewStep}>
                  <div className={s.previewStepNum}>{t("Step 1 · Quote", "Adım 1 · Ödeme İsteği (402)")}</div>
                  <h4 className={s.previewStepTitle}>POST /api/jobs/chart → HTTP 402</h4>
                  <p className={s.previewStepText}>
                    {lang === "tr" ? (
                      <>
                        <span className={s.mono}>jobId</span>, 64 karakterlik hex{" "}
                        <span className={s.mono}>invoiceId</span>,{" "}
                        <span className={s.mono}>amountStroops</span> (varsayılan 1.200.000 = 0.12
                        USDC) ve SHA-256 <span className={s.mono}>requestFingerprint</span> ile
                        gerçek HTTP 402 döndürür.
                      </>
                    ) : (
                      <>
                        Returns real HTTP 402 with <span className={s.mono}>jobId</span>, 64-hex{" "}
                        <span className={s.mono}>invoiceId</span>,{" "}
                        <span className={s.mono}>amountStroops</span> (default 1,200,000 = 0.12
                        USDC), and SHA-256 <span className={s.mono}>requestFingerprint</span>.
                      </>
                    )}
                  </p>
                </article>
                <article className={s.previewStep}>
                  <div className={s.previewStepNum}>{t("Step 2 · Policy Gate", "Adım 2 · Kural Kapısı")}</div>
                  <h4 className={s.previewStepTitle}>POST /api/jobs/:id/authorize → 200</h4>
                  <p className={s.previewStepText}>
                    {t(
                      "Enforces immutable 402 quote binding, global policy lock, monotonic expiry clock, and two-phase SVG rendering before committing any debit.",
                      "Herhangi bir çekim yapmadan önce değişmez 402 teklif bağını, genel politika kilidini, monotonik süre saatini ve iki aşamalı SVG üretimini uygular.",
                    )}
                  </p>
                </article>
                <article className={s.previewStep}>
                  <div className={s.previewStepNum}>{t("Step 3 · Artifact", "Adım 3 · Çıktı")}</div>
                  <h4 className={s.previewStepTitle}>GET /api/jobs/:id/artifact.svg</h4>
                  <p className={s.previewStepText}>
                    {lang === "tr" ? (
                      <>
                        Yalnızca ödeme tamamlandığında{" "}
                        <span className={s.mono}>Content-Security-Policy</span> korumalı{" "}
                        <span className={s.mono}>image/svg+xml; charset=utf-8</span> çıktısını
                        sunar.
                      </>
                    ) : (
                      <>
                        Serves <span className={s.mono}>image/svg+xml; charset=utf-8</span> only
                        when settled, protected by{" "}
                        <span className={s.mono}>Content-Security-Policy</span>.
                      </>
                    )}
                  </p>
                </article>
                <article className={s.previewStep}>
                  <div className={s.previewStepNum}>{t("Step 4 · Guardrails", "Adım 4 · Koruma Bariyerleri")}</div>
                  <h4 className={s.previewStepTitle}>
                    {t("Recovery, 409 & 403 Probes", "Kurtarma, 409 ve 403 Yoklamaları")}
                  </h4>
                  <p className={s.previewStepText}>
                    {lang === "tr" ? (
                      <>
                        Düşen yetkilendirme çağrılarını çift çekim yapmadan aynı fatura üzerinde
                        uzlaştırır; kurcalamayı (409), sahte{" "}
                        <span className={s.mono}>paid:true</span> kanıtını (403) ve sözleşme
                        sınırlarını reddeder.
                      </>
                    ) : (
                      <>
                        Reconciles dropped authorize calls on the exact same invoice without double
                        charging, rejects tampering (409), forged{" "}
                        <span className={s.mono}>paid:true</span> (403), and contract bounds.
                      </>
                    )}
                  </p>
                </article>
              </div>
            </div>
          </section>
        )}

        {/* Live Connected Workspace */}
        {isOnline && ledgerState && (
          <>
            {/* Live Ledger & Invariant Strip */}
            <section
              className={s.sectionCard}
              aria-label={t("Live simulated mission accounting", "Canlı simüle görev muhasebesi")}
            >
              <div className={s.bandHeader}>
                <h2 className={s.bandTitle}>
                  {t("1. Live Policy Ledger & Invariant Check", "1. Canlı Kural Defteri ve Muhasebe Dengesi")}
                </h2>
                <span className={`${s.badge} ${s.badgeInk} ${s.mono}`}>
                  {t("status:", "durum:")} {ledgerState.status === 1 ? t("ACTIVE", "ETKİN") : t("CLOSED", "KAPALI")} ·{" "}
                  {ledgerState.sessionPersistence}
                  {serverSessionId ? ` · sess:${serverSessionId.slice(0, 8)}` : ""}
                  {` · ${jobCount} ${t(jobCount === 1 ? "job" : "jobs", "iş")}`}
                </span>
              </div>

              <div className={s.kpiGrid}>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>{t("Funded", "Fonlanan")}</div>
                  <div className={`${s.kpiValue} ${s.mono}`}>
                    {formatStroopsSafe(ledgerState.fundedStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>{t("Active Mission ceiling", "Etkin görev tavanı")}</div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>{t("Spent (Simulated)", "Harcanan (Simüle)")}</div>
                  <div className={`${s.kpiValue} ${s.mono} ${s.valOk}`}>
                    {formatStroopsSafe(ledgerState.spentStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>{t("Settled checkout debits", "Tamamlanan ödeme çekimleri")}</div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>{t("Research Remaining", "Araştırma Kalan")}</div>
                  <div
                    className={`${s.kpiValue} ${s.mono} ${
                      researchGrant?.revoked || !researchGrant?.pairApproved ? s.valBrake : ""
                    }`}
                  >
                    {formatStroopsSafe(researchGrant?.remainingStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>
                    {researchGrant?.revoked
                      ? t("REVOKED (#10)", "İPTAL EDİLDİ (#10)")
                      : !researchGrant?.pairApproved
                        ? t("PAIR PAUSED (#21)", "ÇİFT DURAKLATILDI (#21)")
                        : `${t("max/tx", "maks./işlem")} ${formatStroopsSafe(researchGrant?.maxPerPaymentStroops, props.assetSymbol)}`}
                  </div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>{t("Active Allocated", "Etkin Ayrılan")}</div>
                  <div className={`${s.kpiValue} ${s.mono}`}>
                    {formatStroopsSafe(ledgerState.activeAllocatedStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>{t("Research + Vision grants", "Araştırma + Görsel tahsisleri")}</div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>{t("Unlocked Reserve", "Kilidi Açılmış Rezerv")}</div>
                  <div className={`${s.kpiValue} ${s.mono}`}>
                    {formatStroopsSafe(ledgerState.unlockedStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>{t("Unallocated vault pool", "Ayrılmamış kasa havuzu")}</div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>{t("Paid Invoices", "Ödenen Faturalar")}</div>
                  <div className={`${s.kpiValue} ${s.mono}`}>
                    {ledgerState.paidInvoices.length}
                  </div>
                  <div className={s.kpiSub}>{t("Replay-protected IDs", "Tekrar korumalı kimlikler")}</div>
                </div>
              </div>

              <div className={s.invariantBar}>
                <span
                  className={`${s.badge} ${ledgerState.invariantOk ? s.badgeOk : s.badgeBrake}`}
                >
                  {ledgerState.invariantOk
                    ? t(
                        "PASS · INTEGER STROOP INVARIANT HOLDS",
                        "GEÇTİ · TAM SAYI STROOP MUHASEBE DENGESİ SAĞLANDI",
                      )
                    : t("FAIL · ACCOUNTING MISMATCH", "HATA · MUHASEBE UYUŞMAZLIĞI")}
                </span>
                <span className={s.mono}>
                  funded ({ledgerState.invariant.fundedStroops}) == spent + unlocked + activeAllocated + refunded (
                  {ledgerState.invariant.accountSumStroops})
                </span>
              </div>
            </section>

            {/* A1 Ambiguous Authorize Recovery Panel */}
            {recoveryRecord?.phase === "ambiguous" && (
              <section
                className={s.recoveryCard}
                role="alert"
                aria-label={t("Ambiguous payment recovery", "Belirsiz ödeme kurtarma")}
              >
                <div className={s.bandHeader}>
                  <h2 className={s.recoveryTitle}>
                    {t(
                      "Ambiguous Authorize Outcome — Same-Invoice Recovery Active",
                      "Belirsiz Yetkilendirme Sonucu — Aynı Fatura Kurtarma Etkin",
                    )}
                  </h2>
                  <span className={`${s.badge} ${s.badgeBrake}`}>
                    {t("Never Mints New Invoice", "Asla Yeni Fatura Kesmez")}
                  </span>
                </div>
                <p className={s.recoveryMeta}>
                  {lang === "tr" ? (
                    <>
                      HTTP kesintisi veya bağlantı kopması sonrası{" "}
                      <span className={s.mono}>{recoveryRecord.job.jobId}</span> (fatura{" "}
                      <span className={s.mono}>{recoveryRecord.job.invoiceId}</span> ·{" "}
                      {formatStroopsSafe(recoveryRecord.job.amountStroops, props.assetSymbol)}) için
                      yetkilendirme sonucu belirsiz. Doğrudan sunucuyla uzlaştırın veya tam olarak
                      aynı faturayı yeniden deneyin:
                    </>
                  ) : (
                    <>
                      Authorize outcome for{" "}
                      <span className={s.mono}>{recoveryRecord.job.jobId}</span> (invoice{" "}
                      <span className={s.mono}>{recoveryRecord.job.invoiceId}</span> ·{" "}
                      {formatStroopsSafe(recoveryRecord.job.amountStroops, props.assetSymbol)}) is
                      uncertain after HTTP drop or interruption. Reconcile directly against the
                      server or retry the exact same invoice:
                    </>
                  )}
                </p>
                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.primaryBtn}
                    disabled={busy}
                    onClick={() => void handleReconcileAmbiguous()}
                  >
                    {t(
                      `Reconcile / Retry Same Invoice (${recoveryRecord.job.jobId})`,
                      `Aynı Faturayı Uzlaştır / Yeniden Dene (${recoveryRecord.job.jobId})`,
                    )}
                  </button>
                </div>
              </section>
            )}

            {/* Status announcement region */}
            {statusMessage && (
              <div
                role="status"
                aria-live="polite"
                style={{ marginTop: "1rem" }}
                className={`${s.statusNotice} ${
                  statusMessage.tone === "ok"
                    ? s.statusNoticeOk
                    : statusMessage.tone === "warn"
                      ? s.statusNoticeWarn
                      : statusMessage.tone === "brake"
                        ? s.statusNoticeBrake
                        : ""
                }`}
              >
                {statusMessage.text}
              </div>
            )}

            {/* Main 2-column Interactive Flow */}
            <section
              className={s.mainGrid}
              aria-label={t(
                "Checkout quote, authorize, and SVG artifact",
                "Ödeme isteği, yetkilendirme ve SVG çıktısı",
              )}
            >
              {/* Left: Quote + Authorize */}
              <div className={s.panelCard}>
                <div className={s.bandHeader}>
                  <h2 className={s.bandTitle}>
                    {t("2. Quote (402) & Policy Authorize", "2. Ödeme İsteği (402) ve Kural Yetkilendirme")}
                  </h2>
                  <span className={`${s.badge} ${s.badgeWarn}`}>
                    {t("Simulated HTTP 402 · Not x402", "Simüle HTTP 402 · x402 Değil")}
                  </span>
                </div>

                <div className={s.formGrid}>
                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="checkout-dataset">
                      {t("Chart Dataset ID", "Grafik Veri Seti Kimliği")}
                    </label>
                    <select
                      id="checkout-dataset"
                      className={s.select}
                      value={selectedDataset}
                      disabled={busy}
                      onChange={(e) => { invalidateUnpaidQuote(); setSelectedDataset(e.target.value); }}
                    >
                      {datasets.map((ds) => (
                        <option key={ds.id} value={ds.id}>
                          {ds.id} — {localizeDatasetTitle(ds, lang)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="checkout-amount">
                      {t("Amount (Integer Stroops, 7 decimals)", "Tutar (Tam Sayı Stroop, 7 ondalık)")}
                    </label>
                    <input
                      id="checkout-amount"
                      className={`${s.input} ${s.mono}`}
                      type="text"
                      inputMode="numeric"
                      value={amountStroopsInput}
                      disabled={busy}
                      onChange={(e) => { invalidateUnpaidQuote(); setAmountStroopsInput(e.target.value); }}
                      aria-describedby="checkout-amount-hint"
                    />
                    <span id="checkout-amount-hint" className={s.fieldHint}>
                      {previewAmountLabel(amountStroopsInput, props.assetSymbol, lang)}
                    </span>
                  </div>

                  <div className={`${s.field} ${s.fieldFull}`}>
                    <label className={s.fieldLabel} htmlFor="checkout-vendor">
                      {t("Target Vendor Address", "Hedef Tedarikçi Adresi")}
                    </label>
                    <select
                      id="checkout-vendor"
                      className={s.select}
                      value={selectedVendor}
                      disabled={busy}
                      onChange={(e) => { invalidateUnpaidQuote(); setSelectedVendor(e.target.value); }}
                    >
                      <option value={props.actors.vendor_research.address}>
                        {props.actors.vendor_research.alias} (
                        {t("Authorized for Research", "Araştırma için Onaylı")} ·{" "}
                        {shortAddress(props.actors.vendor_research.address)})
                      </option>
                      <option value={props.actors.vendor_vision.address}>
                        {props.actors.vendor_vision.alias} (
                        {t("Unauthorized for Research → #13", "Araştırma için Onaysız → #13")} ·{" "}
                        {shortAddress(props.actors.vendor_vision.address)})
                      </option>
                    </select>
                  </div>
                </div>

                {activeQuote && !quoteMatchesForm && !isCurrentQuoteAlreadySettled && (
                  <div className={s.staleNote} role="status">
                    {lang === "tr" ? (
                      <>
                        <span className={s.mono}>{activeQuote.jobId}</span> teklifinden (
                        {formatStroopsSafe(activeQuote.amountStroops, props.assetSymbol)}) sonra
                        form değerleri değişti. Yetkilendirmeden önce yeni bir 402 ödeme isteği
                        alın.
                      </>
                    ) : (
                      <>
                        Form inputs changed since quote{" "}
                        <span className={s.mono}>{activeQuote.jobId}</span> (
                        {formatStroopsSafe(activeQuote.amountStroops, props.assetSymbol)}). Request
                        a fresh 402 quote before authorizing.
                      </>
                    )}
                  </div>
                )}

                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.primaryBtn}
                    disabled={busy || recoveryRecord?.phase === "ambiguous"}
                    onClick={() => void handleRequestQuote()}
                  >
                    {t(
                      "Request Chart Job (POST /api/jobs/chart)",
                      "Grafik İşi İste (POST /api/jobs/chart)",
                    )}
                  </button>
                  <button
                    type="button"
                    className={s.limeBtn}
                    disabled={busy || !canAuthorizeCurrent}
                    onClick={() => void handleAuthorizeCurrent()}
                  >
                    {t("Authorize & Settle (POST /authorize)", "Yetkilendir ve Öde (POST /authorize)")}
                  </button>
                </div>

                {activeQuote && (
                  <div className={s.detailBox}>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>{t("Current Quote", "Mevcut Ödeme İsteği")}</span>
                      <span
                        className={`${s.badge} ${
                          isCurrentQuoteAlreadySettled
                            ? s.badgeOk
                            : !quoteMatchesForm
                              ? s.badgeBrake
                              : s.badgeWarn
                        }`}
                      >
                        {isCurrentQuoteAlreadySettled
                          ? t("HTTP 200 SETTLED", "HTTP 200 TAMAMLANDI")
                          : !quoteMatchesForm
                            ? t("STALE QUOTE (FORM CHANGED)", "ESKİ TEKLİF (FORM DEĞİŞTİ)")
                            : t("HTTP 402 PAYMENT REQUIRED", "HTTP 402 ÖDEME GEREKLİ")}
                      </span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>jobId</span>
                      <span className={`${s.kvVal} ${s.mono}`}>{activeQuote.jobId}</span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>invoiceId (32B hex)</span>
                      <span className={`${s.kvVal} ${s.mono}`}>{activeQuote.invoiceId}</span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>amountStroops</span>
                      <span className={`${s.kvVal} ${s.mono}`}>
                        {activeQuote.amountStroops} ({formatStroopsSafe(activeQuote.amountStroops, props.assetSymbol)})
                      </span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>{t("vendor", "tedarikçi")}</span>
                      <span className={`${s.kvVal} ${s.mono}`}>
                        {activeQuote.vendorAlias} ({shortAddress(activeQuote.vendorAddress)})
                      </span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>requestFingerprint</span>
                      <span className={`${s.kvVal} ${s.mono}`}>{activeQuote.requestFingerprint}</span>
                    </div>
                  </div>
                )}

                {activeReceipt && (
                  <div className={s.detailBox}>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>{t("Settlement Receipt", "Ödeme Makbuzu")}</span>
                      <span className={`${s.badge} ${s.badgeOk}`}>
                        {activeReceipt.receiptId}
                      </span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>{t("Delivery Status", "Teslimat Durumu")}</span>
                      <span
                        className={`${s.badge} ${
                          artifactDeliveryStatus === "delivered"
                            ? s.badgeOk
                            : artifactDeliveryStatus === "failed"
                              ? s.badgeBrake
                              : s.badgeWarn
                        }`}
                      >
                        {artifactDeliveryStatus === "delivered"
                          ? t("PAID & ARTIFACT DELIVERED", "ÖDENDİ VE ÇIKTI TESLİM EDİLDİ")
                          : artifactDeliveryStatus === "failed"
                            ? t("PAID — ARTIFACT DELIVERY FAILED", "ÖDENDİ — ÇIKTI TESLİMATI BAŞARISIZ")
                            : t("PAID — FETCHING ARTIFACT", "ÖDENDİ — ÇIKTI ALINIYOR")}
                      </span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>{t("Policy Layer", "Politika Katmanı")}</span>
                      <span className={`${s.kvVal} ${s.mono}`}>
                        {activeReceipt.verificationLayer} · {activeReceipt.settlementMode}
                      </span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>{t("Settled UTC", "Tamamlanma (UTC)")}</span>
                      <span className={`${s.kvVal} ${s.mono}`}>{activeReceipt.settledAtUtc}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Live SVG Preview + Download */}
              <div className={s.panelCard}>
                <div className={s.bandHeader}>
                  <h2 className={s.bandTitle}>
                    {t("3. Live SVG Artifact Preview", "3. Canlı SVG Çıktı Önizlemesi")}
                  </h2>
                  <div className={s.btnRow}>
                    <button
                      type="button"
                      className={s.secondaryBtn}
                      disabled={!artifactBlobUrl || !activeReceipt}
                      onClick={handleDownloadSvg}
                    >
                      {t("Download SVG", "SVG İndir")}
                    </button>
                    {activeReceipt && artifactDeliveryStatus === "delivered" && (
                      <a
                        className={s.secondaryBtn}
                        style={{ display: "inline-flex", alignItems: "center" }}
                        href={
                          inBrowser
                            ? (artifactBlobUrl ?? undefined)
                            : `${LOOPBACK_BASE_URL}/api/jobs/${activeReceipt.jobId}/artifact.svg`
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t("Open Raw SVG ↗", "Ham SVG Aç ↗")}
                      </a>
                    )}
                  </div>
                </div>

                {activeReceipt && artifactDeliveryStatus === "failed" ? (
                  <div className={s.artifactFailBox} role="alert">
                    <div>
                      <strong>
                        {t(
                          "Payment Settled (paid ≠ delivered) — SVG Fetch Failed",
                          "Ödeme Tamamlandı (ödendi ≠ teslim edildi) — SVG İndirilemedi",
                        )}
                      </strong>
                    </div>
                    <div>
                      {lang === "tr" ? (
                        <>
                          <span className={s.mono}>{activeReceipt.jobId}</span> işi defterde
                          tamamlandı ({activeReceipt.amountFormatted} {props.assetSymbol}), ancak{" "}
                          <span className={s.mono}>/artifact.svg</span> başarısız oldu (
                          {artifactError ?? "ağ hatası"}). Yeniden yetkilendirme yapmadan çıktıyı
                          doğrudan tekrar indirin:
                        </>
                      ) : (
                        <>
                          Job <span className={s.mono}>{activeReceipt.jobId}</span> settled on
                          ledger ({activeReceipt.amountFormatted} {props.assetSymbol}), but{" "}
                          <span className={s.mono}>/artifact.svg</span> failed (
                          {artifactError ?? "network error"}). Retry artifact download directly
                          without re-authorizing:
                        </>
                      )}
                    </div>
                    <div className={s.btnRow}>
                      <button
                        type="button"
                        className={s.primaryBtn}
                        disabled={busy}
                        onClick={() => void handleRetrySvgDownload()}
                      >
                        {t("Retry SVG Download (0 Debit)", "SVG İndirmeyi Yeniden Dene (0 Çekim)")}
                      </button>
                    </div>
                  </div>
                ) : artifactBlobUrl && activeReceipt ? (
                  <figure className={s.svgFigure}>
                    <img
                      className={s.svgPreviewImg}
                      src={artifactBlobUrl}
                      onError={() => {
                        if (activeBlobUrlRef.current !== artifactBlobUrl) return;
                        revokeArtifactUrl();
                        setArtifactDeliveryStatus("failed");
                        setArtifactError(
                          t(
                            "The browser could not display this SVG.",
                            "Tarayıcı bu SVG çıktısını görüntüleyemedi.",
                          ),
                        );
                        setStatusMessage({
                          tone: "brake",
                          text: t(
                            "Paid. Retry SVG Download (0 debit).",
                            "Ödendi. SVG İndirmeyi Yeniden Dene (0 çekim).",
                          ),
                        });
                        if (activeQuote && serverSessionId) {
                          const failed = markRecordSettled(serverSessionId, activeQuote, activeReceipt, false);
                          setRecoveryRecord(failed);
                          writeRecoveryToStorage(failed);
                        }
                      }}
                      alt={t(
                        `Rendered ${activeReceipt.datasetId} chart artifact for job ${activeReceipt.jobId}`,
                        `${activeReceipt.jobId} işi için üretilen ${activeReceipt.datasetId} grafik çıktısı`,
                      )}
                    />
                    <figcaption className={s.svgCaption}>
                      {lang === "tr" ? (
                        <>
                          İki aşamalı politika yetkilendirmesi sonrası{" "}
                          <span className={s.mono}>
                            /api/jobs/{activeReceipt.jobId}/artifact.svg
                          </span>{" "}
                          adresinden sunuldu.{" "}
                        </>
                      ) : (
                        <>
                          Served from{" "}
                          <span className={s.mono}>
                            /api/jobs/{activeReceipt.jobId}/artifact.svg
                          </span>{" "}
                          after two-phase policy authorization.{" "}
                        </>
                      )}
                      {artifactHeadersInfo ? (
                        <span className={s.mono}>{artifactHeadersInfo}</span>
                      ) : null}
                    </figcaption>
                  </figure>
                ) : (
                  <div className={s.emptyBox}>
                    {lang === "tr" ? (
                      <>
                        Canlı <span className={s.mono}>image/svg+xml</span> çıktısını üretip almak
                        için bir 402 grafik ödeme isteği oluşturun ve politika motoruyla
                        yetkilendirin. Yetkisiz işler <span className={s.mono}>artifact.svg</span>{" "}
                        için HTTP 402 döndürür.
                      </>
                    ) : (
                      <>
                        Request a 402 chart quote and authorize it via the policy engine to render
                        and fetch the live <span className={s.mono}>image/svg+xml</span> artifact.
                        Unauthorized jobs return HTTP 402 on{" "}
                        <span className={s.mono}>artifact.svg</span>.
                      </>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* Probe Deck */}
            <section
              className={s.sectionCard}
              aria-label={t("Idempotency and security probes", "Mükerrer işlem koruması ve güvenlik yoklamaları")}
            >
              <div className={s.bandHeader}>
                <h2 className={s.bandTitle}>
                  {t(
                    "4. Idempotency, Tamper & Policy Rejection Probes",
                    "4. Mükerrer İşlem Koruması, Kurcalama ve Kural Reddi Yoklamaları",
                  )}
                </h2>
                <span className={s.bandMeta}>
                  {t(
                    "Replay & 409 probes require an existing job (0 silent setup debits)",
                    "Tekrar ve 409 yoklamaları mevcut bir iş gerektirir (0 sessiz hazırlık çekimi)",
                  )}
                </span>
              </div>

              <div className={s.probeGrid}>
                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeOk}`}
                  disabled={busy}
                  onClick={() => void handleIdempotentRetry()}
                >
                  <span className={s.probeTitle}>
                    {t("Idempotent Retry (200 Replay)", "Mükerrer İşlem Tekrarı (200 Yanıtı)")}
                  </span>
                  <span className={s.probeSub}>
                    {retryPrecheck.allowed
                      ? t(
                          `Re-submits existing job ${retryPrecheck.targetQuote.jobId} (invoice ${retryPrecheck.targetQuote.invoiceId.slice(0, 8)}...); 0 extra debit.`,
                          `Mevcut ${retryPrecheck.targetQuote.jobId} işini (fatura ${retryPrecheck.targetQuote.invoiceId.slice(0, 8)}...) yeniden gönderir; 0 ek çekim.`,
                        )
                      : t(
                          "Precondition: authorize a job first (or reconcile an ambiguous drop). Never mints a new invoice.",
                          "Ön koşul: önce bir işi yetkilendirin (veya belirsiz bir kesintiyi uzlaştırın). Asla yeni fatura kesmez.",
                        )}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeWarn}`}
                  disabled={busy}
                  onClick={() => void handleTamperedConflict()}
                >
                  <span className={s.probeTitle}>
                    {t("Tampered Payload (409 Conflict)", "Kurcalanmış İstek (409 Çakışma)")}
                  </span>
                  <span className={s.probeSub}>
                    {tamperPrecheck.allowed
                      ? t(
                          `Alters datasetId on settled job ${tamperPrecheck.targetQuote.jobId}; rejected HTTP 409 with 0 extra debit.`,
                          `Tamamlanmış ${tamperPrecheck.targetQuote.jobId} işinde datasetId değiştirir; 0 ek çekimle HTTP 409 reddi alır.`,
                        )
                      : t(
                          "Precondition: settle a job first. Never auto-spends 0.12 USDC on a clean session.",
                          "Ön koşul: önce bir işi tamamlayın. Temiz oturumda asla otomatik 0.12 USDC harcamaz.",
                        )}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy}
                  onClick={() => void handleForgedPaidProbe()}
                >
                  <span className={s.probeTitle}>
                    {t("Forged paid:true Proof (403)", "Sahte paid:true Kanıtı (403)")}
                  </span>
                  <span className={s.probeSub}>
                    {t(
                      "Sends paid:true, receipt, approvalToken & bypassPolicy:true; rejected HTTP 403.",
                      "paid:true, makbuz, approvalToken ve bypassPolicy:true gönderir; HTTP 403 ile reddedilir.",
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy || recoveryRecord?.phase === "ambiguous"}
                  onClick={() => void handleNegativePolicyProbe("over_max")}
                >
                  <span className={s.probeTitle}>
                    {t("Over Max/Tx 0.25 USDC (#14)", "Tek İşlem Limiti Aşımı 0.25 USDC (#14)")}
                  </span>
                  <span className={s.probeSub}>
                    {t(
                      "Attempts 2,500,000 stroops against 2,000,000 max/tx ceiling; zero debit.",
                      "2.000.000 maks./işlem tavanına karşı 2.500.000 stroop dener; sıfır çekim.",
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy || recoveryRecord?.phase === "ambiguous"}
                  onClick={() => void handleNegativePolicyProbe("over_cap")}
                >
                  <span className={s.probeTitle}>
                    {t(
                      "Over Grant Remaining (#15 · Setup Debits)",
                      "Kalan Tahsis Aşımı (#15 · Hazırlık Çekimleri)",
                    )}
                  </span>
                  <span className={s.probeSub}>
                    {t(
                      "Prep spends part of the Research cap (up to 0.32 USDC) via real setup steps, then attempts 0.12 USDC -> #15.",
                      "Hazırlık adımlarıyla Araştırma limitinin bir kısmını (en çok 0.32 USDC) harcar, sonra 0.12 USDC dener -> #15.",
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy || recoveryRecord?.phase === "ambiguous"}
                  onClick={() => void handleNegativePolicyProbe("bad_vendor")}
                >
                  <span className={s.probeTitle}>
                    {t("Unauthorized Vendor (#13)", "Yetkisiz Tedarikçi (#13)")}
                  </span>
                  <span className={s.probeSub}>
                    {t(
                      "Attempts Research payment to Vision Vendor; rejected with #13 InvalidVendor.",
                      "Görsel Tedarikçisine Araştırma ödemesi dener; #13 InvalidVendor ile reddedilir.",
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy || recoveryRecord?.phase === "ambiguous"}
                  onClick={() => void handleNegativePolicyProbe("wrong_actor")}
                >
                  <span className={s.probeTitle}>
                    {t("Wrong Signer (LOCAL_WRONG_ACTOR)", "Yanlış İmzalayan (LOCAL_WRONG_ACTOR)")}
                  </span>
                  <span className={s.probeSub}>
                    {t(
                      "Manager attempts Research Worker pay; blocked before debit.",
                      "Yönetici, Araştırma Ajanı adına ödeme dener; çekimden önce engellenir.",
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeWarn}`}
                  disabled={busy}
                  onClick={() =>
                    void handlePolicyControl(
                      "/api/policy/revoke-pair",
                      t("Owner Revoke Pair (#21)", "Şirket Sahibi Çifti Duraklat (#21)"),
                    )
                  }
                >
                  <span className={s.probeTitle}>
                    {t("Owner Revoke Pair (#21)", "Şirket Sahibi Çifti Duraklat (#21)")}
                  </span>
                  <span className={s.probeSub}>
                    {t(
                      "Reversibly pauses (research, vendor_research); subsequent payments fail #21.",
                      "(research, vendor_research) çiftini geri alınabilir şekilde duraklatır; sonraki ödemeler #21 ile reddedilir.",
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy}
                  onClick={() =>
                    void handlePolicyControl(
                      "/api/policy/revoke-grant",
                      t("Owner Revoke Grant (#10)", "Şirket Sahibi Tahsisi İptal Et (#10)"),
                    )
                  }
                >
                  <span className={s.probeTitle}>
                    {t("Owner Revoke Grant (#10)", "Şirket Sahibi Tahsisi İptal Et (#10)")}
                  </span>
                  <span className={s.probeSub}>
                    {t(
                      "Permanently cancels Research grant and returns unspent cap to unlocked reserve.",
                      "Araştırma tahsisini kalıcı olarak iptal eder ve harcanmamış limiti kilidi açılmış rezerve döndürür.",
                    )}
                  </span>
                </button>
              </div>
            </section>

            {/* Bottom Split: HTTP Event Log + Latest JSON Inspector */}
            <section
              className={s.mainGrid}
              aria-label={t("HTTP request log and JSON response", "HTTP istek günlüğü ve JSON yanıtı")}
            >
              <div className={s.panelCard}>
                <div className={s.bandHeader}>
                  <h2 className={s.bandTitle}>
                    {t(
                      `5. ${inBrowser ? "Simulated HTTP Log" : "Loopback HTTP Audit Log"} (${httpLogs.length})`,
                      `5. ${inBrowser ? "Simüle HTTP Günlüğü" : "Yerel HTTP Denetim Günlüğü"} (${httpLogs.length})`,
                    )}
                  </h2>
                  <span className={s.bandMeta}>{t("Newest first", "En yeni üstte")}</span>
                </div>
                {httpLogs.length === 0 ? (
                  <div className={s.emptyBox}>
                    {t(
                      "Trigger a quote, authorize, or negative probe to inspect live HTTP status codes and debit outcomes.",
                      "Canlı HTTP durum kodlarını ve çekim sonuçlarını incelemek için bir ödeme isteği, yetkilendirme veya negatif yoklama tetikleyin.",
                    )}
                  </div>
                ) : (
                  <div className={s.logList}>
                    {httpLogs.map((item) => (
                      <div key={item.id} className={s.logEntry}>
                        <div className={s.kvRow}>
                          <span
                            className={`${s.badge} ${
                              item.status === 200
                                ? s.badgeOk
                                : item.status === 402
                                  ? s.badgeWarn
                                  : s.badgeBrake
                            }`}
                          >
                            {item.method} {item.status}
                          </span>
                          <span className={s.mono}>
                            {item.debited === null
                              ? t("DEBIT UNKNOWN", "ÇEKİM BELİRSİZ")
                              : item.debited
                                ? t("DEBITED", "ÇEKİLDİ")
                                : item.idempotentReplay
                                  ? t("REPLAY (0 DEBIT)", "TEKRAR (0 ÇEKİM)")
                                  : t("0 DEBIT", "0 ÇEKİM")}
                            {" · "}
                            {item.atUtc}
                          </span>
                        </div>
                        <div className={s.mono}>{item.path}</div>
                        <div>{item.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className={s.panelCard}>
                <div className={s.bandHeader}>
                  <h2 className={s.bandTitle}>
                    {t("6. Latest JSON Response", "6. Son JSON Yanıtı")}
                  </h2>
                  <span className={s.bandMeta}>{engineLabel}</span>
                </div>
                <pre
                  className={`${s.jsonPre} ${s.mono}`}
                  aria-label={t("Latest JSON response", "Son JSON yanıtı")}
                >
                  {rawResponsePreview ||
                    JSON.stringify(
                      {
                        settlementMode: ledgerState.settlementMode,
                        x402Compliant: ledgerState.x402Compliant,
                        sessionPersistence: ledgerState.sessionPersistence,
                        sessionId: serverSessionId,
                        fundedStroops: ledgerState.fundedStroops,
                        spentStroops: ledgerState.spentStroops,
                      },
                      null,
                      2,
                    )}
                </pre>
              </div>
            </section>
          </>
        )}
      </main>

      {inBrowser && isOnline && (
        <div className={s.shell} style={{ paddingTop: 0 }}>
          <details data-testid="checkout-local-guide">
            <summary style={{ cursor: "pointer", fontWeight: 700 }}>
              {t(
                "Run the same engine as a real local HTTP server",
                "Aynı motoru gerçek bir yerel HTTP sunucusu olarak çalıştırın",
              )}
            </summary>
            {localRunGuide}
            <button
              type="button"
              className={s.secondaryBtn}
              style={{ marginTop: "0.8rem" }}
              onClick={() =>
                void handleCopyCommand(`${origin}/checkout`, t("Local URL", "Yerel adres"))
              }
            >
              {t("Copy Local URL", "Yerel Adresi Kopyala")}
            </button>
            {copyFeedback && (
              <p role="status" style={{ fontSize: "0.85rem", color: "var(--ok)" }}>
                {copyFeedback}
              </p>
            )}
          </details>
        </div>
      )}

      <footer className={s.footer}>
        <div>
          {inBrowser ? (
            <>
              <strong>{t("Simulation Only:", "Yalnızca Simülasyon:")}</strong>{" "}
              {t(
                "Runs entirely in this browser tab. Zero server calls, zero private keys, zero Testnet/Mainnet writes, and zero standard x402 claims.",
                "Tamamen bu tarayıcı sekmesinde çalışır. Sunucu çağrısı, özel anahtar, Testnet/Mainnet yazımı ve standart x402 iddiası yoktur.",
              )}
            </>
          ) : lang === "tr" ? (
            <>
              <strong>Yalnızca Yerel Simülasyon:</strong> Tarayıcı yalnızca{" "}
              <span className={s.mono}>{LOOPBACK_BASE_URL}</span> adresine bağlanır. Özel anahtar
              yok, Testnet/Mainnet yazımı yok ve standart x402 iddiası yoktur.
            </>
          ) : (
            <>
              <strong>Loopback Simulation Only:</strong> Browser connects only to{" "}
              <span className={s.mono}>{LOOPBACK_BASE_URL}</span>. Zero private keys, zero
              Testnet/Mainnet writes, and zero standard x402 claims.
            </>
          )}
        </div>
        <div className={s.mono}>
          {props.assetSymbol} SAC {shortAddress(props.assetContractId)} ·{" "}
          {t("7 decimals", "7 ondalık")}
        </div>
      </footer>
    </>
  );
}
