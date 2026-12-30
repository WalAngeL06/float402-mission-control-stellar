import rawRun from "../../data/testnet-run.json" with { type: "json" };
import rawSnapshot from "../../data/verified-rpc-snapshot.json" with { type: "json" };
import {
  checkAccountingInvariant,
  isStellarAccount,
  isStellarContract,
  isStellarTxHash,
  parseStrictNonNegativeBigInt,
  stroopsToDecimal,
} from "./format.ts";

export type ActorKey =
  | "owner"
  | "manager"
  | "research"
  | "vision"
  | "vendor_research"
  | "vendor_vision";

export type ActorInfo = {
  alias: string;
  address: string;
  role: string;
};

export type ApprovedPairRecord = {
  agent: string;
  vendor: string;
};

export type ConfirmedTxRecord = {
  stage: string;
  action: string;
  label: string;
  actor: string;
  grantId?: string;
  vendor?: string;
  invoiceId?: string;
  txHash: string;
  amountStroops: string | null;
  status: string;
  ledger: number;
  createdAt: string;
};

export type RejectionKind = "contract_simulation" | "missing_owner_signature";

export type RejectedSimulationRecord = {
  stage: string;
  action: string;
  label: string;
  actor: string;
  grantId: string | null;
  vendor: string | null;
  invoiceId: string | null;
  attemptedAmountStroops: string | null;
  status: "Rejected during simulation";
  txHash: null;
  rejectionKind: RejectionKind;
  evidenceNature?: "historical_cli_log";
  errorCode: string;
  rawError: string;
  historicalCommand: string;
  closedContractNote: string;
};

export type PostCloseUnsignedProbe = {
  action: string;
  label: string;
  evidenceNature: "dated_simulation_log";
  actor: string;
  contractId: string;
  rpcUrl: string;
  networkPassphrase: string;
  capturedAtUtc: string;
  ledger: number;
  status: "Rejected during simulation";
  txHash: null;
  errorCode: string;
  rawError: string;
  unsignedCommand: string;
};

export type ContractGrantView = {
  grant_id: string;
  agent: string;
  vendor: string;
  cap: string;
  spent: string;
  remaining: string;
  max_per_payment: string;
  expiry: string;
  revoked: boolean;
  computed_status: number;
  pair_approved: boolean;
};

export type ContractStatusView = {
  owner: string;
  manager: string;
  asset: string;
  mission_expiry: string;
  status: number;
  funded: string;
  spent: string;
  unlocked: string;
  active_allocated: string;
  refunded: string;
  grant_count: number;
  actual_token_balance: string;
  untracked_surplus: string;
  expired: boolean;
};

export type SacBalancesView = {
  vault: string;
  owner: string;
  vendor_research: string;
  vendor_vision: string;
};

export type DataState =
  | "live-verified"
  | "cached-verified"
  | "verification-failed"
  | "snapshot-fallback";

export type LedgerRange = {
  min: number;
  max: number;
};

export type LiveMissionPayload = {
  ok: boolean;
  transportOk: boolean;
  verified: boolean;
  dataState: DataState;
  verificationErrors: string[];
  source: "live-rpc" | "verified-snapshot";
  observedAtUtc: string;
  cached: boolean;
  cacheAgeMs: number;
  upstreamCallsThisRequest: number;
  latestLedger: number;
  ledgerRange: LedgerRange | null;
  atomicLedgerRead: boolean | null;
  protocolVersion: number;
  networkPassphrase: string;
  contractId: string;
  onChainWasmHash: string;
  wasmByteLength: number;
  wasmHashMatches: boolean;
  assetContractId: string;
  assetSymbol: string;
  contractStatus: ContractStatusView | null;
  grants: ContractGrantView[] | null;
  approvedPairs: ApprovedPairRecord[] | null;
  sacBalancesStroops: SacBalancesView | null;
  sacBalanceDeltasStroops: SacBalancesView | null;
  invariantOk: boolean;
  invariantLabel: string;
  error?: string;
};

export type ExpectedAccounting = {
  fundedStroops: string;
  researchCapStroops: string;
  visionCapStroops: string;
  initialReserveStroops: string;
  researchSpentStroops: string;
  visionSpentStroops: string;
  totalSpentStroops: string;
  refundedStroops: string;
  vaultFinalBalanceStroops: string;
};

export type HistoricalTransferRecord = {
  stage: string;
  action: string;
  txHash: string;
  ledger: number;
  assetContractId: string;
  from: string;
  to: string;
  sep11Asset?: string;
  amountStroops: string;
};

export type GrantPartitionContext = {
  missionStatus?: number;
  missionExpired?: boolean;
  nowSec?: bigint | number | string | null;
};

export type GrantRemainingPartition = {
  spendable: bigint;
  pausedReserved: bigint;
  expiredReserved: bigint;
  closedReclaimed: bigint;
  unknownTimeReserved: bigint;
  revokedRemaining: bigint;
  totalRemaining: bigint;
  spendableGrantIds: string[];
  pausedGrantIds: string[];
  nonSpendableReasons: string[];
};

export type StageNumber = 1 | 2 | 3 | 4 | 5;

export type StageGrantSnapshot = {
  grantId: "research" | "vision";
  agentAlias: string;
  vendorAlias: string;
  vendorName: string;
  cap: bigint;
  maxPerTx: bigint;
  spent: bigint;
  remaining: bigint;
  statusLabel: string;
  pairApproved: boolean;
  tone: "active" | "blocked" | "closed";
};

export type StageTimelineSnapshot = {
  stage: StageNumber;
  title: string;
  subtitle: string;
  narrative: string;
  missionStatusLabel: "ACTIVE" | "CLOSED";
  funded: bigint;
  unlocked: bigint;
  activeAllocated: bigint;
  spent: bigint;
  refunded: bigint;
  vaultBalance: bigint;
  research: StageGrantSnapshot;
  vision: StageGrantSnapshot;
  highlightAction: string;
  txHashes: string[];
  blockedAlerts: string[];
};

export type StaticEvidenceBundle = {
  project: string;
  version: string;
  hackathon: string;
  network: string;
  networkPassphrase: string;
  rpcUrl: string;
  explorerBase: string;
  contractId: string;
  wasmHash: string;
  wasmByteLength: number;
  previousV1Reference: {
    gitTag: string;
    commit: string;
    contractId: string;
    wasmHash: string;
  };
  missionExpiry: number;
  grantExpiry: number;
  asset: {
    symbol: string;
    code: string;
    issuer: string;
    contractId: string;
    decimals: number;
    stroopsPerUnit: string;
  };
  actors: Record<ActorKey, ActorInfo>;
  preDemoSacBalancesStroops: SacBalancesView;
  expectedAccounting: ExpectedAccounting;
  historicalTransferDeltasStroops: SacBalancesView;
  historicalTransferTotalStroops: string;
  historicalTransfers?: HistoricalTransferRecord[];
  confirmedTxs: ConfirmedTxRecord[];
  rejectedSimulations: RejectedSimulationRecord[];
  postCloseUnsignedProbes: PostCloseUnsignedProbe[];
  initialSnapshot: LiveMissionPayload;
};

export type ParseResult<T> =
  | { ok: true; value: T; errors: [] }
  | { ok: false; value: null; errors: string[] };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseStrictSafeEnum(
  v: unknown,
  allowed: readonly number[],
  fieldName: string,
  errors: string[],
): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || !allowed.includes(v)) {
    errors.push(`Invalid ${fieldName}: expected one of [${allowed.join(", ")}], got ${String(v)}`);
    return -1;
  }
  return v;
}

function parseBigIntString(v: unknown, fieldName: string, errors: string[]): string {
  try {
    return parseStrictNonNegativeBigInt(v, fieldName).toString();
  } catch (err) {
    errors.push(err instanceof Error ? err.message : `Invalid ${fieldName}`);
    return "";
  }
}

function parseSignedIntString(v: unknown, fieldName: string, errors: string[]): string {
  if (typeof v === "string" && /^-?\d+$/.test(v)) {
    return BigInt(v).toString();
  }
  if (typeof v === "bigint") {
    return v.toString();
  }
  if (typeof v === "number" && Number.isSafeInteger(v)) {
    return String(v);
  }
  errors.push(`Invalid signed integer ${fieldName}: ${String(v)}`);
  return "";
}

