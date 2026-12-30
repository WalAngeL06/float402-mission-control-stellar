import crypto from "node:crypto";
import fs from "node:fs";
import {
  MAX_I128,
  TESTNET_NETWORK_PASSPHRASE,
  computeAccountingInvariant,
  computeGrantView,
  createSandboxState,
  evaluateOperation,
  formatStroopsToDecimal,
  isValidInvoiceHex,
  isValidStrKey,
  parseDecimalToStroops,
} from "../web/src/lib/sandbox/policy-engine.mjs";
import {
  isSupportedDataset,
  listDatasets,
  renderChartSvg,
} from "./chart-renderer.mjs";

export const DEFAULT_CHART_PRICE_STROOPS = "1200000";
export const SETTLEMENT_MODE = "local_policy_simulation_only";
export const SESSION_PERSISTENCE = "in_memory_ephemeral_session";
export const X402_COMPLIANT = false;

const FORBIDDEN_PROOF_KEYS = Object.freeze([
  "paid",
  "receipt",
  "approvalToken",
  "bypassPolicy",
  "paymentProof",
  "x402Receipt",
  "preauthorized",
]);

function loadJsonRelative(relPath) {
  const url = new URL(relPath, import.meta.url);
  return JSON.parse(fs.readFileSync(url, "utf8"));
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEntityStrKey(value) {
  return isValidStrKey(value, "account") || isValidStrKey(value, "contract");
}

function hasForbiddenProofValue(key, val) {
  if (val === undefined || val === null || val === false) {
    return false;
  }
  if (key === "paid" || key === "bypassPolicy" || key === "preauthorized") {
    if (typeof val === "string") {
      return val.trim().toLowerCase() !== "false" && val.trim() !== "";
    }
    return Boolean(val);
  }
  return true;
}

/**
 * Rejects forged client payment proof fields (paid: true, receipt, approvalToken, bypassPolicy, etc.).
 * @param {unknown} payload
 * @returns {{ forged: boolean; fields: string[] }}
 */
export function detectForgedClientProof(payload) {
  if (!isPlainObject(payload)) {
    return { forged: false, fields: [] };
  }
  const matched = [];
  for (const key of FORBIDDEN_PROOF_KEYS) {
    if (Object.hasOwn(payload, key) && hasForbiddenProofValue(key, payload[key])) {
      matched.push(key);
    }
  }
  for (const nestedKey of ["proof", "payment", "auth"]) {
    const nested = payload[nestedKey];
    if (isPlainObject(nested)) {
      for (const key of FORBIDDEN_PROOF_KEYS) {
        if (Object.hasOwn(nested, key) && hasForbiddenProofValue(key, nested[key])) {
          matched.push(`${nestedKey}.${key}`);
        }
      }
    }
  }
  return { forged: matched.length > 0, fields: matched };
}

function parseStrictPositiveStroops(rawStroops, rawDecimal, defaultStroops) {
  const hasStroops = rawStroops !== undefined;
  const hasDecimal = rawDecimal !== undefined;

  if (!hasStroops && !hasDecimal) {
    return { ok: true, stroops: defaultStroops };
  }

  let fromStroops = null;
  if (hasStroops) {
    if (typeof rawStroops === "bigint") {
      if (rawStroops <= 0n || rawStroops > MAX_I128) {
        return { ok: false, message: "amountStroops must be a positive integer within i128 bounds." };
      }
      fromStroops = rawStroops;
    } else if (typeof rawStroops === "number") {
      if (!Number.isSafeInteger(rawStroops) || rawStroops <= 0) {
        return { ok: false, message: "amountStroops number must be a positive safe integer (no floats)." };
      }
      fromStroops = BigInt(rawStroops);
    } else if (typeof rawStroops === "string") {
      if (!/^\d+$/.test(rawStroops)) {
        return { ok: false, message: "amountStroops string must contain only ASCII digits." };
      }
      const parsed = BigInt(rawStroops);
      if (parsed <= 0n || parsed > MAX_I128) {
        return { ok: false, message: "amountStroops must be greater than zero and <= MAX_I128." };
      }
      fromStroops = parsed;
    } else {
      return { ok: false, message: "amountStroops must be a positive integer string or bigint." };
    }
  }

  let fromDecimal = null;
  if (hasDecimal) {
    try {
      const parsed = parseDecimalToStroops(rawDecimal);
      if (parsed <= 0n) {
        return { ok: false, message: "amount must be strictly greater than zero." };
      }
      fromDecimal = parsed;
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Invalid 7-decimal amount.",
      };
    }
  }

  if (fromStroops !== null && fromDecimal !== null && fromStroops !== fromDecimal) {
    return {
      ok: false,
      message: `amountStroops (${fromStroops}) contradicts amount (${fromDecimal}).`,
    };
  }

  return { ok: true, stroops: (fromStroops ?? fromDecimal).toString() };
}

