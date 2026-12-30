"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AppTopbar } from "@/components/brand";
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
  type CheckoutRecoveryRecord,
  type ServerJobSummary,
} from "@/lib/checkout/checkout-state";
import type { ActorKey, ActorInfo } from "@/lib/stellar/evidence";
import { shortAddress, stroopsToDecimal } from "@/lib/stellar/format";
import s from "@/app/checkout/checkout.module.css";

const LOOPBACK_BASE_URL = "http://127.0.0.1:4021";
const REQUEST_TIMEOUT_MS = 2500;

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

type ConnectionStatus = "checking" | "online" | "offline" | "hosted_offline";

function formatStroopsSafe(raw: string | undefined, symbol: string): string {
  if (!raw || !/^\d+$/.test(raw)) return `0.00 ${symbol}`;
  return `${stroopsToDecimal(BigInt(raw))} ${symbol}`;
}

function previewAmountLabel(raw: string, symbol: string): string {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return "Malformed integer stroops (server will reject with 400)";
  const val = BigInt(trimmed);
  if (val <= 0n) return "Zero amount (server will reject with 400)";
  return `${stroopsToDecimal(val)} ${symbol} (${trimmed} stroops)`;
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

async function fetchLoopbackJson(path: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${LOOPBACK_BASE_URL}${path}`, {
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
  const [connStatus, setConnStatus] = useState<ConnectionStatus>("checking");
  const [connError, setConnError] = useState<string | null>(null);
  const [browserHostname, setBrowserHostname] = useState<string>("");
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
        const res = await fetch(`${LOOPBACK_BASE_URL}/api/jobs/${jobId}/artifact.svg`, {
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
          summary: `Fetched SVG artifact (${blob.size} bytes, ${contentType})`,
        });
        return true;
      } catch (err) {
        if (version !== artifactVersion.current) return;
        const errMsg = err instanceof Error ? err.message : "Artifact delivery failed.";
        revokeArtifactUrl();
        setArtifactDeliveryStatus("failed");
        setArtifactError(errMsg);
        appendLog({
          method: "GET",
          path: `/api/jobs/${jobId}/artifact.svg`,
          status: "FAIL",
          debited: false,
          idempotentReplay: false,
          summary: `Artifact delivery failed (${errMsg}) — payment already settled; retry SVG download (0 debit).`,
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
      if (host) setBrowserHostname(host);

      if (host && !isLoopbackBrowserHostname(host)) {
        revokeArtifactUrl();
        setLedgerState(null);
        setServerSessionId(null);
        setConnStatus("hosted_offline");
        setConnError(
          `Current page is hosted on "${host}". Local loopback checkout runs strictly on http://localhost:3000/checkout with local server 127.0.0.1:4021.`,
        );
        return;
      }

      setConnStatus((prev) => (prev === "online" ? "online" : "checking"));
      try {
        const saved = readRecoveryFromStorage();
        const query = saved ? "?recoverJob=" + encodeURIComponent(saved.job.jobId) : "";
        const [healthRes, stateRes] = await Promise.all([
          fetchLoopbackJson("/api/health", { method: "GET" }),
          fetchLoopbackJson("/api/state" + query, { method: "GET" }),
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
              const jobProbe = await fetchLoopbackJson(`/api/jobs/${saved.job.jobId}`, {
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
                text: `Reconciled settled invoice ${reconciled.activeQuote.invoiceId.slice(0, 10)}... (0 duplicate debit), but SVG artifact fetch failed. Use Retry SVG Download.`,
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

          if (reconciled.notice) {
            setStatusMessage({
              tone:
                reconciled.outcome === "reconciled_settled"
                  ? "ok"
                  : reconciled.outcome === "session_changed" ||
                      reconciled.outcome === "ambiguous_still_unsettled"
                    ? "warn"
                    : "neutral",
              text: reconciled.notice,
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
    [loadSettledArtifact, revokeArtifactUrl],
  );

  useEffect(() => {
    void checkServerAndLoad();
  }, [checkServerAndLoad]);

  const handleCopyCommand = async (cmd: string, label: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopyFeedback(`Copied ${label}: ${cmd}`);
    } catch {
      setCopyFeedback(`Copy unavailable; run manually: ${cmd}`);
    }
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
      const res = await fetchLoopbackJson("/api/jobs/chart", {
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
          text: `HTTP 402 Payment Required quoted for ${res.data.jobId} (${formatStroopsSafe(res.data.amountStroops, props.assetSymbol)}). Ready to authorize.`,
        });
        appendLog({
          method: "POST",
          path: "/api/jobs/chart",
          status: 402,
          debited: false,
          idempotentReplay: false,
          summary: `402 Quote ${res.data.jobId} (${res.data.datasetId}, ${res.data.amountStroops} stroops)`,
        });
      } else {
        // A2: Invalidate stale activeQuote on 400/403/5xx while preserving any ambiguous recovery ID
        setActiveQuote(null);
        setStatusMessage({
          tone: "brake",
          text: `Quote rejected (HTTP ${res.status}): ${res.data?.message ?? "Request invalid."} Previous quote cleared so Authorize cannot spend stale terms.`,
        });
        appendLog({
          method: "POST",
          path: "/api/jobs/chart",
          status: res.status,
          debited: false,
          idempotentReplay: false,
          summary: `Rejected quote (${res.data?.error ?? res.status}) — stale quote cleared`,
        });
      }
    } catch (err) {
      // A2: Also clear stale quote on timeout / network failure, preserving ambiguous recovery
      setActiveQuote(null);
      const errMsg = err instanceof Error ? err.message : "Network/timeout failure";
      setStatusMessage({
        tone: "brake",
        text: `Quote request failed (${errMsg}). Stale quote disabled — request a fresh quote when connected.`,
      });
      appendLog({
        method: "POST",
        path: "/api/jobs/chart",
        status: "ERR",
        debited: false,
        idempotentReplay: false,
        summary: `Quote request failed (${errMsg}) — stale quote disabled`,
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
      res = await fetchLoopbackJson(`/api/jobs/${quote.jobId}/authorize`, {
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
          text: `AMBIGUOUS AUTHORIZE OUTCOME: Response dropped on wire for ${quote.jobId} (invoice ${quote.invoiceId.slice(0, 12)}...: ${errMsg}). Do NOT mint a new quote — click Reconcile / Retry Same Invoice.`,
        });
        appendLog({
          method: "POST",
          path: `/api/jobs/${quote.jobId}/authorize`,
          status: "DROPPED",
          debited: null,
          idempotentReplay: false,
          summary: `${label} dropped (${errMsg}) — same-invoice recovery active for ${quote.jobId}`,
        });
      } else {
        setStatusMessage({ tone: "warn", text: label + ": no valid response (" + errMsg + ")." });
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

      const replayTag = res.data.idempotentReplay ? "Idempotent Replay (0 debit)" : "Settled (-debit)";
      if (!delivered) {
        setStatusMessage({
          tone: "brake",
          text: `${label} -> PAID / SETTLED (${res.data.receipt?.amountFormatted ?? ""} ${props.assetSymbol}), but SVG artifact delivery failed (paid ≠ delivered). Click Retry SVG Download (0 debit).`,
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
        summary: `${label}: ${replayTag}${delivered ? "" : " (artifact fetch failed)"}`,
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
      text: `${label} -> HTTP ${res.status} Rejected (debited: false): ${res.data?.message ?? res.data?.error ?? "Policy error"}`,
    });
    appendLog({
      method: "POST",
      path: `/api/jobs/${quote.jobId}/authorize`,
      status: res.status,
      debited: false,
      idempotentReplay: false,
      summary: `${label} rejected (${res.data?.contractError ? `#${res.data.contractError.code} ${res.data.contractError.name}` : res.data?.error ?? res.status})`,
    });
    return res;
  };

  const handleAuthorizeCurrent = async () => {
    if (!activeQuote || !canAuthorizeCurrent) return;
    connectionVersion.current++;
    setBusy(true);
    try {
      await authorizeExistingQuote(activeQuote, {}, "Authorize Quoted Job", true);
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
      const jobRes = await fetchLoopbackJson(`/api/jobs/${targetQuote.jobId}`, {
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
          text: `Saved invoice ${targetQuote.jobId} is no longer in the active ephemeral session (server restarted or reset). Request a new 402 quote cleanly.`,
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
          summary: `Reconciled already-settled invoice ${targetQuote.invoiceId.slice(0, 10)}... (0 extra debit)`,
        });
        setStatusMessage({
          tone: delivered ? "ok" : "brake",
          text: delivered
            ? `Reconciled existing settlement for ${targetQuote.jobId} (invoice ${targetQuote.invoiceId.slice(0, 10)}..., 0 duplicate debit).`
            : `Reconciled settlement for ${targetQuote.jobId} (0 extra debit), but SVG artifact download failed — click Retry SVG Download.`,
        });
        return;
      }

      // Still quoted -> retry POST /authorize on EXACT same job/invoice
      await authorizeExistingQuote(targetQuote, {}, "Retry Same Invoice", true);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Reconcile request failed";
      setStatusMessage({
        tone: "brake",
        text: `Could not reach server to reconcile ${targetQuote.jobId} (${errMsg}). Ambiguous recovery identity preserved.`,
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
          text: `Artifact SVG delivered for ${activeReceipt.jobId} (0 extra debit).`,
        });
      } else if (!delivered) {
        setStatusMessage({
          tone: "brake",
          text: `Artifact download retry failed again (0 extra debit; job ${activeReceipt.jobId} remains settled).`,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleIdempotentRetry = async () => {
    const check = canRunIdempotentRetry(activeQuote, activeReceipt, recoveryRecord);
    if (!check.allowed) {
      setStatusMessage({ tone: "warn", text: check.reason });
      appendLog({
        method: "LOCAL",
        path: "PRECONDITION_NOT_MET",
        status: "BLOCKED",
        debited: false,
        idempotentReplay: false,
        summary: check.reason,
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
      await authorizeExistingQuote(check.targetQuote as QuotePayload, {}, "Idempotent Retry", false);
    } finally {
      setBusy(false);
    }
  };

  const handleTamperedConflict = async () => {
    const check = canRunTamperedConflict(activeQuote, activeReceipt, recoveryRecord);
    if (!check.allowed) {
      setStatusMessage({ tone: "warn", text: check.reason });
      appendLog({
        method: "LOCAL",
        path: "PRECONDITION_NOT_MET",
        status: "BLOCKED",
        debited: false,
        idempotentReplay: false,
        summary: check.reason,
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
        "Tampered Payload (409 Probe)",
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
        label = "Over Max/Tx 0.25 USDC (#14)";
      } else if (probeKind === "over_cap") {
        if (recoveryRecord?.phase === "quoted") {
          throw new Error("Finish the current quote before starting setup debits.");
        }
        if (remaining >= 1_200_000n && !researchGrant?.revoked) {
          let rem = remaining;
          while (rem >= 1_200_000n) {
            const stepAmt = rem > 2_000_000n ? "2000000" : "1200000";
            const stepQ = await fetchLoopbackJson("/api/jobs/chart", {
              method: "POST",
              body: JSON.stringify({ datasetId: selectedDataset, amountStroops: stepAmt }),
            });
            if (stepQ.status !== 402 || !stepQ.data?.jobId) throw new Error("Setup quote failed");
            const stepQuote: QuotePayload = stepQ.data;
            if (stepQuote.sessionId !== serverSessionId) {
              throw new Error("Session changed. Reconnect before running setup.");
            }
            const stepA = await authorizeExistingQuote(stepQuote, {}, "Consume Cap Step", true);
            if (!stepA || stepA.status !== 200) return;
            rem -= BigInt(stepAmt);
          }
        }
        quotePayload.amountStroops = "1200000";
        label = "Over Grant Remaining (#15)";
      } else if (probeKind === "bad_vendor") {
        quotePayload.vendorAddress = props.actors.vendor_vision.address;
        label = "Unauthorized Vendor (#13)";
      } else if (probeKind === "wrong_actor") {
        authOverrides = { sourceAccount: props.actors.manager.address };
        label = "Wrong Actor: Manager (LOCAL_WRONG_ACTOR)";
      }

      const qRes = await fetchLoopbackJson("/api/jobs/chart", {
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
        throw new Error("Session changed. Reconnect before running probes.");
      }
      await authorizeExistingQuote(probeQuote, { ...authOverrides, rejectOnly: true }, label, false);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Probe request failed";
      setStatusMessage({ tone: "brake", text: `${probeKind} probe failed (${errMsg}).` });
    } finally {
      setBusy(false);
    }
  };

  const handleForgedPaidProbe = async () => {
    connectionVersion.current++;
    setBusy(true);
    try {
      const res = await fetchLoopbackJson("/api/jobs/chart", {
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
        text: `Forged paid:true Probe -> HTTP ${res.status} (${res.data?.error ?? "Rejected"}, debited: ${String(res.data?.debited)})`,
      });
      appendLog({
        method: "POST",
        path: "/api/jobs/chart",
        status: res.status,
        debited: false,
        idempotentReplay: false,
        summary: `Forged paid:true rejected with HTTP ${res.status}`,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Forged probe request failed";
      setStatusMessage({ tone: "brake", text: `Forged probe failed (${errMsg}).` });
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
      const res = await fetchLoopbackJson(endpoint, {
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
      const errMsg = err instanceof Error ? err.message : "Policy control failed";
      setStatusMessage({ tone: "brake", text: `${label} failed (${errMsg}).` });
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

  return (
    <>
      <AppTopbar
        active="checkout"
        rightSlot={
          <>
            <span
              className={`${s.simPill} ${
                connStatus === "online"
                  ? s.onlinePill
                  : connStatus === "offline" || connStatus === "hosted_offline"
                    ? s.offlinePill
                    : ""
              }`}
            >
              <span
                className={`${s.dot} ${
                  connStatus === "online"
                    ? s.dotOk
                    : connStatus === "offline" || connStatus === "hosted_offline"
                      ? s.dotBrake
                      : s.dotAmber
                }`}
              />
              {connStatus === "online"
                ? "LOOPBACK 127.0.0.1:4021 CONNECTED"
                : connStatus === "hosted_offline"
                  ? "PUBLIC HOSTED MODE · RUN LOCALLY"
                  : connStatus === "offline"
                    ? "LOCAL SERVER OFFLINE"
                    : "CHECKING 127.0.0.1:4021..."}
            </span>
            <a
              className={`${s.contractChip} ${s.mono}`}
              href={`${props.explorerBase}/contract/${props.contractId}`}
              target="_blank"
              rel="noreferrer"
            >
              Vault v2 {shortAddress(props.contractId)} ↗
            </a>
          </>
        }
      />

      <main className={s.shell}>
        {/* Permanent Non-Dismissible Simulation & Ephemeral Disclaimer */}
        <section className={s.simBanner} aria-label="Ephemeral simulation disclaimer">
          <div className={s.simBannerHead}>
            <h2 className={s.simBannerTitle}>
              LOCAL AGENT CHECKOUT SIMULATION — EPHEMERAL IN-MEMORY SESSION (NOT STANDARD x402 · 0 ON-CHAIN TXS)
            </h2>
            <span className={`${s.simLayerPill} ${s.mono}`}>
              settlementMode: &quot;local_policy_simulation_only&quot; · x402Compliant: false
            </span>
          </div>
          <p className={s.simBannerBody}>
            This interactive demo runs strictly on loopback (<span className={s.mono}>http://localhost:3000/checkout</span>{" "}
            → <span className={s.mono}>{LOOPBACK_BASE_URL}</span> with loopback-only CORS) and
            evaluates spending authority via <span className={s.mono}>web/src/lib/sandbox/policy-engine.mjs</span>.
            State uses <span className={s.mono}>sessionPersistence: &quot;in_memory_ephemeral_session&quot;</span>{" "}
            (restarting the server resets balances), moves zero real USDC, and is strictly excluded from{" "}
            <span className={s.mono}>/panel</span> Testnet CFO receipts.
          </p>
        </section>

        <section className={s.hero}>
          <div className={s.heroCopy}>
            <p className={s.eyebrow}>
              LOCAL CHECKOUT · HTTP 402 Quote → Policy Authorize → Two-Phase Atomic SVG Delivery
            </p>
            <h1 className={s.heroH1}>Agent Service Checkout Demo</h1>
            <p className={s.heroLede}>
              Test real HTTP 402 payment quoting, Soroban policy authorization for the Research
              Worker, two-phase atomic SVG rendering, same-invoice recovery, tampered 409 rejection,
              and negative security probes against loopback <span className={s.mono}>127.0.0.1:4021</span>.
            </p>
          </div>
          <div className={s.heroActions}>
            <button
              type="button"
              className={s.secondaryBtn}
              disabled={busy || connStatus === "hosted_offline"}
              onClick={() => void checkServerAndLoad()}
            >
              {connStatus === "checking"
                ? "Checking..."
                : connStatus === "hosted_offline"
                  ? "Local demo only"
                  : "Refresh / Reconnect 127.0.0.1:4021"}
            </button>
            {isOnline && (
              <button
                type="button"
                className={s.limeBtn}
                disabled={busy}
                onClick={() => void handlePolicyControl("/api/policy/reset", "Reset Session")}
              >
                Reset Ephemeral Session
              </button>
            )}
          </div>
        </section>

        {/* Honest Offline / Hosted Gate — ZERO Silent Mock Fallback */}
        {!isOnline && (
          <section className={s.offlineCard} aria-label="Local server offline instructions">
            <div className={s.bandHeader}>
              <h2 className={s.bandTitle}>
                {connStatus === "hosted_offline"
                  ? `Hosted Origin (${browserHostname}) — Run Locally on Loopback`
                  : connStatus === "checking"
                    ? "Connecting to Local Checkout Server (127.0.0.1:4021)..."
                    : "Local Checkout Server Unreachable (127.0.0.1:4021)"}
              </h2>
              <span className={`${s.badge} ${s.badgeBrake}`}>
                Zero Silent Browser Mock Fallback
              </span>
            </div>
            <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--text-2)" }}>
              {connStatus === "hosted_offline"
                ? "Hosted origins never auto-connect to 127.0.0.1 or loosen CORS. Clone the repository, run the two commands below locally, and open http://localhost:3000/checkout."
                : "Start the loopback-only checkout server and local Next.js app using the two terminal commands below, then click Retry Connection."}{" "}
              {connError ? <span className={s.mono}>({connError})</span> : null}
            </p>

            <div className={s.cliGridTwo}>
              <div className={s.cliTermBox}>
                <div>
                  <strong>Terminal 1 — Local Checkout Server (127.0.0.1:4021)</strong>
                </div>
                <div className={s.mono}>npm ci</div>
                <div className={s.mono}>npm run demo:agent-checkout</div>
              </div>
              <div className={s.cliTermBox}>
                <div>
                  <strong>Terminal 2 — Local Web UI (http://localhost:3000/checkout)</strong>
                </div>
                <div className={s.mono}>cd web &amp;&amp; npm ci &amp;&amp; npm run build &amp;&amp; npm run start</div>
                <div className={s.mono}>Open: http://localhost:3000/checkout</div>
              </div>
            </div>

            <div className={s.cliRow}>
              <div className={`${s.cliBox} ${s.mono}`} aria-label="Start local checkout server command">
                npm run demo:agent-checkout
              </div>
              <button
                type="button"
                className={s.primaryBtn}
                onClick={() =>
                  void handleCopyCommand("npm run demo:agent-checkout", "Terminal 1 command")
                }
              >
                Copy Start Command
              </button>
              <button
                type="button"
                className={s.secondaryBtn}
                onClick={() =>
                  void handleCopyCommand("http://localhost:3000/checkout", "Local URL")
                }
              >
                Copy localhost URL
              </button>
              <button
                type="button"
                className={s.limeBtn}
                disabled={connStatus === "hosted_offline"}
                onClick={() => void checkServerAndLoad()}
              >
                Retry Connection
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
                  Static Flow Preview ({connStatus === "hosted_offline" ? "Public Hosted Showcase" : "Local Server Offline"} — Non-Interactive)
                </h3>
                <span className={`${s.badge} ${s.badgeWarn}`}>Preview Only · Not Executed</span>
              </div>
              <div className={s.previewGrid}>
                <article className={s.previewStep}>
                  <div className={s.previewStepNum}>Step 1 · Quote</div>
                  <h4 className={s.previewStepTitle}>POST /api/jobs/chart → HTTP 402</h4>
                  <p className={s.previewStepText}>
                    Returns real HTTP 402 with <span className={s.mono}>jobId</span>, 64-hex{" "}
                    <span className={s.mono}>invoiceId</span>, <span className={s.mono}>amountStroops</span>{" "}
                    (default 1,200,000 = 0.12 USDC), and SHA-256 <span className={s.mono}>requestFingerprint</span>.
                  </p>
                </article>
                <article className={s.previewStep}>
                  <div className={s.previewStepNum}>Step 2 · Policy Gate</div>
                  <h4 className={s.previewStepTitle}>POST /api/jobs/:id/authorize → 200</h4>
                  <p className={s.previewStepText}>
                    Enforces immutable 402 quote binding, global policy lock, monotonic expiry clock,
                    and two-phase SVG rendering before committing any debit.
                  </p>
                </article>
                <article className={s.previewStep}>
                  <div className={s.previewStepNum}>Step 3 · Artifact</div>
                  <h4 className={s.previewStepTitle}>GET /api/jobs/:id/artifact.svg</h4>
                  <p className={s.previewStepText}>
                    Serves <span className={s.mono}>image/svg+xml; charset=utf-8</span> only when
                    settled, protected by <span className={s.mono}>Content-Security-Policy</span>.
                  </p>
                </article>
                <article className={s.previewStep}>
                  <div className={s.previewStepNum}>Step 4 · Guardrails</div>
                  <h4 className={s.previewStepTitle}>Recovery, 409 &amp; 403 Probes</h4>
                  <p className={s.previewStepText}>
                    Reconciles dropped authorize calls on the exact same invoice without double
                    charging, rejects tampering (409), forged <span className={s.mono}>paid:true</span> (403), and contract bounds.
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
            <section className={s.sectionCard} aria-label="Live simulated mission accounting">
              <div className={s.bandHeader}>
                <h2 className={s.bandTitle}>1. Live Policy Ledger &amp; Invariant Check</h2>
                <span className={`${s.badge} ${s.badgeInk} ${s.mono}`}>
                  status: {ledgerState.status === 1 ? "ACTIVE" : "CLOSED"} · {ledgerState.sessionPersistence}
                  {serverSessionId ? ` · sess:${serverSessionId.slice(0, 8)}` : ""}
                  {` · ${jobCount} ${jobCount === 1 ? "job" : "jobs"}`}
                </span>
              </div>

              <div className={s.kpiGrid}>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>Funded</div>
                  <div className={`${s.kpiValue} ${s.mono}`}>
                    {formatStroopsSafe(ledgerState.fundedStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>Active Mission ceiling</div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>Spent (Simulated)</div>
                  <div className={`${s.kpiValue} ${s.mono} ${s.valOk}`}>
                    {formatStroopsSafe(ledgerState.spentStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>Settled checkout debits</div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>Research Remaining</div>
                  <div
                    className={`${s.kpiValue} ${s.mono} ${
                      researchGrant?.revoked || !researchGrant?.pairApproved ? s.valBrake : ""
                    }`}
                  >
                    {formatStroopsSafe(researchGrant?.remainingStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>
                    {researchGrant?.revoked
                      ? "REVOKED (#10)"
                      : !researchGrant?.pairApproved
                        ? "PAIR PAUSED (#21)"
                        : `max/tx ${formatStroopsSafe(researchGrant?.maxPerPaymentStroops, props.assetSymbol)}`}
                  </div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>Active Allocated</div>
                  <div className={`${s.kpiValue} ${s.mono}`}>
                    {formatStroopsSafe(ledgerState.activeAllocatedStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>Research + Vision grants</div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>Unlocked Reserve</div>
                  <div className={`${s.kpiValue} ${s.mono}`}>
                    {formatStroopsSafe(ledgerState.unlockedStroops, props.assetSymbol)}
                  </div>
                  <div className={s.kpiSub}>Unallocated vault pool</div>
                </div>
                <div className={s.kpiCard}>
                  <div className={s.kpiLabel}>Paid Invoices</div>
                  <div className={`${s.kpiValue} ${s.mono}`}>
                    {ledgerState.paidInvoices.length}
                  </div>
                  <div className={s.kpiSub}>Replay-protected IDs</div>
                </div>
              </div>

              <div className={s.invariantBar}>
                <span
                  className={`${s.badge} ${ledgerState.invariantOk ? s.badgeOk : s.badgeBrake}`}
                >
                  {ledgerState.invariantOk
                    ? "PASS · INTEGER STROOP INVARIANT HOLDS"
                    : "FAIL · ACCOUNTING MISMATCH"}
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
                aria-label="Ambiguous payment recovery"
              >
                <div className={s.bandHeader}>
                  <h2 className={s.recoveryTitle}>
                    Ambiguous Authorize Outcome — Same-Invoice Recovery Active
                  </h2>
                  <span className={`${s.badge} ${s.badgeBrake}`}>Never Mints New Invoice</span>
                </div>
                <p className={s.recoveryMeta}>
                  Authorize outcome for <span className={s.mono}>{recoveryRecord.job.jobId}</span>{" "}
                  (invoice <span className={s.mono}>{recoveryRecord.job.invoiceId}</span> ·{" "}
                  {formatStroopsSafe(recoveryRecord.job.amountStroops, props.assetSymbol)}) is
                  uncertain after HTTP drop or interruption. Reconcile directly against the server or
                  retry the exact same invoice:
                </p>
                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.primaryBtn}
                    disabled={busy}
                    onClick={() => void handleReconcileAmbiguous()}
                  >
                    Reconcile / Retry Same Invoice ({recoveryRecord.job.jobId})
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
            <section className={s.mainGrid} aria-label="Checkout quote, authorize, and SVG artifact">
              {/* Left: Quote + Authorize */}
              <div className={s.panelCard}>
                <div className={s.bandHeader}>
                  <h2 className={s.bandTitle}>2. Quote (402) &amp; Policy Authorize</h2>
                  <span className={`${s.badge} ${s.badgeWarn}`}>x402Compliant: false</span>
                </div>

                <div className={s.formGrid}>
                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="checkout-dataset">
                      Chart Dataset ID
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
                          {ds.id} — {ds.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="checkout-amount">
                      Amount (Integer Stroops, 7 decimals)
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
                      {previewAmountLabel(amountStroopsInput, props.assetSymbol)}
                    </span>
                  </div>

                  <div className={`${s.field} ${s.fieldFull}`}>
                    <label className={s.fieldLabel} htmlFor="checkout-vendor">
                      Target Vendor Address
                    </label>
                    <select
                      id="checkout-vendor"
                      className={s.select}
                      value={selectedVendor}
                      disabled={busy}
                      onChange={(e) => { invalidateUnpaidQuote(); setSelectedVendor(e.target.value); }}
                    >
                      <option value={props.actors.vendor_research.address}>
                        {props.actors.vendor_research.alias} (Authorized for Research ·{" "}
                        {shortAddress(props.actors.vendor_research.address)})
                      </option>
                      <option value={props.actors.vendor_vision.address}>
                        {props.actors.vendor_vision.alias} (Unauthorized for Research → #13 ·{" "}
                        {shortAddress(props.actors.vendor_vision.address)})
                      </option>
                    </select>
                  </div>
                </div>

                {activeQuote && !quoteMatchesForm && !isCurrentQuoteAlreadySettled && (
                  <div className={s.staleNote} role="status">
                    Form inputs changed since quote <span className={s.mono}>{activeQuote.jobId}</span>{" "}
                    ({formatStroopsSafe(activeQuote.amountStroops, props.assetSymbol)}). Request a
                    fresh 402 quote before authorizing.
                  </div>
                )}

                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.primaryBtn}
                    disabled={busy || recoveryRecord?.phase === "ambiguous"}
                    onClick={() => void handleRequestQuote()}
                  >
                    Request Chart Job (POST /api/jobs/chart)
                  </button>
                  <button
                    type="button"
                    className={s.limeBtn}
                    disabled={busy || !canAuthorizeCurrent}
                    onClick={() => void handleAuthorizeCurrent()}
                  >
                    Authorize &amp; Settle (POST /authorize)
                  </button>
                </div>

                {activeQuote && (
                  <div className={s.detailBox}>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>Current Quote</span>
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
                          ? "HTTP 200 SETTLED"
                          : !quoteMatchesForm
                            ? "STALE QUOTE (FORM CHANGED)"
                            : "HTTP 402 PAYMENT REQUIRED"}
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
                      <span className={s.kvKey}>vendor</span>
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
                      <span className={s.kvKey}>Settlement Receipt</span>
                      <span className={`${s.badge} ${s.badgeOk}`}>
                        {activeReceipt.receiptId}
                      </span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>Delivery Status</span>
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
                          ? "PAID & ARTIFACT DELIVERED"
                          : artifactDeliveryStatus === "failed"
                            ? "PAID — ARTIFACT DELIVERY FAILED"
                            : "PAID — FETCHING ARTIFACT"}
                      </span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>Policy Layer</span>
                      <span className={`${s.kvVal} ${s.mono}`}>
                        {activeReceipt.verificationLayer} · {activeReceipt.settlementMode}
                      </span>
                    </div>
                    <div className={s.kvRow}>
                      <span className={s.kvKey}>Settled UTC</span>
                      <span className={`${s.kvVal} ${s.mono}`}>{activeReceipt.settledAtUtc}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Live SVG Preview + Download */}
              <div className={s.panelCard}>
                <div className={s.bandHeader}>
                  <h2 className={s.bandTitle}>3. Live SVG Artifact Preview</h2>
                  <div className={s.btnRow}>
                    <button
                      type="button"
                      className={s.secondaryBtn}
                      disabled={!artifactBlobUrl || !activeReceipt}
                      onClick={handleDownloadSvg}
                    >
                      Download SVG
                    </button>
                    {activeReceipt && artifactDeliveryStatus === "delivered" && (
                      <a
                        className={s.secondaryBtn}
                        style={{ display: "inline-flex", alignItems: "center" }}
                        href={`${LOOPBACK_BASE_URL}/api/jobs/${activeReceipt.jobId}/artifact.svg`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open Raw SVG ↗
                      </a>
                    )}
                  </div>
                </div>

                {activeReceipt && artifactDeliveryStatus === "failed" ? (
                  <div className={s.artifactFailBox} role="alert">
                    <div>
                      <strong>Payment Settled (paid ≠ delivered) — SVG Fetch Failed</strong>
                    </div>
                    <div>
                      Job <span className={s.mono}>{activeReceipt.jobId}</span> settled on ledger (
                      {activeReceipt.amountFormatted} {props.assetSymbol}), but{" "}
                      <span className={s.mono}>/artifact.svg</span> failed (
                      {artifactError ?? "network error"}). Retry artifact download directly without
                      re-authorizing:
                    </div>
                    <div className={s.btnRow}>
                      <button
                        type="button"
                        className={s.primaryBtn}
                        disabled={busy}
                        onClick={() => void handleRetrySvgDownload()}
                      >
                        Retry SVG Download (0 Debit)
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
                        setArtifactError("The browser could not display this SVG.");
                        setStatusMessage({ tone: "brake", text: "Paid. Retry SVG Download (0 debit)." });
                        if (activeQuote && serverSessionId) {
                          const failed = markRecordSettled(serverSessionId, activeQuote, activeReceipt, false);
                          setRecoveryRecord(failed);
                          writeRecoveryToStorage(failed);
                        }
                      }}
                      alt={`Rendered ${activeReceipt.datasetId} chart artifact for job ${activeReceipt.jobId}`}
                    />
                    <figcaption className={s.svgCaption}>
                      Served from{" "}
                      <span className={s.mono}>
                        /api/jobs/{activeReceipt.jobId}/artifact.svg
                      </span>{" "}
                      after two-phase policy authorization.{" "}
                      {artifactHeadersInfo ? (
                        <span className={s.mono}>{artifactHeadersInfo}</span>
                      ) : null}
                    </figcaption>
                  </figure>
                ) : (
                  <div className={s.emptyBox}>
                    Request a 402 chart quote and authorize it via the policy engine to render and
                    fetch the live <span className={s.mono}>image/svg+xml</span> artifact.
                    Unauthorized jobs return HTTP 402 on <span className={s.mono}>artifact.svg</span>.
                  </div>
                )}
              </div>
            </section>

            {/* Probe Deck */}
            <section className={s.sectionCard} aria-label="Idempotency and security probes">
              <div className={s.bandHeader}>
                <h2 className={s.bandTitle}>4. Idempotency, Tamper &amp; Policy Rejection Probes</h2>
                <span className={s.bandMeta}>Replay &amp; 409 probes require an existing job (0 silent setup debits)</span>
              </div>

              <div className={s.probeGrid}>
                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeOk}`}
                  disabled={busy}
                  onClick={() => void handleIdempotentRetry()}
                >
                  <span className={s.probeTitle}>Idempotent Retry (200 Replay)</span>
                  <span className={s.probeSub}>
                    {retryPrecheck.allowed
                      ? `Re-submits existing job ${retryPrecheck.targetQuote.jobId} (invoice ${retryPrecheck.targetQuote.invoiceId.slice(0, 8)}...); 0 extra debit.`
                      : "Precondition: authorize a job first (or reconcile an ambiguous drop). Never mints a new invoice."}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeWarn}`}
                  disabled={busy}
                  onClick={() => void handleTamperedConflict()}
                >
                  <span className={s.probeTitle}>Tampered Payload (409 Conflict)</span>
                  <span className={s.probeSub}>
                    {tamperPrecheck.allowed
                      ? `Alters datasetId on settled job ${tamperPrecheck.targetQuote.jobId}; rejected HTTP 409 with 0 extra debit.`
                      : "Precondition: settle a job first. Never auto-spends 0.12 USDC on a clean session."}
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy}
                  onClick={() => void handleForgedPaidProbe()}
                >
                  <span className={s.probeTitle}>Forged paid:true Proof (403)</span>
                  <span className={s.probeSub}>
                    Sends paid:true, receipt, approvalToken &amp; bypassPolicy:true; rejected HTTP 403.
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy || recoveryRecord?.phase === "ambiguous"}
                  onClick={() => void handleNegativePolicyProbe("over_max")}
                >
                  <span className={s.probeTitle}>Over Max/Tx 0.25 USDC (#14)</span>
                  <span className={s.probeSub}>
                    Attempts 2,500,000 stroops against 2,000,000 max/tx ceiling; zero debit.
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy || recoveryRecord?.phase === "ambiguous"}
                  onClick={() => void handleNegativePolicyProbe("over_cap")}
                >
                  <span className={s.probeTitle}>Over Grant Remaining (#15 · Setup Debits)</span>
                  <span className={s.probeSub}>
                    Prep spends part of the Research cap (up to 0.32 USDC) via real setup steps, then attempts 0.12 USDC -&gt; #15.
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy || recoveryRecord?.phase === "ambiguous"}
                  onClick={() => void handleNegativePolicyProbe("bad_vendor")}
                >
                  <span className={s.probeTitle}>Unauthorized Vendor (#13)</span>
                  <span className={s.probeSub}>
                    Attempts Research payment to Vision Vendor; rejected with #13 InvalidVendor.
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy || recoveryRecord?.phase === "ambiguous"}
                  onClick={() => void handleNegativePolicyProbe("wrong_actor")}
                >
                  <span className={s.probeTitle}>Wrong Signer (LOCAL_WRONG_ACTOR)</span>
                  <span className={s.probeSub}>
                    Manager attempts Research Worker pay; blocked before debit.
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeWarn}`}
                  disabled={busy}
                  onClick={() =>
                    void handlePolicyControl("/api/policy/revoke-pair", "Owner Revoke Pair (#21)")
                  }
                >
                  <span className={s.probeTitle}>Owner Revoke Pair (#21)</span>
                  <span className={s.probeSub}>
                    Reversibly pauses (research, vendor_research); subsequent payments fail #21.
                  </span>
                </button>

                <button
                  type="button"
                  className={`${s.probeCardBtn} ${s.probeBrake}`}
                  disabled={busy}
                  onClick={() =>
                    void handlePolicyControl("/api/policy/revoke-grant", "Owner Revoke Grant (#10)")
                  }
                >
                  <span className={s.probeTitle}>Owner Revoke Grant (#10)</span>
                  <span className={s.probeSub}>
                    Permanently cancels Research grant and returns unspent cap to unlocked reserve.
                  </span>
                </button>
              </div>
            </section>

            {/* Bottom Split: HTTP Event Log + Latest JSON Inspector */}
            <section className={s.mainGrid} aria-label="HTTP request log and JSON response">
              <div className={s.panelCard}>
                <div className={s.bandHeader}>
                  <h2 className={s.bandTitle}>5. Loopback HTTP Audit Log ({httpLogs.length})</h2>
                  <span className={s.bandMeta}>Newest first</span>
                </div>
                {httpLogs.length === 0 ? (
                  <div className={s.emptyBox}>
                    Trigger a quote, authorize, or negative probe to inspect live HTTP status codes
                    and debit outcomes.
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
                            {item.debited === null ? "DEBIT UNKNOWN" : item.debited
                              ? "DEBITED"
                              : item.idempotentReplay
                                ? "REPLAY (0 DEBIT)"
                                : "0 DEBIT"}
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
                  <h2 className={s.bandTitle}>6. Latest Loopback JSON Payload</h2>
                  <span className={s.bandMeta}>127.0.0.1:4021</span>
                </div>
                <pre className={`${s.jsonPre} ${s.mono}`} aria-label="Latest JSON response">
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

      <footer className={s.footer}>
        <div>
          <strong>Loopback Simulation Only:</strong> Browser connects only to{" "}
          <span className={s.mono}>{LOOPBACK_BASE_URL}</span>. Zero private keys, zero Testnet/Mainnet
          writes, and zero standard x402 claims.
        </div>
        <div className={s.mono}>
          {props.assetSymbol} SAC {shortAddress(props.assetContractId)} · 7 decimals
        </div>
      </footer>
    </>
  );
}