/** Strictly parses and validates ContractStatusView without defaulting missing fields to "0". */
export function parseContractStatus(raw: unknown): ParseResult<ContractStatusView> {
  if (!isRecord(raw)) {
    return { ok: false, value: null, errors: ["contractStatus must be an object"] };
  }
  const errors: string[] = [];

  const owner = isStellarAccount(raw.owner) ? raw.owner : "";
  if (!owner) errors.push(`Invalid contractStatus.owner: ${String(raw.owner)}`);

  const manager = isStellarAccount(raw.manager) ? raw.manager : "";
  if (!manager) errors.push(`Invalid contractStatus.manager: ${String(raw.manager)}`);

  const asset = isStellarContract(raw.asset) ? raw.asset : "";
  if (!asset) errors.push(`Invalid contractStatus.asset: ${String(raw.asset)}`);

  const mission_expiry = parseBigIntString(
    raw.mission_expiry,
    "contractStatus.mission_expiry",
    errors,
  );
  const status = parseStrictSafeEnum(raw.status, [0, 1, 2], "contractStatus.status", errors);
  const funded = parseBigIntString(raw.funded, "contractStatus.funded", errors);
  const spent = parseBigIntString(raw.spent, "contractStatus.spent", errors);
  const unlocked = parseBigIntString(raw.unlocked, "contractStatus.unlocked", errors);
  const active_allocated = parseBigIntString(
    raw.active_allocated,
    "contractStatus.active_allocated",
    errors,
  );
  const refunded = parseBigIntString(raw.refunded, "contractStatus.refunded", errors);
  const actual_token_balance = parseBigIntString(
    raw.actual_token_balance,
    "contractStatus.actual_token_balance",
    errors,
  );
  const untracked_surplus = parseBigIntString(
    raw.untracked_surplus,
    "contractStatus.untracked_surplus",
    errors,
  );

  let grant_count = -1;
  if (
    typeof raw.grant_count !== "number" ||
    !Number.isSafeInteger(raw.grant_count) ||
    raw.grant_count < 0
  ) {
    errors.push(`Invalid contractStatus.grant_count: ${String(raw.grant_count)}`);
  } else {
    grant_count = raw.grant_count;
  }

  if (typeof raw.expired !== "boolean") {
    errors.push(`Invalid contractStatus.expired: ${String(raw.expired)}`);
  }

  if (errors.length > 0) {
    return { ok: false, value: null, errors };
  }

  return {
    ok: true,
    errors: [],
    value: {
      owner,
      manager,
      asset,
      mission_expiry,
      status,
      funded,
      spent,
      unlocked,
      active_allocated,
      refunded,
      grant_count,
      actual_token_balance,
      untracked_surplus,
      expired: raw.expired as boolean,
    },
  };
}

/** Strictly parses ContractGrantView[] without defaulting missing/malformed fields. */
export function parseGrants(rawList: unknown): ParseResult<ContractGrantView[]> {
  if (!Array.isArray(rawList)) {
    return { ok: false, value: null, errors: ["grants must be an array"] };
  }
  const errors: string[] = [];
  const parsed: ContractGrantView[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!isRecord(item)) {
      errors.push(`grants[${i}] must be an object`);
      continue;
    }

    const grant_id = typeof item.grant_id === "string" ? item.grant_id : "";
    if (!grant_id) {
      errors.push(`Invalid grants[${i}].grant_id: ${String(item.grant_id)}`);
    } else if (seenIds.has(grant_id)) {
      errors.push(`Duplicate grant_id: ${grant_id}`);
    } else {
      seenIds.add(grant_id);
    }

    const agent = isStellarAccount(item.agent) ? item.agent : "";
    if (!agent) errors.push(`Invalid grants[${i}].agent: ${String(item.agent)}`);

    const vendor = isStellarAccount(item.vendor) ? item.vendor : "";
    if (!vendor) errors.push(`Invalid grants[${i}].vendor: ${String(item.vendor)}`);

    const cap = parseBigIntString(item.cap, `grants[${i}].cap`, errors);
    const spent = parseBigIntString(item.spent, `grants[${i}].spent`, errors);
    const remaining = parseBigIntString(item.remaining, `grants[${i}].remaining`, errors);
    const max_per_payment = parseBigIntString(
      item.max_per_payment,
      `grants[${i}].max_per_payment`,
      errors,
    );
    const expiry = parseBigIntString(item.expiry, `grants[${i}].expiry`, errors);

    if (typeof item.revoked !== "boolean") {
      errors.push(`Invalid grants[${i}].revoked: ${String(item.revoked)}`);
    }
    const computed_status = parseStrictSafeEnum(
      item.computed_status,
      [0, 1, 2, 3],
      `grants[${i}].computed_status`,
      errors,
    );
    if (typeof item.pair_approved !== "boolean") {
      errors.push(`Invalid grants[${i}].pair_approved: ${String(item.pair_approved)}`);
    }

    if (errors.length === 0) {
      parsed.push({
        grant_id,
        agent,
        vendor,
        cap,
        spent,
        remaining,
        max_per_payment,
        expiry,
        revoked: item.revoked as boolean,
        computed_status,
        pair_approved: item.pair_approved as boolean,
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, value: null, errors };
  }
  return { ok: true, value: parsed, errors: [] };
}

/** Strictly parses ApprovedPairRecord[] without coercing missing fields. */
export function parseApprovedPairs(rawList: unknown): ParseResult<ApprovedPairRecord[]> {
  if (!Array.isArray(rawList)) {
    return { ok: false, value: null, errors: ["approvedPairs must be an array"] };
  }
  const errors: string[] = [];
  const parsed: ApprovedPairRecord[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!isRecord(item)) {
      errors.push(`approvedPairs[${i}] must be an object`);
      continue;
    }
    const agent = isStellarAccount(item.agent) ? item.agent : "";
    const vendor = isStellarAccount(item.vendor) ? item.vendor : "";
    if (!agent) errors.push(`Invalid approvedPairs[${i}].agent: ${String(item.agent)}`);
    if (!vendor) errors.push(`Invalid approvedPairs[${i}].vendor: ${String(item.vendor)}`);
    if (agent && vendor) {
      parsed.push({ agent, vendor });
    }
  }
  if (errors.length > 0) {
    return { ok: false, value: null, errors };
  }
  return { ok: true, value: parsed, errors: [] };
}

/** Strictly parses SAC balances without defaulting missing/malformed entries to "0". */
export function parseSacBalances(raw: Record<keyof SacBalancesView, unknown>): ParseResult<SacBalancesView> {
  const errors: string[] = [];
  const vault = parseBigIntString(raw.vault, "sacBalancesStroops.vault", errors);
  const owner = parseBigIntString(raw.owner, "sacBalancesStroops.owner", errors);
  const vendor_research = parseBigIntString(
    raw.vendor_research,
    "sacBalancesStroops.vendor_research",
    errors,
  );
  const vendor_vision = parseBigIntString(
    raw.vendor_vision,
    "sacBalancesStroops.vendor_vision",
    errors,
  );
  if (errors.length > 0) {
    return { ok: false, value: null, errors };
  }
  return {
    ok: true,
    errors: [],
    value: { vault, owner, vendor_research, vendor_vision },
  };
}

/**
 * Derives consistent mission/expiry/time context for partitionGrantRemainingStroops
 * so /panel and CFO Receipt always perform the exact same classification.
 */
export function derivePartitionContextFromLivePayload(
  live: Pick<LiveMissionPayload, "dataState" | "verified" | "observedAtUtc" | "contractStatus">,
): GrantPartitionContext {
  const cs = live.contractStatus;
  let nowSec: bigint | null = null;
  if (
    (live.dataState === "live-verified" || live.dataState === "cached-verified") &&
    live.verified === true
  ) {
    const parsedMs = Date.parse(live.observedAtUtc);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      nowSec = BigInt(Math.floor(parsedMs / 1000));
    }
  }
  return {
    missionStatus: cs?.status,
    missionExpired: cs?.expired,
    nowSec,
  };
}

/**
 * Separates genuinely spendable active grant remaining balances from paused,
 * expired, revoked, closed-reclaimed, exhausted, or unknown-time balances.
 */
