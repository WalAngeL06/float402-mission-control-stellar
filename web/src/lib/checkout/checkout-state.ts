export const CHECKOUT_RECOVERY_STORAGE_KEY = "float402.checkout.recovery.v1";

export type CheckoutFormState = {
  datasetId: string;
  amountStroops: string;
  vendorAddress: string;
};

export type QuoteLike = {
  jobId: string;
  invoiceId: string;
  vendorAddress: string;
  vendorAlias: string;
  currency: string;
  decimals: number;
  amountStroops: string;
  requestFingerprint: string;
  datasetId: string;
};

export type ReceiptLike = {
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

export type ServerJobSummary = {
  jobId: string;
  invoiceId: string;
  datasetId: string;
  amountStroops: string;
  vendorAddress: string;
  vendorAlias: string;
  grantId?: string;
  requestFingerprint?: string;
  status: string;
  createdAtUtc: string;
  settledAtUtc: string | null;
  artifactUrl?: string;
  receipt?: ReceiptLike | null;
};

export type RecoveryPhase =
  | "quoted"
  | "ambiguous"
  | "settled_unverified_artifact"
  | "settled";

export type CheckoutRecoveryRecord = {
  sessionId: string;
  job: QuoteLike;
  phase: RecoveryPhase;
  receipt: ReceiptLike | null;
  updatedAtUtc: string;
};

export function isLoopbackBrowserHostname(hostname: string | undefined | null): boolean {
  if (typeof hostname !== "string") return false;
  const h = hostname.trim().toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

/** Default address of the local web UI (`npm run start` in web/), allowed by the loopback-only CORS rule. */
export const DEFAULT_LOCAL_WEB_ORIGIN = "http://127.0.0.1:3000";

/** Returns the page origin only when it is loopback; a hosted origin is never a local run address. */
export function resolveLocalCheckoutOrigin(pageOrigin: string | undefined | null): string {
  if (!pageOrigin) return DEFAULT_LOCAL_WEB_ORIGIN;
  try {
    const url = new URL(pageOrigin);
    return isLoopbackBrowserHostname(url.hostname) ? url.origin : DEFAULT_LOCAL_WEB_ORIGIN;
  } catch {
    return DEFAULT_LOCAL_WEB_ORIGIN;
  }
}

export function doesQuoteMatchForm(
  quote: Pick<QuoteLike, "datasetId" | "amountStroops" | "vendorAddress"> | null | undefined,
  form: CheckoutFormState,
): boolean {
  if (!quote) return false;
  return (
    quote.datasetId === form.datasetId &&
    quote.amountStroops === form.amountStroops.trim() &&
    quote.vendorAddress === form.vendorAddress
  );
}

export function prepareAmbiguousAuthorizeRecord(
  sessionId: string,
  quote: QuoteLike,
  nowIso: string = new Date().toISOString(),
): CheckoutRecoveryRecord {
  return {
    sessionId,
    job: quote,
    phase: "ambiguous",
    receipt: null,
    updatedAtUtc: nowIso,
  };
}

export function markRecordSettled(
  sessionId: string,
  quote: QuoteLike,
  receipt: ReceiptLike,
  artifactDelivered: boolean,
  nowIso: string = new Date().toISOString(),
): CheckoutRecoveryRecord {
  return {
    sessionId,
    job: quote,
    phase: artifactDelivered ? "settled" : "settled_unverified_artifact",
    receipt,
    updatedAtUtc: nowIso,
  };
}

export function parseStoredRecoveryRecord(rawJson: string | null): CheckoutRecoveryRecord | null {
  if (!rawJson || typeof rawJson !== "string") return null;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.sessionId !== "string" || !obj.sessionId) return null;
    if (
      obj.phase !== "quoted" &&
      obj.phase !== "ambiguous" &&
      obj.phase !== "settled_unverified_artifact" &&
      obj.phase !== "settled"
    ) {
      return null;
    }
    const job = obj.job as Record<string, unknown> | undefined;
    if (
      !job ||
      typeof job !== "object" ||
      typeof job.jobId !== "string" ||
      typeof job.invoiceId !== "string" ||
      typeof job.datasetId !== "string" ||
      typeof job.amountStroops !== "string" ||
      !/^\d+$/.test(job.amountStroops) ||
      typeof job.vendorAddress !== "string" ||
      typeof job.requestFingerprint !== "string"
    ) {
      return null;
    }
    const receipt =
      obj.receipt && typeof obj.receipt === "object" && !Array.isArray(obj.receipt)
        ? (obj.receipt as ReceiptLike)
        : null;
    return {
      sessionId: obj.sessionId,
      job: obj.job as QuoteLike,
      phase: obj.phase,
      receipt,
      updatedAtUtc: typeof obj.updatedAtUtc === "string" ? obj.updatedAtUtc : "",
    };
  } catch {
    return null;
  }
}

export type ServerReconcileResult =
  | {
      outcome: "none";
      record: null;
      clearStorage: false;
      activeQuote: null;
      activeReceipt: null;
      needsArtifactFetch: false;
      notice: null;
    }
  | {
      outcome: "session_changed";
      record: null;
      clearStorage: true;
      activeQuote: null;
      activeReceipt: null;
      needsArtifactFetch: false;
      notice: string;
    }
  | {
      outcome: "reconciled_settled";
      record: CheckoutRecoveryRecord;
      clearStorage: false;
      activeQuote: QuoteLike;
      activeReceipt: ReceiptLike;
      needsArtifactFetch: boolean;
      notice: string;
    }
  | {
      outcome: "ambiguous_still_unsettled" | "quoted_ready";
      record: CheckoutRecoveryRecord;
      clearStorage: false;
      activeQuote: QuoteLike;
      activeReceipt: null;
      needsArtifactFetch: false;
      notice: string;
    }
  | {
      outcome: "missing_on_server";
      record: null;
      clearStorage: true;
      activeQuote: null;
      activeReceipt: null;
      needsArtifactFetch: false;
      notice: string;
    };