function computeRequestFingerprint({ jobId, invoiceId, datasetId, amountStroops, vendorAddress, grantId }) {
  const canonical = JSON.stringify([
    jobId,
    invoiceId.toLowerCase(),
    datasetId,
    String(amountStroops),
    vendorAddress,
    grantId,
  ]);
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

function serializeState(state, actors, currentNowSec = state.now, sessionId = null) {
  const effectiveNow = BigInt(currentNowSec);
  const inv = computeAccountingInvariant(state);
  const grantViews = state.grants.map((g) => {
    const view = computeGrantView(state, g, effectiveNow);
    return {
      grantId: view.grantId,
      agent: view.agent,
      vendor: view.vendor,
      capStroops: view.cap.toString(),
      spentStroops: view.spent.toString(),
      remainingStroops: view.remaining.toString(),
      maxPerPaymentStroops: view.maxPerPayment.toString(),
      expiry: view.expiry.toString(),
      revoked: view.revoked,
      computedStatus: view.computedStatus,
      pairApproved: view.pairApproved,
    };
  });

  return {
    verificationLayer: state.verificationLayer,
    networkPassphrase: state.networkPassphrase,
    contractId: state.contractId,
    assetContractId: state.assetContractId,
    owner: state.owner,
    manager: state.manager,
    missionExpiry: state.missionExpiry.toString(),
    now: effectiveNow.toString(),
    currentNowSec: effectiveNow.toString(),
    status: state.status,
    ...(sessionId ? { sessionId } : {}),
    fundedStroops: state.funded.toString(),
    spentStroops: state.spent.toString(),
    unlockedStroops: state.unlocked.toString(),
    activeAllocatedStroops: state.activeAllocated.toString(),
    refundedStroops: state.refunded.toString(),
    grantCount: state.grantCount,
    approvedPairs: state.approvedPairs.map((p) => ({ agent: p.agent, vendor: p.vendor })),
    grants: grantViews,
    paidInvoices: [...state.paidInvoices],
    invariantOk: inv.ok,
    invariant: {
      ok: inv.ok,
      fundedStroops: inv.funded.toString(),
      accountSumStroops: inv.accountSum.toString(),
      liabilityStroops: inv.liability.toString(),
      reason: inv.reason,
    },
    actors,
    settlementMode: SETTLEMENT_MODE,
    x402Compliant: X402_COMPLIANT,
    sessionPersistence: SESSION_PERSISTENCE,
  };
}

function createInitialMissionState(actorsConfig, contractId, clockBaseSec) {
  const nowSec = BigInt(clockBaseSec);
  const grantExpiry = nowSec + 86_400n;
  const missionExpiry = nowSec + 604_800n;
  const { actors } = actorsConfig;

  let state = createSandboxState({
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    contractId,
    assetContractId: actorsConfig.asset.contractId,
    owner: actors.owner.address,
    manager: actors.manager.address,
    missionExpiry,
    now: nowSec,
    currentLedger: 0,
  });

  const setupOps = [
    {
      opId: "init_approve_research",
      action: "approve_pair",
      actorAlias: actors.owner.alias,
      sourceAccount: actors.owner.address,
      agent: actors.research.address,
      vendor: actors.vendor_research.address,
    },
    {
      opId: "init_approve_vision",
      action: "approve_pair",
      actorAlias: actors.owner.alias,
      sourceAccount: actors.owner.address,
      agent: actors.vision.address,
      vendor: actors.vendor_vision.address,
    },
    {
      opId: "init_fund_1_usdc",
      action: "fund",
      actorAlias: actors.owner.alias,
      sourceAccount: actors.owner.address,
      amountStroops: "10000000",
    },
    {
      opId: "init_grant_research",
      action: "grant",
      actorAlias: actors.manager.alias,
      sourceAccount: actors.manager.address,
      grantId: "research",
      agent: actors.research.address,
      vendor: actors.vendor_research.address,
      capStroops: "4000000",
      maxPerPaymentStroops: "2000000",
      expiry: grantExpiry.toString(),
    },
    {
      opId: "init_grant_vision",
      action: "grant",
      actorAlias: actors.manager.alias,
      sourceAccount: actors.manager.address,
      grantId: "vision",
      agent: actors.vision.address,
      vendor: actors.vendor_vision.address,
      capStroops: "3000000",
      maxPerPaymentStroops: "2500000",
      expiry: grantExpiry.toString(),
    },
  ];

  for (const op of setupOps) {
    const decision = evaluateOperation(state, op, { now: nowSec });
    if (!decision.ok) {
      throw new Error(`Failed to initialize active mission (${op.opId}): ${decision.message}`);
    }
    state = decision.state;
  }

  return state;
}

function resolveActorAlias(address, actors) {
  for (const entry of Object.values(actors)) {
    if (entry.address === address) {
      return entry.alias;
    }
  }
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

/**
 * Creates an in-memory policy-backed agent checkout service.
 * Reuses web/src/lib/sandbox/policy-engine.mjs directly (zero duplicated policy rules).
 * @param {{ renderChart?: (datasetId: string, context?: object) => Promise<string> | string; nowFn?: () => number | bigint }} [options]
 */
export function createCheckoutService(options = {}) {
  const actorsConfig = loadJsonRelative("../config/testnet-actors.json");
  const runConfig = loadJsonRelative("../web/src/data/testnet-run.json");
  const contractId = runConfig.contractId;
  const actors = actorsConfig.actors;
  const renderChart = options.renderChart ?? renderChartSvg;
  const nowFn =
    typeof options.nowFn === "function" ? options.nowFn : () => Math.floor(Date.now() / 1000);

  function readRawClockSec() {
    const raw = nowFn();
    if (typeof raw === "bigint") return raw;
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return BigInt(Math.floor(raw));
    }
    throw new Error("nowFn must return a finite integer unix timestamp in seconds.");
  }

  let sessionId = crypto.randomBytes(16).toString("hex");
  let lastObservedFnNow = readRawClockSec();
  let clockOffsetSec = 0n;
  let currentNowSec = lastObservedFnNow;
  let missionState = createInitialMissionState(actorsConfig, contractId, currentNowSec);
  let jobSeq = 0;

  function readMonotonicNow() {
    const observed = readRawClockSec();
    if (observed > lastObservedFnNow) {
      lastObservedFnNow = observed;
    }
    const candidate = lastObservedFnNow + clockOffsetSec;
    if (candidate > currentNowSec) {
      currentNowSec = candidate;
    }
    return currentNowSec;
  }

  /** @type {Map<string, any>} */
  const jobs = new Map();
  /** @type {Map<string, any>} */
  const settledByInvoiceId = new Map();
  /** @type {Map<string, Promise<void>>} */
  const lockChains = new Map();
  /** @type {Array<Record<string, unknown>>} */
  const auditEvents = [];
  let auditSequence = 0;

  async function withLock(key, fn) {
    const prev = lockChains.get(key) ?? Promise.resolve();
    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    lockChains.set(key, chained);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (lockChains.get(key) === chained) {
        lockChains.delete(key);
      }
    }
  }

  async function withLocks(keys, fn) {
    const uniqueSorted = [...new Set(keys)].sort();
    const run = (index) => {
      if (index >= uniqueSorted.length) {
        return fn();
      }
      return withLock(uniqueSorted[index], () => run(index + 1));
    };
    return run(0);
  }

  function recordAudit(event) {
    auditEvents.unshift({
      id: ++auditSequence,
      atUtc: new Date().toISOString(),
      ...event,
    });
    if (auditEvents.length > 50) {
      auditEvents.length = 50;
    }
  }

  function commonMeta() {
    return {
      jobCount: jobs.size,
      sessionId,
      settlementMode: SETTLEMENT_MODE,
      x402Compliant: X402_COMPLIANT,
      sessionPersistence: SESSION_PERSISTENCE,
    };
  }

  function serializeJobSummary(j, includeSettledDetails = false) {
    return {
      jobId: j.jobId,
      invoiceId: j.invoiceId,
      datasetId: j.datasetId,
      amountStroops: j.amountStroops,
      vendorAddress: j.vendorAddress,
      vendorAlias: j.vendorAlias,
      grantId: j.grantId,
      requestFingerprint: j.requestFingerprint,
      status: j.status,
      createdAtUtc: j.createdAtUtc,
      settledAtUtc: j.settledAtUtc ?? null,
      ...(includeSettledDetails && j.status === "settled"
        ? {
            artifactUrl: `/api/jobs/${j.jobId}/artifact.svg`,
            receipt: j.receipt,
          }
        : {}),
    };
  }

  function getHealth() {
    return {
      status: 200,
      body: {
        ok: true,
        service: "float402-agent-checkout-demo",
        loopbackOnly: true,
        defaultPriceStroops: DEFAULT_CHART_PRICE_STROOPS,
        currency: actorsConfig.asset.symbol,
        decimals: actorsConfig.asset.decimals,
        datasets: listDatasets(),
        currentNowSec: readMonotonicNow().toString(),
        ...commonMeta(),
      },
    };
  }

  function getState(recoverJob = null) {
    const nowSec = readMonotonicNow();
    return {
      status: 200,
      body: {
        ok: true,
        defaultPriceStroops: DEFAULT_CHART_PRICE_STROOPS,
        datasets: listDatasets(),
        state: serializeState(missionState, actors, nowSec, sessionId),
        // Look up at most one older job in the same snapshot as the session and balance.
        ...(recoverJob && jobs.has(recoverJob)
          ? { recoveryJob: serializeJobSummary(jobs.get(recoverJob), true) }
          : {}),
        jobs: Array.from(jobs.values())
          .slice(-20)
          .reverse()
          .map((j) => serializeJobSummary(j, true)),
        auditEvents: [...auditEvents],
        ...commonMeta(),
      },
    };
  }

  function getJob(jobId) {
    const nowSec = readMonotonicNow();
    const job = jobs.get(jobId);
    if (!job) {
      return {
        status: 404,
        body: {
          ok: false,
          error: "JOB_NOT_FOUND",
          message: `Unknown jobId "${String(jobId)}".`,
          state: serializeState(missionState, actors, nowSec, sessionId),
          ...commonMeta(),
        },
      };
    }
    return {
      status: 200,
      body: {
        ok: true,
        job: serializeJobSummary(job, true),
        state: serializeState(missionState, actors, nowSec, sessionId),
        ...commonMeta(),
      },
    };
  }

  function createChartQuote(rawBody = {}) {
    readMonotonicNow();
    if (!isPlainObject(rawBody)) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "INVALID_BODY",
          message: "Request body must be a JSON object.",
          debited: false,
          ...commonMeta(),
        },
      };
    }

    const proofCheck = detectForgedClientProof(rawBody);
    if (proofCheck.forged) {
      recordAudit({
        action: "quote_rejected",
        httpStatus: 403,
        code: "FORGED_CLIENT_PAYMENT_PROOF",
        debited: false,
        message: `Rejected forged client proof fields: ${proofCheck.fields.join(", ")}`,
      });
      return {
        status: 403,
        body: {
          ok: false,
          error: "FORGED_CLIENT_PAYMENT_PROOF",
          message: `Client payment proof fields (${proofCheck.fields.join(", ")}) are forbidden and rejected.`,
          debited: false,
          ...commonMeta(),
        },
      };
    }

    const datasetId = rawBody.datasetId === undefined ? "q4-agent-spend" : rawBody.datasetId;
    if (!isSupportedDataset(datasetId)) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "INVALID_DATASET",
          message: `Unknown or malformed datasetId "${String(datasetId)}".`,
          supportedDatasets: listDatasets().map((d) => d.id),
          debited: false,
          ...commonMeta(),
        },
      };
    }

    const amountParsed = parseStrictPositiveStroops(
      rawBody.amountStroops,
      rawBody.amount,
      DEFAULT_CHART_PRICE_STROOPS,
    );
    if (!amountParsed.ok) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "INVALID_AMOUNT",
          message: amountParsed.message,
          debited: false,
          ...commonMeta(),
        },
      };
    }

    if (rawBody.grantId !== undefined && typeof rawBody.grantId !== "string") {
      return {
        status: 400,
        body: { ok: false, error: "INVALID_GRANT_ID", message: "Expected a string grantId.", debited: false, ...commonMeta() },
      };
    }
    const grantId = rawBody.grantId ?? "research";
    const vendorAddress =
      rawBody.vendorAddress === undefined
        ? actors.vendor_research.address
        : rawBody.vendorAddress;
    if (!isEntityStrKey(vendorAddress)) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "INVALID_VENDOR_ADDRESS",
          message: "vendorAddress must be a valid Stellar StrKey.",
          debited: false,
          ...commonMeta(),
        },
      };
    }

    let invoiceId;
    if (rawBody.invoiceId !== undefined) {
      if (!isValidInvoiceHex(rawBody.invoiceId)) {
        return {
          status: 400,
          body: {
            ok: false,
            error: "INVALID_INVOICE_ID",
            message: "invoiceId must be exactly 64 hex characters without 0x prefix.",
            debited: false,
            ...commonMeta(),
          },
        };
      }
      invoiceId = rawBody.invoiceId.toLowerCase();
    } else {
      invoiceId = crypto.randomBytes(32).toString("hex");
    }

    jobSeq += 1;
    const jobId = `job_${String(jobSeq).padStart(4, "0")}_${crypto.randomBytes(4).toString("hex")}`;
    const vendorAlias = resolveActorAlias(vendorAddress, actors);
    const amountStroops = amountParsed.stroops;
    const requestFingerprint = computeRequestFingerprint({
      jobId,
      invoiceId,
      datasetId,
      amountStroops,
      vendorAddress,
      grantId,
    });

    const jobRecord = {
      jobId,
      invoiceId,
      datasetId,
      amountStroops,
      vendorAddress,
      vendorAlias,
      grantId,
      requestFingerprint,
      status: "quoted",
      createdAtUtc: new Date().toISOString(),
      settledAtUtc: null,
      settledFingerprint: null,
      settledParams: null,
      receipt: null,
      svg: null,
    };
    jobs.set(jobId, jobRecord);

    recordAudit({
      action: "quote_402",
      httpStatus: 402,
      jobId,
      invoiceId,
      datasetId,
      amountStroops,
      debited: false,
      message: `Quoted ${formatStroopsToDecimal(BigInt(amountStroops))} USDC for ${datasetId}`,
    });

    return {
      status: 402,
      body: {
        ok: false,
        paymentRequired: true,
        state: serializeState(missionState, actors, currentNowSec, sessionId),
        jobId,
        invoiceId,
        vendorAddress,
        vendorAlias,
        currency: actorsConfig.asset.symbol,
        decimals: actorsConfig.asset.decimals,
        amountStroops,
        requestFingerprint,
        datasetId,
        ...commonMeta(),
      },
    };
  }

  async function authorizeJob(jobId, rawBody = {}) {
    if (!isPlainObject(rawBody) ||
        (rawBody.rejectOnly !== undefined && typeof rawBody.rejectOnly !== "boolean") ||
        ["grantId", "sourceAccount"].some(key => rawBody[key] !== undefined && typeof rawBody[key] !== "string")) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "INVALID_BODY",
          message: "Request body must be a JSON object.",
          debited: false,
          ...commonMeta(),
        },
      };
    }

    const proofCheck = detectForgedClientProof(rawBody);
    if (proofCheck.forged) {
      recordAudit({
        action: "authorize_rejected",
        httpStatus: 403,
        jobId,
        code: "FORGED_CLIENT_PAYMENT_PROOF",
        debited: false,
        message: `Rejected forged client proof fields: ${proofCheck.fields.join(", ")}`,
      });
      return {
        status: 403,
        body: {
          ok: false,
          error: "FORGED_CLIENT_PAYMENT_PROOF",
          message: `Client payment proof fields (${proofCheck.fields.join(", ")}) are forbidden and rejected.`,
          debited: false,
          ...commonMeta(),
        },
      };
    }

    const existingJob = jobs.get(jobId);
    if (!existingJob) {
      return {
        status: 404,
        body: {
          ok: false,
          error: "JOB_NOT_FOUND",
          message: `Unknown jobId "${String(jobId)}".`,
          debited: false,
          ...commonMeta(),
        },
      };
    }

    if (rawBody.datasetId !== undefined && !isSupportedDataset(rawBody.datasetId)) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "INVALID_DATASET",
          message: `Unknown or malformed datasetId "${String(rawBody.datasetId)}".`,
          debited: false,
          ...commonMeta(),
        },
      };
    }

    if (rawBody.amountStroops !== undefined || rawBody.amount !== undefined) {
      const amtCheck = parseStrictPositiveStroops(
        rawBody.amountStroops,
        rawBody.amount,
        existingJob.amountStroops,
      );
      if (!amtCheck.ok) {
        return {
          status: 400,
          body: {
            ok: false,
            error: "INVALID_AMOUNT",
            message: amtCheck.message,
            debited: false,
            ...commonMeta(),
          },
        };
      }
    }

    if (rawBody.invoiceId !== undefined && !isValidInvoiceHex(rawBody.invoiceId)) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "INVALID_INVOICE_ID",
          message: "invoiceId must be exactly 64 hex characters without 0x prefix.",
          debited: false,
          ...commonMeta(),
        },
      };
    }

    if (rawBody.vendorAddress !== undefined && !isEntityStrKey(rawBody.vendorAddress)) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "INVALID_VENDOR_ADDRESS",
          message: "vendorAddress must be a valid Stellar StrKey.",
          debited: false,
          ...commonMeta(),
        },
      };
    }

    const effectiveInvoiceId = (
      rawBody.invoiceId !== undefined ? rawBody.invoiceId : existingJob.invoiceId
    ).toLowerCase();

    const lockKeys = ["policy:global", `job:${jobId}`, `inv:${effectiveInvoiceId}`];
    if (existingJob.invoiceId !== effectiveInvoiceId) {
      lockKeys.push(`inv:${existingJob.invoiceId}`);
    }

    return withLocks(lockKeys, async () => {
      const nowSec = readMonotonicNow();
      const job = jobs.get(jobId);
      if (!job) {
        return {
          status: 404,
          body: {
            ok: false,
            error: "JOB_NOT_FOUND",
            message: `Unknown jobId "${String(jobId)}".`,
            debited: false,
            ...commonMeta(),
          },
        };
      }

      const effectiveDatasetId =
        rawBody.datasetId !== undefined ? rawBody.datasetId : job.datasetId;
      const effectiveAmountStroops =
        rawBody.amountStroops !== undefined || rawBody.amount !== undefined
          ? parseStrictPositiveStroops(rawBody.amountStroops, rawBody.amount, job.amountStroops).stroops
          : job.amountStroops;
      const effectiveVendorAddress =
        rawBody.vendorAddress !== undefined ? rawBody.vendorAddress : job.vendorAddress;
      const effectiveGrantId =
        rawBody.grantId !== undefined ? String(rawBody.grantId) : job.grantId;
      const effectiveSourceAccount =
        rawBody.sourceAccount !== undefined
          ? String(rawBody.sourceAccount)
          : actors.research.address;

      const candidateFingerprint = computeRequestFingerprint({
        jobId: job.jobId,
        invoiceId: effectiveInvoiceId,
        datasetId: effectiveDatasetId,
        amountStroops: effectiveAmountStroops,
        vendorAddress: effectiveVendorAddress,
        grantId: effectiveGrantId,
      });

      if (job.status === "settled") {
        const fingerprintParamMatches =
          rawBody.requestFingerprint === undefined ||
          rawBody.requestFingerprint === job.settledFingerprint;
        const sourceMatches =
          rawBody.sourceAccount === undefined ||
          effectiveSourceAccount === job.settledParams.sourceAccount;

        if (
          fingerprintParamMatches &&
          sourceMatches &&
          candidateFingerprint === job.settledFingerprint
        ) {
          recordAudit({
            action: "authorize_idempotent_replay",
            httpStatus: 200,
            jobId: job.jobId,
            invoiceId: job.invoiceId,
            debited: false,
            message: "Idempotent retry matched settled fingerprint; returned cached receipt & SVG.",
          });
          return {
            status: 200,
            body: {
              ok: true,
              idempotentReplay: true,
              debited: false,
              jobId: job.jobId,
              invoiceId: job.invoiceId,
              requestFingerprint: job.settledFingerprint,
              artifactUrl: `/api/jobs/${job.jobId}/artifact.svg`,
              receipt: job.receipt,
              svg: job.svg,
              state: serializeState(missionState, actors, nowSec, sessionId),
              ...commonMeta(),
            },
          };
        }

        recordAudit({
          action: "authorize_conflict_409",
          httpStatus: 409,
          jobId: job.jobId,
          invoiceId: effectiveInvoiceId,
          debited: false,
          message: "Modified payload rejected against already-settled job (zero debit).",
        });
        return {
          status: 409,
          body: {
            ok: false,
            error: "PAYLOAD_CONFLICT",
            message:
              "Payload or fingerprint does not match the already-settled job/invoice.",
            debited: false,
            jobId: job.jobId,
            invoiceId: effectiveInvoiceId,
            state: serializeState(missionState, actors, nowSec, sessionId),
            ...commonMeta(),
          },
        };
      }

      // B1: Bind first authorization strictly to immutable 402 quote terms
      const mismatchedFields = [];
      if (rawBody.invoiceId !== undefined && effectiveInvoiceId !== job.invoiceId) {
        mismatchedFields.push("invoiceId");
      }
      if (rawBody.datasetId !== undefined && effectiveDatasetId !== job.datasetId) {
        mismatchedFields.push("datasetId");
      }
      if (
        (rawBody.amountStroops !== undefined || rawBody.amount !== undefined) &&
        effectiveAmountStroops !== job.amountStroops
      ) {
        mismatchedFields.push("amountStroops");
      }
      if (rawBody.vendorAddress !== undefined && effectiveVendorAddress !== job.vendorAddress) {
        mismatchedFields.push("vendorAddress");
      }
      if (rawBody.grantId !== undefined && effectiveGrantId !== job.grantId) {
        mismatchedFields.push("grantId");
      }
      if (
        mismatchedFields.length > 0 ||
        candidateFingerprint !== job.requestFingerprint ||
        (rawBody.requestFingerprint !== undefined &&
          rawBody.requestFingerprint !== job.requestFingerprint)
      ) {
        recordAudit({
          action: "authorize_quote_mismatch_409",
          httpStatus: 409,
          jobId: job.jobId,
          invoiceId: job.invoiceId,
          debited: false,
          message: `First authorize altered immutable 402 quote terms (${mismatchedFields.join(", ") || "requestFingerprint"}).`,
        });
        return {
          status: 409,
          body: {
            ok: false,
            error: "QUOTE_MISMATCH",
            message: `Authorize parameters (${mismatchedFields.join(", ") || "requestFingerprint"}) must match the immutable 402 quote. Request a new 402 quote to change terms.`,
            debited: false,
            jobId: job.jobId,
            invoiceId: job.invoiceId,
            state: serializeState(missionState, actors, nowSec, sessionId),
            ...commonMeta(),
          },
        };
      }

      // B2: Evaluate using monotonic clock nowSec (not frozen missionState.now)
      const effectiveAgentAlias = resolveActorAlias(effectiveSourceAccount, actors);
      const payOp = {
        opId: `checkout_pay_${job.jobId}`,
        action: "pay",
        actorAlias: effectiveAgentAlias,
        sourceAccount: effectiveSourceAccount,
        grantId: effectiveGrantId,
        vendor: effectiveVendorAddress,
        invoiceId: effectiveInvoiceId,
        amountStroops: effectiveAmountStroops,
      };

      const decision = evaluateOperation(missionState, payOp, { now: nowSec });
      if (!decision.ok) {
        const isInvoiceConflict =
          decision.errorKind === "contract_rule" && decision.contractError?.code === 16;
        const settledOwner = settledByInvoiceId.get(effectiveInvoiceId);
        const httpStatus = isInvoiceConflict || settledOwner ? 409 : 403;

        recordAudit({
          action: "authorize_policy_rejected",
          httpStatus,
          jobId: job.jobId,
          invoiceId: effectiveInvoiceId,
          code: decision.contractError
            ? `#${decision.contractError.code} ${decision.contractError.name}`
            : decision.localErrorCode,
          debited: false,
          message: decision.message,
        });

        return {
          status: httpStatus,
          body: {
            ok: false,
            error: decision.contractError
              ? decision.contractError.name
              : (decision.localErrorCode ?? "POLICY_REJECTED"),
            errorKind: decision.errorKind,
            localErrorCode: decision.localErrorCode,
            contractError: decision.contractError,
            message: decision.message,
            debited: false,
            jobId: job.jobId,
            invoiceId: effectiveInvoiceId,
            state: serializeState(missionState, actors, nowSec, sessionId),
            ...commonMeta(),
          },
        };
      }

      // A negative demo must never settle if the policy changed in another tab.
      if (rawBody.rejectOnly === true) {
        return {
          status: 409,
          body: {
            ok: false, debited: false, error: "PROBE_WOULD_SETTLE",
            message: "Policy now permits payment. Probe stopped without settlement.",
            state: serializeState(missionState, actors, nowSec, sessionId),
            ...commonMeta(),
          },
        };
      }

      // TWO-PHASE ATOMIC COMMIT:
      // Phase 1.5: Render SVG BEFORE committing the ledger debit!
      const vendorAlias = resolveActorAlias(effectiveVendorAddress, actors);
      let renderedSvg;
      try {
        renderedSvg = await renderChart(effectiveDatasetId, {
          jobId: job.jobId,
          invoiceId: effectiveInvoiceId,
          amountStroops: effectiveAmountStroops,
          vendorAlias,
          currency: actorsConfig.asset.symbol,
        });
        if (typeof renderedSvg !== "string" || !renderedSvg.includes("<svg")) {
          throw new Error("Chart renderer did not produce valid SVG markup.");
        }
      } catch (err) {
        recordAudit({
          action: "authorize_render_failed",
          httpStatus: 500,
          jobId: job.jobId,
          invoiceId: effectiveInvoiceId,
          debited: false,
          message:
            err instanceof Error
              ? `SVG render failed before commit: ${err.message}`
              : "SVG render failed before commit.",
        });
        return {
          status: 500,
          body: {
            ok: false,
            error: "CHART_RENDER_FAILED",
            message:
              err instanceof Error
                ? `Chart generation failed before debit commit: ${err.message}`
                : "Chart generation failed before debit commit.",
            debited: false,
            ledgerStateUnchanged: true,
            jobId: job.jobId,
            invoiceId: effectiveInvoiceId,
            state: serializeState(missionState, actors, nowSec, sessionId),
            ...commonMeta(),
          },
        };
      }

      // Phase 2: Commit state transition and settled artifact atomically.
      missionState = decision.state;
      const settledAtUtc = new Date().toISOString();
      const receipt = {
        receiptId: `rcpt_${job.jobId}`,
        jobId: job.jobId,
        invoiceId: effectiveInvoiceId,
        grantId: effectiveGrantId,
        agentAddress: effectiveSourceAccount,
        agentAlias: effectiveAgentAlias,
        vendorAddress: effectiveVendorAddress,
        vendorAlias,
        datasetId: effectiveDatasetId,
        currency: actorsConfig.asset.symbol,
        decimals: actorsConfig.asset.decimals,
        amountStroops: effectiveAmountStroops,
        amountFormatted: formatStroopsToDecimal(BigInt(effectiveAmountStroops)),
        requestFingerprint: candidateFingerprint,
        settledAtUtc,
        verificationLayer: decision.verificationLayer,
        ...commonMeta(),
      };

      job.status = "settled";
      job.datasetId = effectiveDatasetId;
      job.amountStroops = effectiveAmountStroops;
      job.vendorAddress = effectiveVendorAddress;
      job.vendorAlias = vendorAlias;
      job.grantId = effectiveGrantId;
      job.invoiceId = effectiveInvoiceId;
      job.settledAtUtc = settledAtUtc;
      job.settledFingerprint = candidateFingerprint;
      job.settledParams = {
        datasetId: effectiveDatasetId,
        amountStroops: effectiveAmountStroops,
        vendorAddress: effectiveVendorAddress,
        grantId: effectiveGrantId,
        sourceAccount: effectiveSourceAccount,
      };
      job.receipt = receipt;
      job.svg = renderedSvg;
      settledByInvoiceId.set(effectiveInvoiceId, job);

      recordAudit({
        action: "authorize_settled",
        httpStatus: 200,
        jobId: job.jobId,
        invoiceId: effectiveInvoiceId,
        amountStroops: effectiveAmountStroops,
        debited: true,
        message: `Authorized ${receipt.amountFormatted} USDC and rendered ${effectiveDatasetId} SVG.`,
      });

      return {
        status: 200,
        body: {
          ok: true,
          idempotentReplay: false,
          debited: true,
          jobId: job.jobId,
          invoiceId: effectiveInvoiceId,
          requestFingerprint: candidateFingerprint,
          artifactUrl: `/api/jobs/${job.jobId}/artifact.svg`,
          receipt,
          svg: renderedSvg,
          state: serializeState(missionState, actors, nowSec, sessionId),
          ...commonMeta(),
        },
      };
    });
  }

  function getJobArtifact(jobId) {
    const job = jobs.get(jobId);
    if (!job) {
      return {
        status: 404,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          ok: false,
          error: "JOB_NOT_FOUND",
          message: `Unknown jobId "${String(jobId)}".`,
          ...commonMeta(),
        }),
      };
    }
    if (job.status !== "settled" || !job.svg) {
      return {
        status: 402,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          ok: false,
          paymentRequired: true,
          error: "PAYMENT_REQUIRED",
          message: "Job must be authorized via policy engine before fetching SVG artifact.",
          jobId: job.jobId,
          ...commonMeta(),
        }),
      };
    }
    return {
      status: 200,
      contentType: "image/svg+xml; charset=utf-8",
      csp: "default-src 'none'; style-src 'unsafe-inline'",
      body: job.svg,
    };
  }

  async function revokeGrant(rawBody = {}) {
    if (!isPlainObject(rawBody)) {
      return {
        status: 400,
        body: { ok: false, error: "INVALID_BODY", message: "Expected JSON object.", ...commonMeta() },
      };
    }
    const grantId = rawBody.grantId === undefined ? "research" : String(rawBody.grantId);
    return withLock("policy:global", async () => {
      const nowSec = readMonotonicNow();
      const decision = evaluateOperation(
        missionState,
        {
          opId: `policy_revoke_${Date.now()}`,
          action: "revoke",
          actorAlias: actors.owner.alias,
          sourceAccount: actors.owner.address,
          grantId,
        },
        { now: nowSec },
      );
      if (!decision.ok) {
        return {
          status: 409,
          body: {
            ok: false,
            error: decision.contractError?.name ?? decision.localErrorCode ?? "REVOKE_REJECTED",
            contractError: decision.contractError,
            localErrorCode: decision.localErrorCode,
            message: decision.message,
            state: serializeState(missionState, actors, nowSec, sessionId),
            ...commonMeta(),
          },
        };
      }
      missionState = decision.state;
      recordAudit({
        action: "policy_revoke_grant",
        httpStatus: 200,
        code: grantId,
        debited: false,
        message: decision.message,
      });
      return {
        status: 200,
        body: {
          ok: true,
          message: decision.message,
          state: serializeState(missionState, actors, nowSec, sessionId),
          ...commonMeta(),
        },
      };
    });
  }

  async function revokePair(rawBody = {}) {
    if (!isPlainObject(rawBody)) {
      return {
        status: 400,
        body: { ok: false, error: "INVALID_BODY", message: "Expected JSON object.", ...commonMeta() },
      };
    }
    const agent = rawBody.agent === undefined ? actors.research.address : rawBody.agent;
    const vendor = rawBody.vendor === undefined ? actors.vendor_research.address : rawBody.vendor;
    return withLock("policy:global", async () => {
      const nowSec = readMonotonicNow();
      const decision = evaluateOperation(
        missionState,
        {
          opId: `policy_revoke_pair_${Date.now()}`,
          action: "revoke_pair",
          actorAlias: actors.owner.alias,
          sourceAccount: actors.owner.address,
          agent,
          vendor,
        },
        { now: nowSec },
      );
      if (!decision.ok) {
        return {
          status: 409,
          body: {
            ok: false,
            error: decision.contractError?.name ?? decision.localErrorCode ?? "REVOKE_PAIR_REJECTED",
            contractError: decision.contractError,
            localErrorCode: decision.localErrorCode,
            message: decision.message,
            state: serializeState(missionState, actors, nowSec, sessionId),
            ...commonMeta(),
          },
        };
      }
      missionState = decision.state;
      recordAudit({
        action: "policy_revoke_pair",
        httpStatus: 200,
        debited: false,
        message: decision.message,
      });
      return {
        status: 200,
        body: {
          ok: true,
          message: decision.message,
          state: serializeState(missionState, actors, nowSec, sessionId),
          ...commonMeta(),
        },
      };
    });
  }

  async function advanceClock(rawBody = {}) {
    if (!isPlainObject(rawBody)) {
      return {
        status: 400,
        body: { ok: false, error: "INVALID_BODY", message: "Expected JSON object.", ...commonMeta() },
      };
    }
    const rawSecs = rawBody.seconds;
    let delta = null;
    if (typeof rawSecs === "number" && Number.isSafeInteger(rawSecs) && rawSecs > 0) {
      delta = BigInt(rawSecs);
    } else if (typeof rawSecs === "string" && /^\d+$/.test(rawSecs) && BigInt(rawSecs) > 0n) {
      delta = BigInt(rawSecs);
    }
    if (delta === null || delta > 315_360_000n) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "LOCAL_INVALID_TIMESTAMP",
          message: "seconds must be a strictly positive integer (1..315360000).",
          debited: false,
          ...commonMeta(),
        },
      };
    }
    return withLock("policy:global", async () => {
      clockOffsetSec += delta;
      const nowSec = readMonotonicNow();
      recordAudit({
        action: "policy_advance_clock",
        httpStatus: 200,
        debited: false,
        message: `Advanced monotonic checkout simulation clock by +${delta}s to ${nowSec}.`,
      });
      return {
        status: 200,
        body: {
          ok: true,
          currentNowSec: nowSec.toString(),
          state: serializeState(missionState, actors, nowSec, sessionId),
          ...commonMeta(),
        },
      };
    });
  }

  async function resetSession() {
    return withLock("policy:global", async () => {
      sessionId = crypto.randomBytes(16).toString("hex");
      clockOffsetSec = 0n;
      lastObservedFnNow = readRawClockSec();
      currentNowSec = lastObservedFnNow;
      missionState = createInitialMissionState(actorsConfig, contractId, currentNowSec);
      jobs.clear();
      settledByInvoiceId.clear();
      auditEvents.length = 0;
      auditSequence = 0;
      recordAudit({
        action: "policy_reset",
        httpStatus: 200,
        debited: false,
        message: "Reset ephemeral in-memory session to 1.00 USDC Active Mission.",
      });
      return {
        status: 200,
        body: {
          ok: true,
          message: "Ephemeral session reset to initial Active Mission state.",
          state: serializeState(missionState, actors, currentNowSec, sessionId),
          ...commonMeta(),
        },
      };
    });
  }

  return {
    getHealth,
    getState,
    getJob,
    createChartQuote,
    authorizeJob,
    getJobArtifact,
    revokeGrant,
    revokePair,
    advanceClock,
    resetSession,
  };
}