export function partitionGrantRemainingStroops(
  grants: ReadonlyArray<
    Pick<ContractGrantView, "grant_id" | "remaining" | "revoked" | "pair_approved"> & {
      computed_status?: number;
      expiry?: string;
    }
  >,
  context?: GrantPartitionContext,
): GrantRemainingPartition {
  if (!Array.isArray(grants)) {
    throw new Error("grants must be an array");
  }
  let nowBig: bigint | null | undefined = undefined;
  if (context && context.nowSec !== undefined) {
    if (context.nowSec === null) {
      nowBig = null;
    } else {
      nowBig = parseStrictNonNegativeBigInt(context.nowSec, "partitionContext.nowSec");
    }
  }

  let spendable = 0n;
  let pausedReserved = 0n;
  let expiredReserved = 0n;
  let closedReclaimed = 0n;
  let unknownTimeReserved = 0n;
  let revokedRemaining = 0n;
  let totalRemaining = 0n;
  const spendableGrantIds: string[] = [];
  const pausedGrantIds: string[] = [];
  const nonSpendableReasons: string[] = [];

  for (let i = 0; i < grants.length; i++) {
    const g = grants[i];
    if (!isRecord(g)) {
      throw new Error(`grants[${i}] must be an object`);
    }
    if (typeof g.grant_id !== "string" || !g.grant_id) {
      throw new Error(`Invalid grants[${i}].grant_id`);
    }
    if (typeof g.revoked !== "boolean") {
      throw new Error(`Invalid grants[${i}].revoked`);
    }
    if (typeof g.pair_approved !== "boolean") {
      throw new Error(`Invalid grants[${i}].pair_approved`);
    }
    const rem = parseStrictNonNegativeBigInt(g.remaining, `grants[${i}].remaining`);
    const expiryBig =
      g.expiry !== undefined
        ? parseStrictNonNegativeBigInt(g.expiry, `grants[${i}].expiry`)
        : null;
    totalRemaining += rem;
    if (rem === 0n) {
      continue;
    }

    if (g.revoked) {
      revokedRemaining += rem;
      nonSpendableReasons.push(`${g.grant_id}: revoked`);
      continue;
    }
    if (context?.missionStatus === 2) {
      closedReclaimed += rem;
      nonSpendableReasons.push(`${g.grant_id}: mission closed`);
      continue;
    }
    if (context?.missionExpired === true) {
      expiredReserved += rem;
      nonSpendableReasons.push(`${g.grant_id}: mission expired`);
      continue;
    }
    if (typeof g.computed_status === "number") {
      if (g.computed_status === 2) {
        expiredReserved += rem;
        nonSpendableReasons.push(`${g.grant_id}: computed_status EXPIRED`);
        continue;
      }
      if (g.computed_status === 1) {
        revokedRemaining += rem;
        nonSpendableReasons.push(`${g.grant_id}: computed_status REVOKED`);
        continue;
      }
      if (g.computed_status === 3) {
        nonSpendableReasons.push(`${g.grant_id}: computed_status EXHAUSTED`);
        continue;
      }
      if (g.computed_status !== 0) {
        unknownTimeReserved += rem;
        nonSpendableReasons.push(`${g.grant_id}: unknown status`);
        continue;
      }
    }
    if (expiryBig !== null && nowBig !== undefined && nowBig !== null && expiryBig <= nowBig) {
      expiredReserved += rem;
      nonSpendableReasons.push(`${g.grant_id}: grant expiry <= now`);
      continue;
    }
    if (!g.pair_approved) {
      pausedReserved += rem;
      pausedGrantIds.push(g.grant_id);
      nonSpendableReasons.push(`${g.grant_id}: pair paused`);
      continue;
    }
    if (nowBig === null) {
      unknownTimeReserved += rem;
      nonSpendableReasons.push(`${g.grant_id}: unverified ledger time`);
      continue;
    }

    spendable += rem;
    spendableGrantIds.push(g.grant_id);
  }

  return {
    spendable,
    pausedReserved,
    expiredReserved,
    closedReclaimed,
    unknownTimeReserved,
    revokedRemaining,
    totalRemaining,
    spendableGrantIds,
    pausedGrantIds,
    nonSpendableReasons,
  };
}

export function missionStatusLabel(code: number): "CREATED" | "ACTIVE" | "CLOSED" | "UNKNOWN" {
  if (code === 0) return "CREATED";
  if (code === 1) return "ACTIVE";
  if (code === 2) return "CLOSED";
  return "UNKNOWN";
}

export function grantStatusLabel(
  computedStatus: number,
  missionStatus: number,
  revoked: boolean,
): string {
  if (missionStatus === 2 && !revoked && computedStatus === 1) {
    return "RECLAIMED ON CLOSE";
  }
  if (computedStatus === 0) return "ACTIVE";
  if (computedStatus === 1) return "REVOKED";
  if (computedStatus === 2) return "EXPIRED";
  if (computedStatus === 3) return "EXHAUSTED";
  return "UNKNOWN";
}

export type BadgeTone = "teal" | "amber" | "crimson";

export type LivePresentationState = {
  isSnapshotFallback: boolean;
  isVerificationFailed: boolean;
  isCachedVerified: boolean;
  isLiveVerified: boolean;
  bannerKind: "none" | "warn" | "danger";
  stateBadgeTone: BadgeTone;
  stateBadgeLabel: string;
  wasmBadgeTone: BadgeTone;
  wasmBadgeLabel: string;
  invariantBadgeTone: BadgeTone;
  invariantBadgeLabel: string;
};

/**
 * Derives fail-closed UI badge labels and colors from LiveMissionPayload.
 * Guarantees never to render green/teal when verified === false, wasmHashMatches === false,
 * invariantOk === false, or runtime payload schema checks fail, and never to render "LIVE" on snapshot/cache.
 */
export function deriveLivePresentationState(live: LiveMissionPayload): LivePresentationState {
  const isSnapshotFallback = live.dataState === "snapshot-fallback" || !live.transportOk;
  const failsVerifiedSchema =
    (live.dataState === "live-verified" || live.dataState === "cached-verified") &&
    !isValidLiveMissionPayload(live);
  const isVerificationFailed =
    !isSnapshotFallback &&
    (live.dataState === "verification-failed" ||
      !live.verified ||
      !live.wasmHashMatches ||
      !live.invariantOk ||
      failsVerifiedSchema);
  const isCachedVerified =
    !isSnapshotFallback && !isVerificationFailed && live.dataState === "cached-verified";
  const isLiveVerified =
    !isSnapshotFallback && !isVerificationFailed && live.dataState === "live-verified";

  if (isSnapshotFallback) {
    return {
      isSnapshotFallback: true,
      isVerificationFailed: false,
      isCachedVerified: false,
      isLiveVerified: false,
      bannerKind: "warn",
      stateBadgeTone: "amber",
      stateBadgeLabel: "CACHED SNAPSHOT",
      wasmBadgeTone: "amber",
      wasmBadgeLabel: `SNAPSHOT WASM (${live.wasmByteLength} B)`,
      invariantBadgeTone: "amber",
      invariantBadgeLabel: "SNAPSHOT INVARIANT",
    };
  }

  if (isVerificationFailed) {
    return {
      isSnapshotFallback: false,
      isVerificationFailed: true,
      isCachedVerified: false,
      isLiveVerified: false,
      bannerKind: "danger",
      stateBadgeTone: "crimson",
      stateBadgeLabel: "VERIFICATION FAILED",
      wasmBadgeTone: "crimson",
      wasmBadgeLabel: live.wasmHashMatches
        ? "WASM HASH OK · PAYLOAD UNVERIFIED"
        : "WASM HASH MISMATCH",
      invariantBadgeTone: "crimson",
      invariantBadgeLabel: "VERIFICATION FAILED",
    };
  }

  const ageLabel =
    live.cacheAgeMs < 1_000 ? `${live.cacheAgeMs}ms` : `${(live.cacheAgeMs / 1_000).toFixed(1)}s`;

  return {
    isSnapshotFallback: false,
    isVerificationFailed: false,
    isCachedVerified,
    isLiveVerified,
    bannerKind: "none",
    stateBadgeTone: "teal",
    stateBadgeLabel: isCachedVerified
      ? `CACHED VERIFIED (TTL) · ${live.observedAtUtc} · age ${ageLabel}`
      : "LIVE VERIFIED",
    wasmBadgeTone: "teal",
    wasmBadgeLabel: `WASM SHA-256 MATCH (${live.wasmByteLength} B)`,
    invariantBadgeTone: live.invariantOk ? "teal" : "crimson",
    invariantBadgeLabel: !live.invariantOk
      ? "VERIFICATION FAILED"
      : isCachedVerified
        ? "✓ CACHED VERIFIED INVARIANT"
        : "✓ LIVE ACCOUNTING INVARIANT PASS",
  };
}

/** Keyboard navigation helper for the 5-stage walkthrough WAI-ARIA tablist. */
export function nextStageForTabKey(
  currentStage: StageNumber,
  key: string,
): StageNumber | null {
  if (key === "ArrowRight") {
    return (((currentStage % 5) + 1) as StageNumber);
  }
  if (key === "ArrowLeft") {
    return ((currentStage === 1 ? 5 : currentStage - 1) as StageNumber);
  }
  if (key === "Home") return 1;
  if (key === "End") return 5;
  return null;
}