export function reconcileRecoveryWithServerState({
  saved,
  serverSessionId,
  serverJobs,
  probedJob,
}: {
  saved: CheckoutRecoveryRecord | null;
  serverSessionId: string;
  serverJobs: ServerJobSummary[];
  probedJob?: ServerJobSummary | null;
}): ServerReconcileResult {
  if (!saved) {
    return {
      outcome: "none",
      record: null,
      clearStorage: false,
      activeQuote: null,
      activeReceipt: null,
      needsArtifactFetch: false,
      notice: null,
    };
  }

  if (saved.sessionId !== serverSessionId) {
    return {
      outcome: "session_changed",
      record: null,
      clearStorage: true,
      activeQuote: null,
      activeReceipt: null,
      needsArtifactFetch: false,
      notice: `Previous in-memory session ended (server restarted or session was reset). Saved job ${saved.job.jobId} (invoice ${saved.job.invoiceId.slice(0, 10)}...) is cleared — request a fresh 402 quote to start a new demo run.`,
    };
  }

  const matched =
    (probedJob && probedJob.jobId === saved.job.jobId ? probedJob : undefined) ??
    serverJobs.find((j) => j.jobId === saved.job.jobId);

  if (!matched || matched.invoiceId !== saved.job.invoiceId ||
      (matched.status === "settled" && (matched.receipt?.jobId !== matched.jobId ||
        matched.receipt?.invoiceId !== matched.invoiceId))) {
    return {
      outcome: "missing_on_server",
      record: null,
      clearStorage: true,
      activeQuote: null,
      activeReceipt: null,
      needsArtifactFetch: false,
      notice: `Saved job ${saved.job.jobId} was not found on server; request a fresh 402 quote.`,
    };
  }

  if (matched.status === "settled" && matched.receipt) {
    const needsArtifactFetch = saved.phase !== "settled";
    const reconciledRecord: CheckoutRecoveryRecord = {
      sessionId: serverSessionId,
      job: saved.job,
      phase: saved.phase === "settled_unverified_artifact" ? "settled_unverified_artifact" : "settled",
      receipt: matched.receipt,
      updatedAtUtc: new Date().toISOString(),
    };
    return {
      outcome: "reconciled_settled",
      record: reconciledRecord,
      clearStorage: false,
      activeQuote: saved.job,
      activeReceipt: matched.receipt,
      needsArtifactFetch,
      notice:
        saved.phase === "ambiguous"
          ? `Reconciled same invoice (${saved.job.invoiceId.slice(0, 10)}...): server already settled ${saved.job.jobId} (0 extra debit).`
          : `Restored settled job ${saved.job.jobId} from active server session.`,
    };
  }

  const isAmbiguous = saved.phase === "ambiguous";
  return {
    outcome: isAmbiguous ? "ambiguous_still_unsettled" : "quoted_ready",
    record: {
      ...saved,
      phase: isAmbiguous ? "ambiguous" : "quoted",
      receipt: null,
    },
    clearStorage: false,
    activeQuote: saved.job,
    activeReceipt: null,
    needsArtifactFetch: false,
    notice: isAmbiguous
      ? `Previous authorize response dropped and ${saved.job.jobId} is still unpaid (quoted). Click Reconcile / Retry Same Invoice to submit exact invoice ${saved.job.invoiceId.slice(0, 10)}... without minting a second job.`
      : `Restored unpaid 402 quote ${saved.job.jobId} for same session.`,
  };
}

export type ProbePreconditionResult =
  | { allowed: true; targetQuote: QuoteLike }
  | { allowed: false; reason: string };

export function canRunIdempotentRetry(
  activeQuote: QuoteLike | null,
  activeReceipt: ReceiptLike | null,
  recoveryRecord: CheckoutRecoveryRecord | null,
): ProbePreconditionResult {
  if (recoveryRecord?.phase === "ambiguous") {
    return { allowed: true, targetQuote: recoveryRecord.job };
  }
  if (activeQuote && activeReceipt && activeQuote.jobId === activeReceipt.jobId) {
    return { allowed: true, targetQuote: activeQuote };
  }
  if (recoveryRecord?.job && recoveryRecord.receipt) {
    return { allowed: true, targetQuote: recoveryRecord.job };
  }
  return {
    allowed: false,
    reason:
      "Precondition not met: request and authorize one chart job first (or reconcile an ambiguous authorize). Idempotent Retry never creates or debits a new job.",
  };
}

export function canRunTamperedConflict(
  activeQuote: QuoteLike | null,
  activeReceipt: ReceiptLike | null,
  recoveryRecord: CheckoutRecoveryRecord | null,
): ProbePreconditionResult {
  if (recoveryRecord?.phase === "ambiguous") {
    return {
      allowed: false,
      reason:
        "Ambiguous authorize outcome pending: reconcile or retry the existing invoice first instead of running Tamper Conflict.",
    };
  }
  if (activeQuote && activeReceipt && activeQuote.jobId === activeReceipt.jobId) {
    return { allowed: true, targetQuote: activeQuote };
  }
  if (recoveryRecord?.job && recoveryRecord.receipt) {
    return { allowed: true, targetQuote: recoveryRecord.job };
  }
  return {
    allowed: false,
    reason:
      "Precondition not met: settle at least one chart job first (0.12 USDC), then run Tampered Payload (409 Conflict) with 0 extra debit.",
  };
}