/** Formats the RPC ledger range honestly, distinguishing atomic, cross-ledger, and historical snapshot reads. */
export function formatLedgerRangeLabel(
  ledgerRange: LedgerRange | null,
  atomicLedgerRead: boolean | null,
  fallbackLedger: number,
): string {
  if (atomicLedgerRead === null) {
    if (ledgerRange && ledgerRange.min !== ledgerRange.max) {
      return `#${ledgerRange.min}–#${ledgerRange.max} (historical snapshot, non-atomic)`;
    }
    const refLedger = ledgerRange?.max ?? fallbackLedger;
    return refLedger > 0 ? `#${refLedger} (historical snapshot)` : "Unavailable";
  }
  if (ledgerRange) {
    if (atomicLedgerRead && ledgerRange.min === ledgerRange.max) {
      return `#${ledgerRange.min}`;
    }
    return `#${ledgerRange.min}–#${ledgerRange.max} (non-atomic reads)`;
  }
  if (fallbackLedger > 0) {
    return `#${fallbackLedger}`;
  }
  return "Unavailable";
}

/** Use one trust boundary for initial render, refresh and receipt export. */
export function resolveMissionPayload(value: unknown, pinned: LiveMissionPayload): LiveMissionPayload {
  if (!isValidLiveMissionPayload(value)) {
    const error = "Response identity or data does not match verified Testnet evidence.";
    return {
      ...pinned, source: "live-rpc", dataState: "verification-failed",
      transportOk: true, ok: false, verified: false, error,
      verificationErrors: [error], contractStatus: null, grants: null,
      approvedPairs: null, sacBalancesStroops: null, sacBalanceDeltasStroops: null,
      invariantOk: false, wasmHashMatches: false,
    };
  }
  return value.dataState === "snapshot-fallback" ? {
    ...pinned,
    error: value.error,
    cached: value.cached,
    cacheAgeMs: value.cacheAgeMs,
    upstreamCallsThisRequest: value.upstreamCallsThisRequest,
  } : value;
}

/** Strict runtime type guard for API responses consumed by the client dashboard across all 4 data states. */
export function isValidLiveMissionPayload(value: unknown): value is LiveMissionPayload {
  if (!isRecord(value)) return false;
  if (value.error !== undefined && typeof value.error !== "string") {
    return false;
  }
  if (
    typeof value.ok !== "boolean" ||
    typeof value.transportOk !== "boolean" ||
    typeof value.verified !== "boolean" ||
    typeof value.cached !== "boolean" ||
    typeof value.wasmHashMatches !== "boolean" ||
    typeof value.invariantOk !== "boolean"
  ) {
    return false;
  }
  if (
    value.dataState !== "live-verified" &&
    value.dataState !== "cached-verified" &&
    value.dataState !== "verification-failed" &&
    value.dataState !== "snapshot-fallback"
  ) {
    return false;
  }
  if (value.source !== "live-rpc" && value.source !== "verified-snapshot") {
    return false;
  }
  if (
    !Array.isArray(value.verificationErrors) ||
    !value.verificationErrors.every((e) => typeof e === "string")
  ) {
    return false;
  }
  if (
    typeof value.observedAtUtc !== "string" ||
    !value.observedAtUtc ||
    typeof value.cacheAgeMs !== "number" ||
    !Number.isSafeInteger(value.cacheAgeMs) ||
    value.cacheAgeMs < 0 ||
    typeof value.upstreamCallsThisRequest !== "number" ||
    !Number.isSafeInteger(value.upstreamCallsThisRequest) ||
    value.upstreamCallsThisRequest < 0 ||
    typeof value.latestLedger !== "number" ||
    !Number.isSafeInteger(value.latestLedger) ||
    value.latestLedger < 0 ||
    typeof value.protocolVersion !== "number" ||
    !Number.isSafeInteger(value.protocolVersion) ||
    value.protocolVersion < 0 ||
    typeof value.wasmByteLength !== "number" ||
    !Number.isSafeInteger(value.wasmByteLength) ||
    value.wasmByteLength < 0
  ) {
    return false;
  }
  if (value.atomicLedgerRead !== null && typeof value.atomicLedgerRead !== "boolean") {
    return false;
  }
  if (value.ledgerRange !== null) {
    if (
      !isRecord(value.ledgerRange) ||
      typeof value.ledgerRange.min !== "number" ||
      typeof value.ledgerRange.max !== "number" ||
      !Number.isSafeInteger(value.ledgerRange.min) ||
      !Number.isSafeInteger(value.ledgerRange.max) ||
      value.ledgerRange.min <= 0 ||
      value.ledgerRange.max < value.ledgerRange.min
    ) {
      return false;
    }
  }
  if (
    typeof value.networkPassphrase !== "string" ||
    !isStellarContract(value.contractId) ||
    typeof value.onChainWasmHash !== "string" ||
    !isStellarContract(value.assetContractId) ||
    typeof value.assetSymbol !== "string" ||
    typeof value.invariantLabel !== "string"
  ) {
    return false;
  }
  if (value.contractStatus !== null && !parseContractStatus(value.contractStatus).ok) {
    return false;
  }
  if (value.grants !== null && !parseGrants(value.grants).ok) {
    return false;
  }
  if (value.approvedPairs !== null && !parseApprovedPairs(value.approvedPairs).ok) {
    return false;
  }
  if (value.sacBalancesStroops !== null) {
    if (!isRecord(value.sacBalancesStroops)) {
      return false;
    }
    if (
      !parseSacBalances({
        vault: value.sacBalancesStroops.vault,
        owner: value.sacBalancesStroops.owner,
        vendor_research: value.sacBalancesStroops.vendor_research,
        vendor_vision: value.sacBalancesStroops.vendor_vision,
      }).ok
    ) {
      return false;
    }
  }
  if (value.sacBalanceDeltasStroops !== null) {
    try {
      parseDeltaMap(value.sacBalanceDeltasStroops, "sacBalanceDeltasStroops");
    } catch {
      return false;
    }
  }

  if (value.dataState !== "verification-failed") {
    const pinned = rawSnapshot;
    if (value.contractId !== pinned.contractId ||
        value.assetContractId !== pinned.assetContractId ||
        value.assetSymbol !== pinned.assetSymbol ||
        value.networkPassphrase !== pinned.networkPassphrase ||
        value.onChainWasmHash !== pinned.onChainWasmHash ||
        value.wasmByteLength !== pinned.wasmByteLength ||
        !isRecord(value.contractStatus) ||
        value.contractStatus.owner !== pinned.contractStatus.owner ||
        value.contractStatus.manager !== pinned.contractStatus.manager ||
        value.contractStatus.asset !== pinned.contractStatus.asset) return false;
  }

  const hasAllVerifiedObjects =
    value.contractStatus !== null &&
    value.grants !== null &&
    value.approvedPairs !== null &&
    value.sacBalancesStroops !== null &&
    value.sacBalanceDeltasStroops !== null;

  switch (value.dataState) {
    case "live-verified":
      return (
        value.ok === true &&
        value.transportOk === true &&
        value.verified === true &&
        value.source === "live-rpc" &&
        value.cached === false &&
        value.wasmHashMatches === true &&
        value.invariantOk === true &&
        value.verificationErrors.length === 0 &&
        value.error === undefined &&
        value.latestLedger > 0 &&
        value.ledgerRange !== null &&
        typeof value.atomicLedgerRead === "boolean" &&
        hasAllVerifiedObjects
      );
    case "cached-verified":
      return (
        value.ok === true &&
        value.transportOk === true &&
        value.verified === true &&
        value.source === "live-rpc" &&
        value.cached === true &&
        value.upstreamCallsThisRequest === 0 &&
        value.wasmHashMatches === true &&
        value.invariantOk === true &&
        value.verificationErrors.length === 0 &&
        value.error === undefined &&
        value.latestLedger > 0 &&
        value.ledgerRange !== null &&
        typeof value.atomicLedgerRead === "boolean" &&
        hasAllVerifiedObjects
      );
    case "verification-failed":
      return (
        value.ok === false &&
        value.transportOk === true &&
        value.verified === false &&
        value.source === "live-rpc" &&
        value.verificationErrors.length > 0 &&
        typeof value.error === "string" &&
        value.error.length > 0
      );
    case "snapshot-fallback": {
      const pinned = getStaticEvidence().initialSnapshot;
      return (
        Object.entries(pinned).every(([key, expected]) =>
          // Request metadata varies when RPC fails or the negative cache is hit.
          ["cached", "cacheAgeMs", "upstreamCallsThisRequest"].includes(key) ||
          JSON.stringify(value[key]) === JSON.stringify(expected)) &&
        value.ok === false &&
        value.transportOk === false &&
        value.verified === false &&
        value.source === "verified-snapshot" &&
        value.verificationErrors.length === 0 &&
        hasAllVerifiedObjects &&
        (value.error === undefined || typeof value.error === "string")
      );
    }
    default:
      return false;
  }
}

function parseRejectedSimulations(rawList: unknown): RejectedSimulationRecord[] {
  if (!Array.isArray(rawList)) {
    throw new Error("rejectedSimulations must be an array");
  }
  return rawList.map((item, idx) => {
    if (!isRecord(item)) {
      throw new Error(`rejectedSimulations[${idx}] must be an object`);
    }
    if (item.txHash !== null) {
      throw new Error(`Rejected simulation ${String(item.label)} must have null txHash`);
    }
    if (item.status !== "Rejected during simulation") {
      throw new Error(`Rejected simulation invalid status: ${String(item.status)}`);
    }
    if (
      item.rejectionKind !== "contract_simulation" &&
      item.rejectionKind !== "missing_owner_signature"
    ) {
      throw new Error(
        `Rejected simulation ${String(item.label)} missing valid rejectionKind: ${String(item.rejectionKind)}`,
      );
    }
    if (typeof item.historicalCommand !== "string" || !item.historicalCommand.trim()) {
      throw new Error(`Rejected simulation ${String(item.label)} missing historicalCommand`);
    }
    if (typeof item.closedContractNote !== "string" || !item.closedContractNote.trim()) {
      throw new Error(`Rejected simulation ${String(item.label)} missing closedContractNote`);
    }
    return {
      stage: String(item.stage ?? ""),
      action: String(item.action ?? ""),
      label: String(item.label ?? ""),
      actor: String(item.actor ?? ""),
      grantId: item.grantId === null ? null : String(item.grantId),
      vendor: item.vendor === null ? null : String(item.vendor),
      invoiceId: item.invoiceId === null ? null : String(item.invoiceId),
      attemptedAmountStroops:
        item.attemptedAmountStroops === null ? null : String(item.attemptedAmountStroops),
      status: "Rejected during simulation",
      txHash: null,
      rejectionKind: item.rejectionKind,
      ...(item.evidenceNature === "historical_cli_log"
        ? { evidenceNature: "historical_cli_log" as const }
        : {}),
      errorCode: String(item.errorCode ?? ""),
      rawError: String(item.rawError ?? ""),
      historicalCommand: item.historicalCommand,
      closedContractNote: item.closedContractNote,
    };
  });
}

function parsePostCloseUnsignedProbes(rawList: unknown): PostCloseUnsignedProbe[] {
  if (rawList === undefined) return [];
  if (!Array.isArray(rawList)) {
    throw new Error("postCloseUnsignedProbes must be an array");
  }
  return rawList.map((item, idx) => {
    if (!isRecord(item)) {
      throw new Error(`postCloseUnsignedProbes[${idx}] must be an object`);
    }
    if (item.evidenceNature !== "dated_simulation_log") {
      throw new Error(
        `Post-close probe ${String(item.action)} must mark evidenceNature === "dated_simulation_log"`,
      );
    }
    if (item.txHash !== null) {
      throw new Error(`Post-close probe ${String(item.action)} must have null txHash`);
    }
    if (item.status !== "Rejected during simulation") {
      throw new Error(`Post-close probe invalid status: ${String(item.status)}`);
    }
    if (typeof item.unsignedCommand !== "string" || !item.unsignedCommand.includes("--send=no")) {
      throw new Error(`Post-close probe ${String(item.action)} must include --send=no command`);
    }
    return {
      action: String(item.action ?? ""),
      label: String(item.label ?? ""),
      evidenceNature: "dated_simulation_log",
      actor: String(item.actor ?? ""),
      contractId: String(item.contractId ?? ""),
      rpcUrl: String(item.rpcUrl ?? ""),
      networkPassphrase: String(item.networkPassphrase ?? ""),
      capturedAtUtc: String(item.capturedAtUtc ?? ""),
      ledger: Number(item.ledger ?? 0),
      status: "Rejected during simulation",
      txHash: null,
      errorCode: String(item.errorCode ?? ""),
      rawError: String(item.rawError ?? ""),
      unsignedCommand: item.unsignedCommand,
    };
  });
}

function parseDeltaMap(raw: unknown, label: string): SacBalancesView {
  if (!isRecord(raw)) {
    throw new Error(`${label} must be an object`);
  }
  const errors: string[] = [];
  const vault = parseSignedIntString(raw.vault, `${label}.vault`, errors);
  const owner = parseSignedIntString(raw.owner, `${label}.owner`, errors);
  const vendor_research = parseSignedIntString(
    raw.vendor_research,
    `${label}.vendor_research`,
    errors,
  );
  const vendor_vision = parseSignedIntString(raw.vendor_vision, `${label}.vendor_vision`, errors);
  if (errors.length > 0) {
    throw new Error(errors.join("; "));
  }
  return { vault, owner, vendor_research, vendor_vision };
}

/** Parses and validates a static evidence bundle from JSON inputs, failing closed on any mismatch. */
export function parseStaticEvidence(
  runInput: unknown = rawRun,
  snapshotInput: unknown = rawSnapshot,
): StaticEvidenceBundle {
  if (!isRecord(runInput) || !isRecord(snapshotInput)) {
    throw new Error("Evidence run and snapshot inputs must be JSON objects");
  }

  if (snapshotInput.verified !== true) {
    throw new Error("Snapshot verified flag must be true");
  }
  if (snapshotInput.wasmHashMatches !== true) {
    throw new Error("Snapshot WASM hash mismatch");
  }
  if (snapshotInput.onChainWasmHash !== runInput.wasmHash) {
    throw new Error(
      `Snapshot onChainWasmHash (${String(snapshotInput.onChainWasmHash)}) !== expected (${String(runInput.wasmHash)})`,
    );
  }
  if (snapshotInput.contractId !== runInput.contractId) {
    throw new Error("Snapshot contractId does not match testnet-run.json");
  }
  if (snapshotInput.networkPassphrase !== runInput.networkPassphrase) {
    throw new Error("Snapshot networkPassphrase does not match testnet-run.json");
  }

  if (!Array.isArray(snapshotInput.verifiedTxs)) {
    throw new Error("Snapshot verifiedTxs must be an array");
  }
  const txLedgerMap = new Map<string, { status: string; ledger: number; createdAt: string }>();
  for (const vt of snapshotInput.verifiedTxs) {
    if (!isRecord(vt) || !isStellarTxHash(vt.txHash)) {
      throw new Error(`Invalid verifiedTx entry: ${JSON.stringify(vt)}`);
    }
    if (typeof vt.ledger !== "number" || !Number.isSafeInteger(vt.ledger) || vt.ledger <= 0) {
      throw new Error(`Invalid verifiedTx ledger for ${vt.txHash}`);
    }
    if (vt.status !== "SUCCESS") {
      throw new Error(`Non-success verifiedTx: ${vt.txHash}`);
    }
    if (txLedgerMap.has(vt.txHash)) throw new Error("Duplicate verified transaction");
    txLedgerMap.set(vt.txHash, {
      status: vt.status,
      ledger: vt.ledger,
      createdAt: String(vt.createdAt ?? ""),
    });
  }

  if (!Array.isArray(runInput.confirmedTxs)) {
    throw new Error("confirmedTxs must be an array");
  }
  const verifiedRows = new Map(snapshotInput.verifiedTxs.map(row => [row.txHash, row]));
  const confirmedTxs: ConfirmedTxRecord[] = runInput.confirmedTxs.map((tx, idx) => {
    if (!isRecord(tx) || !isStellarTxHash(tx.txHash)) {
      throw new Error(`Invalid confirmedTx[${idx}] txHash`);
    }
    const verified = txLedgerMap.get(tx.txHash);
    if (!verified) {
      throw new Error(`Missing verified ledger entry for tx ${tx.txHash}`);
    }
    if (tx.amountStroops !== null && tx.amountStroops !== undefined) {
      parseStrictNonNegativeBigInt(tx.amountStroops, `confirmedTxs[${idx}].amountStroops`);
    }
    return {
      stage: String(tx.stage ?? ""),
      action: String(tx.action ?? ""),
      label: String(tx.label ?? ""),
      actor: String(tx.actor ?? ""),
      ...(tx.grantId !== undefined ? { grantId: String(tx.grantId) } : {}),
      ...(tx.vendor !== undefined ? { vendor: String(tx.vendor) } : {}),
      ...(tx.invoiceId !== undefined ? { invoiceId: String(tx.invoiceId) } : {}),
      txHash: tx.txHash,
      amountStroops: tx.amountStroops === null || tx.amountStroops === undefined ? null : String(tx.amountStroops),
      status: verified.status,
      ledger: verified.ledger,
      createdAt: verified.createdAt,
    };
  });

  const rejectedSimulations = parseRejectedSimulations(runInput.rejectedSimulations);
  const postCloseUnsignedProbes = parsePostCloseUnsignedProbes(runInput.postCloseUnsignedProbes);

  const statusParsed = parseContractStatus(snapshotInput.contractStatus);
  if (!statusParsed.ok) {
    throw new Error(`Invalid snapshot contractStatus: ${statusParsed.errors.join("; ")}`);
  }
  const grantsParsed = parseGrants(snapshotInput.grants);
  if (!grantsParsed.ok) {
    throw new Error(`Invalid snapshot grants: ${grantsParsed.errors.join("; ")}`);
  }
  const pairsParsed = parseApprovedPairs(snapshotInput.approvedPairs);
  if (!pairsParsed.ok) {
    throw new Error(`Invalid snapshot approvedPairs: ${pairsParsed.errors.join("; ")}`);
  }

  if (!isRecord(snapshotInput.sacBalancesStroops)) {
    throw new Error("Snapshot sacBalancesStroops must be an object");
  }
  const sacParsed = parseSacBalances({
    vault: snapshotInput.sacBalancesStroops.vault,
    owner: snapshotInput.sacBalancesStroops.owner,
    vendor_research: snapshotInput.sacBalancesStroops.vendor_research,
    vendor_vision: snapshotInput.sacBalancesStroops.vendor_vision,
  });
  if (!sacParsed.ok) {
    throw new Error(`Invalid snapshot sacBalancesStroops: ${sacParsed.errors.join("; ")}`);
  }

  const sacDeltas = parseDeltaMap(
    snapshotInput.sacBalanceDeltasStroops,
    "snapshot.sacBalanceDeltasStroops",
  );
  const historicalTransferDeltasStroops = parseDeltaMap(
    snapshotInput.historicalTransferDeltasStroops,
    "snapshot.historicalTransferDeltasStroops",
  );
  const historicalTransferTotalStroops = parseStrictNonNegativeBigInt(
    snapshotInput.historicalTransferTotalStroops,
    "snapshot.historicalTransferTotalStroops",
  ).toString();

  const asset = runInput.asset as StaticEvidenceBundle["asset"];
  const actors = runInput.actors as Record<ActorKey, ActorInfo>;
  const expectedAccounting = runInput.expectedAccounting as ExpectedAccounting;
  const preDemo = runInput.preDemoSacBalancesStroops as SacBalancesView;

  if (!isStellarContract(runInput.contractId) || !isStellarContract(asset?.contractId)) {
    throw new Error("Invalid contract ID in evidence JSON");
  }
  for (const [k, actor] of Object.entries(actors)) {
    if (!isStellarAccount(actor.address)) {
      throw new Error(`Invalid actor address ${k}: ${actor.address}`);
    }
  }

  // B5: Parse and strictly cross-bind snapshot.historicalTransfers against confirmedTxs
  if (!Array.isArray(snapshotInput.historicalTransfers) || snapshotInput.historicalTransfers.length === 0) {
    throw new Error("Snapshot historicalTransfers must be a non-empty array");
  }
  const historicalTransfers: HistoricalTransferRecord[] = snapshotInput.historicalTransfers.map(
    (tr, idx) => {
      if (!isRecord(tr) || !isStellarTxHash(tr.txHash)) {
        throw new Error(`Invalid historicalTransfers[${idx}].txHash`);
      }
      if (typeof tr.ledger !== "number" || !Number.isSafeInteger(tr.ledger) || tr.ledger <= 0) {
        throw new Error(`Invalid historicalTransfers[${idx}].ledger`);
      }
      if (tr.assetContractId !== asset.contractId) {
        throw new Error(
          `historicalTransfers[${idx}] assetContractId (${String(tr.assetContractId)}) !== expected (${asset.contractId})`,
        );
      }
      if ((!isStellarAccount(tr.from) && !isStellarContract(tr.from)) || (!isStellarAccount(tr.to) && !isStellarContract(tr.to))) {
        throw new Error(`Invalid historicalTransfers[${idx}] from/to address`);
      }
      const amt = parseStrictNonNegativeBigInt(
        tr.amountStroops,
        `historicalTransfers[${idx}].amountStroops`,
      );
      if (amt <= 0n) {
        throw new Error(`historicalTransfers[${idx}] amountStroops must be > 0`);
      }
      return {
        stage: String(tr.stage ?? ""),
        action: String(tr.action ?? ""),
        txHash: tr.txHash,
        ledger: tr.ledger,
        assetContractId: String(tr.assetContractId),
        from: String(tr.from),
        to: String(tr.to),
        ...(tr.sep11Asset !== undefined ? { sep11Asset: String(tr.sep11Asset) } : {}),
        amountStroops: amt.toString(),
      };
    },
  );

  const transfersByHash = new Map<string, HistoricalTransferRecord>();
  let transferSum = 0n;
  for (const tr of historicalTransfers) {
    if (transfersByHash.has(tr.txHash)) {
      throw new Error(`Duplicate historicalTransfer txHash: ${tr.txHash}`);
    }
    transfersByHash.set(tr.txHash, tr);
    transferSum += BigInt(tr.amountStroops);
  }
  if (transferSum !== BigInt(historicalTransferTotalStroops)) {
    throw new Error(
      `historicalTransfers sum (${transferSum}) !== historicalTransferTotalStroops (${historicalTransferTotalStroops})`,
    );
  }

  let matchedTransfersCount = 0;
  for (const tx of confirmedTxs) {
    if (tx.action !== "fund" && tx.action !== "pay" && tx.action !== "close") {
      continue;
    }
    const tr = transfersByHash.get(tx.txHash);
    if (!tr) {
      throw new Error(`Transfer mismatch: confirmedTx ${tx.txHash} missing from historicalTransfers`);
    }
    if (tr.action !== tx.action || tr.stage !== tx.stage || tr.ledger !== tx.ledger) {
      throw new Error(
        `Transfer mismatch for ${tx.txHash}: metadata (${tr.stage}/${tr.action}/${tr.ledger}) !== confirmedTx (${tx.stage}/${tx.action}/${tx.ledger})`,
      );
    }
    if (tr.amountStroops !== tx.amountStroops) {
      throw new Error(
        `Transfer amount mismatch for ${tx.txHash}: ${tr.amountStroops} !== ${tx.amountStroops}`,
      );
    }
    let expectedFrom = "";
    let expectedTo = "";
    if (tx.action === "fund") {
      expectedFrom = actors.owner.address;
      expectedTo = String(runInput.contractId);
    } else if (tx.action === "close") {
      expectedFrom = String(runInput.contractId);
      expectedTo = actors.owner.address;
    } else if (tx.action === "pay") {
      expectedFrom = String(runInput.contractId);
      const vendorActor = tx.vendor ? actors[tx.vendor as ActorKey] : undefined;
      if (!vendorActor) {
        throw new Error(`Transfer mismatch: missing vendor actor for pay tx ${tx.txHash}`);
      }
      expectedTo = vendorActor.address;
    }
    if (tr.from !== expectedFrom || tr.to !== expectedTo) {
      throw new Error(
        `Transfer endpoint mismatch for ${tx.txHash} (${tx.action}): ${tr.from}->${tr.to} !== ${expectedFrom}->${expectedTo}`,
      );
    }
    matchedTransfersCount += 1;
  }
  if (new Set(confirmedTxs.map(tx => tx.txHash)).size !== confirmedTxs.length ||
      confirmedTxs.length !== verifiedRows.size) {
    throw new Error("Verified transaction mismatch: incomplete or repeated transaction");
  }
  for (const tx of confirmedTxs) {
    const row = verifiedRows.get(tx.txHash);
    if (!row || row.action !== tx.action || row.stage !== tx.stage ||
        row.actor !== tx.actor || row.amountStroops !== tx.amountStroops ||
        row.label !== tx.label) {
      throw new Error("Verified transaction mismatch for " + tx.txHash);
    }
  }

  if (matchedTransfersCount !== historicalTransfers.length) {
    throw new Error(
      `Transfer count mismatch: matched ${matchedTransfersCount} !== ${historicalTransfers.length}`,
    );
  }

  const latestLedger =
    typeof snapshotInput.latestLedger === "number" && Number.isSafeInteger(snapshotInput.latestLedger)
      ? snapshotInput.latestLedger
      : 0;
  if (latestLedger <= 0) {
    throw new Error(`Invalid snapshot latestLedger: ${String(snapshotInput.latestLedger)}`);
  }

  let snapshotLedgerRange: LedgerRange = { min: latestLedger, max: latestLedger };
  if (snapshotInput.ledgerRange !== undefined && snapshotInput.ledgerRange !== null) {
    if (
      !isRecord(snapshotInput.ledgerRange) ||
      typeof snapshotInput.ledgerRange.min !== "number" ||
      typeof snapshotInput.ledgerRange.max !== "number" ||
      !Number.isSafeInteger(snapshotInput.ledgerRange.min) ||
      !Number.isSafeInteger(snapshotInput.ledgerRange.max) ||
      snapshotInput.ledgerRange.min <= 0 ||
      snapshotInput.ledgerRange.max < snapshotInput.ledgerRange.min
    ) {
      throw new Error(`Invalid snapshot ledgerRange: ${JSON.stringify(snapshotInput.ledgerRange)}`);
    }
    snapshotLedgerRange = {
      min: snapshotInput.ledgerRange.min,
      max: snapshotInput.ledgerRange.max,
    };
  }

  const cs = statusParsed.value;
  const inv = checkAccountingInvariant({
    funded: BigInt(cs.funded),
    spent: BigInt(cs.spent),
    unlocked: BigInt(cs.unlocked),
    activeAllocated: BigInt(cs.active_allocated),
    refunded: BigInt(cs.refunded),
    actualBalance: BigInt(cs.actual_token_balance),
  });
  if (!inv.ok) {
    throw new Error(inv.reason ?? "Snapshot invariant check failed");
  }

  const initialSnapshot: LiveMissionPayload = {
    ok: false,
    transportOk: false,
    verified: false,
    dataState: "snapshot-fallback",
    verificationErrors: [],
    source: "verified-snapshot",
    observedAtUtc: String(snapshotInput.verifiedAtUtc ?? ""),
    cached: false,
    cacheAgeMs: 0,
    upstreamCallsThisRequest: 0,
    latestLedger,
    ledgerRange: snapshotLedgerRange,
    atomicLedgerRead: null,
    protocolVersion: Number(snapshotInput.protocolVersion ?? 0),
    networkPassphrase: String(snapshotInput.networkPassphrase ?? ""),
    contractId: String(runInput.contractId),
    onChainWasmHash: String(snapshotInput.onChainWasmHash),
    wasmByteLength: Number(snapshotInput.wasmByteLength ?? 0),
    wasmHashMatches: true,
    assetContractId: asset.contractId,
    assetSymbol: asset.symbol,
    contractStatus: cs,
    grants: grantsParsed.value,
    approvedPairs: pairsParsed.value,
    sacBalancesStroops: sacParsed.value,
    sacBalanceDeltasStroops: sacDeltas,
    invariantOk: true,
    invariantLabel: String(snapshotInput.invariantCheck ?? ""),
  };

  return {
    project: String(runInput.project),
    version: String(runInput.version),
    hackathon: String(runInput.hackathon),
    network: String(runInput.network),
    networkPassphrase: String(runInput.networkPassphrase),
    rpcUrl: String(runInput.rpcUrl),
    explorerBase: String(runInput.explorerBase),
    contractId: String(runInput.contractId),
    wasmHash: String(runInput.wasmHash),
    wasmByteLength: Number(runInput.wasmByteLength),
    previousV1Reference: runInput.previousV1Reference as StaticEvidenceBundle["previousV1Reference"],
    missionExpiry: Number(runInput.missionExpiry),
    grantExpiry: Number(runInput.grantExpiry),
    asset,
    actors,
    preDemoSacBalancesStroops: preDemo,
    expectedAccounting,
    historicalTransferDeltasStroops,
    historicalTransferTotalStroops,
    historicalTransfers,
    confirmedTxs,
    rejectedSimulations,
    postCloseUnsignedProbes,
    initialSnapshot,
  };
}

export function getStaticEvidence(): StaticEvidenceBundle {
  return parseStaticEvidence(rawRun, rawSnapshot);
}

/**
 * Derives Stage 1–5 accounting snapshots by replaying confirmedTxs and matching against
 * verified snapshot grant specs and expectedAccounting (zero disconnected numeric literals).
 */
export function buildStageSnapshots(ev: StaticEvidenceBundle = getStaticEvidence()): StageTimelineSnapshot[] {
  const txByStage = (s: string) => ev.confirmedTxs.filter((t) => t.stage === s);
  const hashesByStage = (s: string) => txByStage(s).map((t) => t.txHash);
  const sym = ev.asset.symbol;

  const snapshotGrants = ev.initialSnapshot.grants ?? [];
  const findGrantMeta = (id: "research" | "vision") => {
    const g = snapshotGrants.find((item) => item.grant_id === id);
    if (!g) {
      throw new Error(`Missing grant metadata in snapshot for ${id}`);
    }
    return {
      maxPerTx: parseStrictNonNegativeBigInt(g.max_per_payment, `snapshot.grants.${id}.max_per_payment`),
    };
  };

  let funded = 0n;
  let unlocked = 0n;
  let activeAllocated = 0n;
  let spent = 0n;
  let refunded = 0n;
  let vaultBalance = 0n;

  const grantsState: Record<
    "research" | "vision",
    {
      cap: bigint;
      maxPerTx: bigint;
      spent: bigint;
      remaining: bigint;
      pairApproved: boolean;
    }
  > = {
    research: {
      cap: 0n,
      maxPerTx: findGrantMeta("research").maxPerTx,
      spent: 0n,
      remaining: 0n,
      pairApproved: false,
    },
    vision: {
      cap: 0n,
      maxPerTx: findGrantMeta("vision").maxPerTx,
      spent: 0n,
      remaining: 0n,
      pairApproved: false,
    },
  };

  const replayStageTxs = (stageKey: string) => {
    for (const tx of txByStage(stageKey)) {
      if (tx.action === "approve_pair") {
        if (tx.grantId === "research" || tx.grantId === "vision") {
          grantsState[tx.grantId].pairApproved = true;
        }
        continue;
      }
      if (tx.action === "fund") {
        const amt = parseStrictNonNegativeBigInt(tx.amountStroops, `tx.${tx.txHash}.amountStroops`);
        funded += amt;
        unlocked += amt;
        vaultBalance += amt;
        continue;
      }
      if (tx.action === "grant") {
        const gid = tx.grantId;
        if (gid !== "research" && gid !== "vision") {
          throw new Error(`Unexpected grantId on grant tx ${tx.txHash}: ${String(gid)}`);
        }
        const amt = parseStrictNonNegativeBigInt(tx.amountStroops, `tx.${tx.txHash}.amountStroops`);
        if (unlocked < amt) {
          throw new Error(`Stage ${stageKey} grant exceeds unlocked reserve`);
        }
        unlocked -= amt;
        activeAllocated += amt;
        grantsState[gid].cap += amt;
        grantsState[gid].remaining += amt;
        continue;
      }
      if (tx.action === "pay") {
        const gid = tx.grantId;
        if (gid !== "research" && gid !== "vision") {
          throw new Error(`Unexpected grantId on pay tx ${tx.txHash}: ${String(gid)}`);
        }
        const amt = parseStrictNonNegativeBigInt(tx.amountStroops, `tx.${tx.txHash}.amountStroops`);
        if (activeAllocated < amt || grantsState[gid].remaining < amt || vaultBalance < amt) {
          throw new Error(`Stage ${stageKey} pay exceeds remaining/vault balance`);
        }
        grantsState[gid].spent += amt;
        grantsState[gid].remaining -= amt;
        spent += amt;
        activeAllocated -= amt;
        vaultBalance -= amt;
        continue;
      }
      if (tx.action === "close") {
        const amt = parseStrictNonNegativeBigInt(tx.amountStroops, `tx.${tx.txHash}.amountStroops`);
        const reclaimable = unlocked + activeAllocated;
        if (reclaimable !== amt || vaultBalance < amt) {
          throw new Error(`Stage ${stageKey} close refund ${amt} !== reclaimable ${reclaimable}`);
        }
        refunded += amt;
        unlocked = 0n;
        activeAllocated = 0n;
        grantsState.research.remaining = 0n;
        grantsState.vision.remaining = 0n;
        vaultBalance -= amt;
      }
    }
  };

  const makeGrantSnapshot = (
    gid: "research" | "vision",
    statusLabel: string,
    tone: "active" | "blocked" | "closed",
  ): StageGrantSnapshot => ({
    grantId: gid,
    agentAlias: ev.actors[gid].alias,
    vendorAlias: gid === "research" ? ev.actors.vendor_research.alias : ev.actors.vendor_vision.alias,
    vendorName: gid === "research" ? "Research Data API" : "Vision Inference API",
    cap: grantsState[gid].cap,
    maxPerTx: grantsState[gid].maxPerTx,
    spent: grantsState[gid].spent,
    remaining: grantsState[gid].remaining,
    statusLabel,
    pairApproved: grantsState[gid].pairApproved,
    tone,
  });

  // Stage 1
  replayStageTxs("1");
  const ea = ev.expectedAccounting;
  if (
    funded !== parseStrictNonNegativeBigInt(ea.fundedStroops, "expectedAccounting.fundedStroops") ||
    grantsState.research.cap !==
      parseStrictNonNegativeBigInt(ea.researchCapStroops, "expectedAccounting.researchCapStroops") ||
    grantsState.vision.cap !==
      parseStrictNonNegativeBigInt(ea.visionCapStroops, "expectedAccounting.visionCapStroops") ||
    unlocked !==
      parseStrictNonNegativeBigInt(ea.initialReserveStroops, "expectedAccounting.initialReserveStroops")
  ) {
    throw new Error("Stage 1 replay mismatch against expectedAccounting");
  }
  const s1Txs = txByStage("1");
  const stage1: StageTimelineSnapshot = {
    stage: 1,
    title: "Whitelist, Fund & Delegate",
    subtitle: `Owner approves pairs & funds ${stroopsToDecimal(funded)} ${sym}; Manager scopes two grants`,
    narrative: `Owner whitelists (${ev.actors.research.alias}, ${ev.actors.vendor_research.alias}) and (${ev.actors.vision.alias}, ${ev.actors.vendor_vision.alias}) on-chain and funds ${stroopsToDecimal(funded)} ${sym}. Manager allocates ${stroopsToDecimal(grantsState.research.cap)} ${sym} to Research (${stroopsToDecimal(grantsState.research.maxPerTx)}/tx max) and ${stroopsToDecimal(grantsState.vision.cap)} ${sym} to Vision (${stroopsToDecimal(grantsState.vision.maxPerTx)}/tx max), leaving ${stroopsToDecimal(unlocked)} ${sym} in reserve.`,
    missionStatusLabel: "ACTIVE",
    funded,
    unlocked,
    activeAllocated,
    spent,
    refunded,
    vaultBalance,
    research: makeGrantSnapshot("research", "ACTIVE", "active"),
    vision: makeGrantSnapshot("vision", "ACTIVE", "active"),
    highlightAction: `${s1Txs.length} confirmed Testnet transactions (2 approve_pair + fund + 2 grants)`,
    txHashes: hashesByStage("1"),
    blockedAlerts: [],
  };

  // Stage 2
  replayStageTxs("2");
  const s2Txs = txByStage("2");
  const stage2: StageTimelineSnapshot = {
    stage: 2,
    title: "Authorized Payments",
    subtitle: "Workers pay Owner-approved vendors directly from MissionVault",
    narrative: `Research signs with its own key and pays ${stroopsToDecimal(grantsState.research.spent)} ${sym} to Research Vendor. Vision signs with its own key and pays ${stroopsToDecimal(grantsState.vision.spent)} ${sym} to Vision Vendor. Neither worker ever holds company treasury custody.`,
    missionStatusLabel: "ACTIVE",
    funded,
    unlocked,
    activeAllocated,
    spent,
    refunded,
    vaultBalance,
    research: makeGrantSnapshot("research", "ACTIVE", "active"),
    vision: makeGrantSnapshot("vision", "ACTIVE", "active"),
    highlightAction: `${s2Txs.length} real ${sym} SAC transfers settled from MissionVault to vendors`,
    txHashes: hashesByStage("2"),
    blockedAlerts: [],
  };

  // Stage 3
  replayStageTxs("3");
  const contractSimRejects = ev.rejectedSimulations.filter(
    (r) => r.rejectionKind === "contract_simulation",
  ).length;
  const authRejects = ev.rejectedSimulations.filter(
    (r) => r.rejectionKind === "missing_owner_signature",
  ).length;
  const stage3: StageTimelineSnapshot = {
    stage: 3,
    title: "Contract & Auth Enforced",
    subtitle: `${ev.rejectedSimulations.length} boundary probes rejected (${contractSimRejects} contract simulation, ${authRejects} missing Owner signature)`,
    narrative: `Bypassing all UI checks via Stellar CLI: ${contractSimRejects} contract simulation rejections (Vision over-cap #15, wrong-vendor #13, Manager cross-pair #21 PairNotApproved) plus ${authRejects} authorization rejections missing Owner signature (Manager close() and approve_pair()). Zero funds leaked.`,
    missionStatusLabel: "ACTIVE",
    funded,
    unlocked,
    activeAllocated,
    spent,
    refunded,
    vaultBalance,
    research: makeGrantSnapshot("research", "ISOLATED & SAFE", "active"),
    vision: makeGrantSnapshot("vision", "SIMULATION REJECTED", "blocked"),
    highlightAction: `${ev.rejectedSimulations.length} rejected probes · ${stroopsToDecimal(0n)} ${sym} leaked · 0 fake hashes`,
    txHashes: hashesByStage("3"),
    blockedAlerts: ev.rejectedSimulations.map((r) => `${r.label} -> ${r.errorCode}`),
  };

  // Stage 4
  replayStageTxs("4");
  const s4Txs = txByStage("4");
  const s4Amt = s4Txs.reduce(
    (acc, t) => acc + parseStrictNonNegativeBigInt(t.amountStroops ?? "0", "s4.amount"),
    0n,
  );
  const s4Ledger = s4Txs[0]?.ledger ?? 0;
  const stage4: StageTimelineSnapshot = {
    stage: 4,
    title: "Fault Isolation",
    subtitle: `Research continues working seamlessly for ${stroopsToDecimal(s4Amt)} ${sym}`,
    narrative: `Stage 3 rejections do not halt the mission or freeze compliant workers. Research completes another ${stroopsToDecimal(s4Amt)} ${sym} payment (total Research spend: ${stroopsToDecimal(grantsState.research.spent)} ${sym}; total mission spend: ${stroopsToDecimal(spent)} ${sym}).`,
    missionStatusLabel: "ACTIVE",
    funded,
    unlocked,
    activeAllocated,
    spent,
    refunded,
    vaultBalance,
    research: makeGrantSnapshot("research", "ACTIVE", "active"),
    vision: makeGrantSnapshot("vision", "ACTIVE", "active"),
    highlightAction: `Research pays ${stroopsToDecimal(s4Amt)} ${sym} on ledger ${s4Ledger}`,
    txHashes: hashesByStage("4"),
    blockedAlerts: [],
  };

  // Stage 5
  replayStageTxs("5");
  if (
    grantsState.research.spent !==
      parseStrictNonNegativeBigInt(ea.researchSpentStroops, "expectedAccounting.researchSpentStroops") ||
    grantsState.vision.spent !==
      parseStrictNonNegativeBigInt(ea.visionSpentStroops, "expectedAccounting.visionSpentStroops") ||
    spent !==
      parseStrictNonNegativeBigInt(ea.totalSpentStroops, "expectedAccounting.totalSpentStroops") ||
    refunded !==
      parseStrictNonNegativeBigInt(ea.refundedStroops, "expectedAccounting.refundedStroops") ||
    vaultBalance !==
      parseStrictNonNegativeBigInt(ea.vaultFinalBalanceStroops, "expectedAccounting.vaultFinalBalanceStroops")
  ) {
    throw new Error("Stage 5 final replay mismatch against expectedAccounting");
  }
  const stage5: StageTimelineSnapshot = {
    stage: 5,
    title: "Close & Refund",
    subtitle: `Owner closes mission and reclaims ${stroopsToDecimal(refunded)} ${sym} unused budget`,
    narrative: `Owner calls close(), reclaiming ${stroopsToDecimal(refunded)} ${sym} unused reserve and grant remainder directly back to treasury. Vault balance settles to ${stroopsToDecimal(vaultBalance)} ${sym}.`,
    missionStatusLabel: "CLOSED",
    funded,
    unlocked,
    activeAllocated,
    spent,
    refunded,
    vaultBalance,
    research: makeGrantSnapshot("research", "RECLAIMED ON CLOSE", "closed"),
    vision: makeGrantSnapshot("vision", "RECLAIMED ON CLOSE", "closed"),
    highlightAction: `${stroopsToDecimal(refunded)} ${sym} swept back to Owner · Mission permanently CLOSED`,
    txHashes: hashesByStage("5"),
    blockedAlerts: [],
  };

  const stages = [stage1, stage2, stage3, stage4, stage5];
  for (const st of stages) {
    const inv = checkAccountingInvariant({
      funded: st.funded,
      spent: st.spent,
      unlocked: st.unlocked,
      activeAllocated: st.activeAllocated,
      refunded: st.refunded,
      actualBalance: st.vaultBalance,
    });
    if (!inv.ok || inv.untrackedSurplus !== 0n) {
      throw new Error(`Stage ${st.stage} invariant error: ${inv.reason}`);
    }
  }

  return stages;
}

export function validateEvidenceIntegrity(
  runInput: unknown = rawRun,
  snapshotInput: unknown = rawSnapshot,
): void {
  const ev = parseStaticEvidence(runInput, snapshotInput);
  buildStageSnapshots(ev);
}
