// Strict TypeScript declarations for pure browser-safe MissionVault v2 policy engine.

export const DECIMALS: 7;
export const STROOPS_PER_UNIT: bigint;
export const MAX_I128: bigint;
export const MAX_GRANTS: 32;
export const MAX_APPROVED_PAIRS: 64;
export const TESTNET_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015";
export const VERIFICATION_LAYER: "local_preflight";
export const SUPPORTED_SCHEMA_VERSIONS: readonly ["1", "1.0", "float402.mission.v1"];

export type ContractErrorCode =
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16
  | 17
  | 18
  | 19
  | 20
  | 21
  | 22
  | 23;

export type ContractErrorName =
  | "NotInitialized"
  | "InvalidConstructor"
  | "MissionClosed"
  | "MissionNotActive"
  | "MissionExpired"
  | "InvalidAmount"
  | "InsufficientUnlocked"
  | "GrantAlreadyExists"
  | "GrantNotFound"
  | "GrantRevoked"
  | "GrantExpired"
  | "InvalidGrantParams"
  | "InvalidVendor"
  | "ExceedsMaxPerPayment"
  | "ExceedsGrantRemaining"
  | "InvoiceAlreadyPaid"
  | "ArithmeticOverflow"
  | "AlreadyRevoked"
  | "MaxGrantsReached"
  | "TokenTransferMismatch"
  | "PairNotApproved"
  | "PairAlreadyApproved"
  | "MaxApprovedPairsReached";

export interface ContractErrorMeta {
  readonly code: ContractErrorCode;
  readonly name: ContractErrorName;
  readonly description: string;
}

export const CONTRACT_ERRORS: Readonly<Record<ContractErrorCode, ContractErrorMeta>>;
export const CONTRACT_ERROR_BY_NAME: Readonly<Record<ContractErrorName, ContractErrorMeta>>;

export interface UnsupportedContractErrorEntry {
  readonly code: 1 | 2 | 17 | 20;
  readonly name:
    | "NotInitialized"
    | "InvalidConstructor"
    | "ArithmeticOverflow"
    | "TokenTransferMismatch";
  readonly reason: string;
}

export const UNSUPPORTED_IN_LOCAL_ENGINE: readonly UnsupportedContractErrorEntry[];

export type LocalPlannerErrorCode =
  | "LOCAL_MALFORMED_MANIFEST"
  | "LOCAL_INVALID_AMOUNT"
  | "LOCAL_ARITHMETIC_OVERFLOW"
  | "LOCAL_INVALID_ADDRESS"
  | "LOCAL_INVALID_SOURCE_ACCOUNT"
  | "LOCAL_WRONG_NETWORK"
  | "LOCAL_INVALID_INVOICE_ID"
  | "LOCAL_INVALID_GRANT_ID"
  | "LOCAL_INVALID_TIMESTAMP"
  | "LOCAL_WRONG_ACTOR"
  | "LOCAL_STALE_STATE"
  | "LOCAL_UNKNOWN_ACTION";

export const LOCAL_PLANNER_ERRORS: Readonly<{
  readonly [K in LocalPlannerErrorCode]: K;
}>;

export const LOCAL_PLANNER_ERROR_DESCRIPTIONS: Readonly<
  Record<LocalPlannerErrorCode, string>
>;

export type StrKeyKind = "account" | "contract";
export type MissionStatusCode = 0 | 1 | 2;
export type GrantStatusCode = 0 | 1 | 2 | 3;
export type SandboxAction =
  | "approve_pair"
  | "revoke_pair"
  | "fund"
  | "grant"
  | "pay"
  | "revoke"
  | "close";

export interface ApprovedPair {
  readonly agent: string;
  readonly vendor: string;
}

export interface SandboxGrant {
  readonly grantId: string;
  readonly agent: string;
  readonly vendor: string;
  readonly cap: bigint;
  readonly spent: bigint;
  readonly maxPerPayment: bigint;
  readonly expiry: bigint;
  readonly revoked: boolean;
}

export interface SandboxGrantView extends SandboxGrant {
  readonly remaining: bigint;
  readonly computedStatus: GrantStatusCode;
  readonly pairApproved: boolean;
}

export interface SandboxState {
  readonly verificationLayer: "local_preflight";
  readonly networkPassphrase: "Test SDF Network ; September 2015";
  readonly contractId: string;
  readonly owner: string;
  readonly manager: string;
  readonly assetContractId: string;
  readonly missionExpiry: bigint;
  readonly now: bigint;
  readonly currentLedger: number;
  readonly status: MissionStatusCode;
  readonly funded: bigint;
  readonly spent: bigint;
  readonly unlocked: bigint;
  readonly activeAllocated: bigint;
  readonly refunded: bigint;
  readonly grantCount: number;
  readonly approvedPairs: readonly ApprovedPair[];
  readonly grants: readonly SandboxGrant[];
  readonly paidInvoices: readonly string[];
  readonly invariantOk: boolean;
}

export interface SandboxStateConfig {
  readonly networkPassphrase?: string;
  readonly contractId: string;
  readonly owner: string;
  readonly manager: string;
  readonly assetContractId: string;
  readonly missionExpiry: bigint | number | string;
  readonly now?: bigint | number | string;
  readonly currentLedger?: number | bigint | string;
  readonly status?: MissionStatusCode;
  readonly funded?: bigint | number | string;
  readonly spent?: bigint | number | string;
  readonly unlocked?: bigint | number | string;
  readonly activeAllocated?: bigint | number | string;
  readonly refunded?: bigint | number | string;
  readonly grantCount?: number | bigint | string;
  readonly approvedPairs?: readonly ApprovedPair[];
  readonly grants?: ReadonlyArray<{
    readonly grantId: string;
    readonly agent: string;
    readonly vendor: string;
    readonly cap: bigint | number | string;
    readonly spent?: bigint | number | string;
    readonly maxPerPayment: bigint | number | string;
    readonly expiry: bigint | number | string;
    readonly revoked: boolean;
  }>;
  readonly paidInvoices?: readonly string[];
}

export interface ManifestActor {
  readonly alias: string;
  readonly address: string;
}

export interface RawManifestActorInput {
  readonly alias?: unknown;
  readonly address?: unknown;
}

export interface RawWorkerInput {
  readonly alias?: unknown;
  readonly address?: unknown;
  readonly grantId?: unknown;
  readonly vendorAlias?: unknown;
  readonly vendorAddress?: unknown;
  readonly capStroops?: unknown;
  readonly cap?: unknown;
  readonly maxPerPaymentStroops?: unknown;
  readonly maxPerPayment?: unknown;
  readonly expiry?: unknown;
}

export interface NormalizedWorkerSpec {
  readonly alias: string;
  readonly address: string;
  readonly grantId: string;
  readonly vendorAlias: string;
  readonly vendorAddress: string;
  readonly capStroops: bigint;
  readonly maxPerPaymentStroops: bigint;
  readonly expiry: bigint;
}

export interface ExpectedStateAnchor {
  readonly status: MissionStatusCode;
  readonly ledger: number;
  readonly fundedStroops: bigint;
  readonly spentStroops: bigint;
  readonly unlockedStroops: bigint;
  readonly activeAllocatedStroops?: bigint;
  readonly refundedStroops?: bigint;
}

export interface RawOperationInput {
  readonly opId?: unknown;
  readonly action?: unknown;
  readonly actorAlias?: unknown;
  readonly sourceAccount?: unknown;
  readonly actor?: unknown;
  readonly contractId?: unknown;
  readonly networkPassphrase?: unknown;
  readonly timestamp?: unknown;
  readonly now?: unknown;
  readonly ledger?: unknown;
  readonly agent?: unknown;
  readonly agentAddress?: unknown;
  readonly vendor?: unknown;
  readonly vendorAddress?: unknown;
  readonly grantId?: unknown;
  readonly grant_id?: unknown;
  readonly invoiceId?: unknown;
  readonly invoice_id?: unknown;
  readonly amountStroops?: unknown;
  readonly amount?: unknown;
  readonly capStroops?: unknown;
  readonly cap?: unknown;
  readonly maxPerPaymentStroops?: unknown;
  readonly max_per_payment_stroops?: unknown;
  readonly maxPerPayment?: unknown;
  readonly max_per_payment?: unknown;
  readonly expiry?: unknown;
}

export interface NormalizedOperation {
  readonly opId: string;
  readonly action: SandboxAction;
  readonly actorAlias: string;
  readonly sourceAccount: string;
  readonly contractId?: string;
  readonly networkPassphrase?: string;
  readonly timestamp?: bigint;
  readonly agent?: string;
  readonly vendor?: string;
  readonly grantId?: string;
  readonly invoiceId?: string;
  readonly amountStroops?: bigint;
  readonly capStroops?: bigint;
  readonly maxPerPaymentStroops?: bigint;
  readonly expiry?: bigint;
}

export interface RawMissionManifest {
  readonly schemaVersion?: unknown;
  readonly networkPassphrase?: unknown;
  readonly contractId?: unknown;
  readonly assetContractId?: unknown;
  readonly actors?: {
    readonly owner?: string | RawManifestActorInput;
    readonly manager?: string | RawManifestActorInput;
    readonly workers?: readonly RawWorkerInput[];
  };
  readonly budgetStroops?: unknown;
  readonly budget?: unknown;
  readonly missionExpiry?: unknown;
  readonly initialTimestamp?: unknown;
  readonly evaluationTimestamp?: unknown;
  readonly expectedStateAnchor?: {
    readonly status?: unknown;
    readonly ledger?: unknown;
    readonly fundedStroops?: unknown;
    readonly spentStroops?: unknown;
    readonly unlockedStroops?: unknown;
    readonly activeAllocatedStroops?: unknown;
    readonly refundedStroops?: unknown;
  };
  readonly operations?: readonly RawOperationInput[];
}

export interface ManifestPolicySummary {
  readonly budgetStroops: bigint;
  readonly budgetScope: "total_mission_funded_ceiling";
  readonly budgetCeilingNote: string;
  readonly plannedAdditionalFundStroops: bigint;
  readonly declaredFundTotalStroops: bigint;
  readonly declaredWorkerCapTotalStroops: bigint;
}

export interface NormalizedMissionManifest {
  readonly schemaVersion: string;
  readonly networkPassphrase: "Test SDF Network ; September 2015";
  readonly contractId: string;
  readonly assetContractId: string;
  readonly actors: {
    readonly owner: ManifestActor;
    readonly manager: ManifestActor;
    readonly workers: readonly NormalizedWorkerSpec[];
  };
  readonly budgetStroops: bigint;
  readonly missionExpiry: bigint;
  readonly initialTimestamp?: bigint;
  readonly evaluationTimestamp?: bigint;
  readonly expectedStateAnchor?: ExpectedStateAnchor;
  readonly operations: readonly NormalizedOperation[];
}

export interface ManifestValidationIssue {
  readonly code: LocalPlannerErrorCode;
  readonly path: string;
  readonly message: string;
}

export type ManifestValidationResult =
  | {
      readonly ok: true;
      readonly verificationLayer: "local_preflight";
      readonly errorKind: null;
      readonly localErrorCode: null;
      readonly contractError: null;
      readonly errors: readonly [];
      readonly manifest: NormalizedMissionManifest;
      readonly manifestPolicySummary: ManifestPolicySummary;
    }
  | {
      readonly ok: false;
      readonly verificationLayer: "local_preflight";
      readonly errorKind: "local_planner";
      readonly localErrorCode: LocalPlannerErrorCode;
      readonly contractError: null;
      readonly message: string;
      readonly errors: readonly ManifestValidationIssue[];
      readonly manifest: null;
    };

export interface ContractRuleErrorRef {
  readonly code: ContractErrorCode;
  readonly name: ContractErrorName;
}

export interface EvaluateOperationOptions {
  readonly now?: bigint | number | string;
  readonly ledger?: number | bigint | string;
  readonly networkPassphrase?: string;
  readonly lockLiveClock?: boolean;
}

export type OperationEffects = Readonly<Record<string, unknown>>;

export type OperationDecision =
  | {
      readonly ok: true;
      readonly verificationLayer: "local_preflight";
      readonly action: SandboxAction;
      readonly opId: string | null;
      readonly errorKind: null;
      readonly localErrorCode: null;
      readonly contractError: null;
      readonly message: string;
      readonly state: SandboxState;
      readonly previousState: SandboxState;
      readonly invariantOk: boolean;
      readonly effects: OperationEffects;
    }
  | {
      readonly ok: false;
      readonly verificationLayer: "local_preflight";
      readonly action: string | null;
      readonly opId: string | null;
      readonly errorKind: "local_planner";
      readonly localErrorCode: LocalPlannerErrorCode;
      readonly contractError: null;
      readonly message: string;
      readonly state: SandboxState;
      readonly previousState: SandboxState;
      readonly invariantOk: boolean;
      readonly effects: null;
    }
  | {
      readonly ok: false;
      readonly verificationLayer: "local_preflight";
      readonly action: SandboxAction;
      readonly opId: string | null;
      readonly errorKind: "contract_rule";
      readonly localErrorCode: null;
      readonly contractError: ContractRuleErrorRef;
      readonly message: string;
      readonly state: SandboxState;
      readonly previousState: SandboxState;
      readonly invariantOk: boolean;
      readonly effects: null;
    };

export type SimulatedPlanStep = OperationDecision & {
  readonly index: number;
};

export interface AnchorCheckResult {
  readonly ok: boolean;
  readonly reasons: readonly string[];
}

export interface PlanSimulationSummary {
  readonly totalOperations: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly localErrorCount: number;
  readonly contractErrorCount: number;
  readonly invariantOk: boolean;
}

export interface PlanSimulationResult {
  readonly ok: boolean;
  readonly verificationLayer: "local_preflight";
  readonly errorKind: "local_planner" | "contract_rule" | null;
  readonly localErrorCode: LocalPlannerErrorCode | null;
  readonly contractError: ContractRuleErrorRef | null;
  readonly message: string;
  readonly validationErrors: readonly ManifestValidationIssue[];
  readonly anchorCheck: AnchorCheckResult | null;
  readonly initialState: SandboxState | null;
  readonly finalState: SandboxState | null;
  readonly steps: readonly SimulatedPlanStep[];
  readonly summary: PlanSimulationSummary;
}

export interface SimulatePlanOptions {
  readonly initialState?: SandboxState;
  readonly currentLedger?: number | bigint | string;
  readonly now?: bigint | number | string;
  readonly stopOnFailure?: boolean;
  readonly lockLiveClock?: boolean;
}

export interface ExportManifestOptions {
  readonly schemaVersion?: string;
  readonly ownerAlias?: string;
  readonly managerAlias?: string;
  readonly budgetStroops?: bigint | number | string;
  readonly workers?: readonly RawWorkerInput[];
  readonly initialTimestamp?: bigint | string;
  readonly evaluationTimestamp?: bigint | string;
  readonly includeAnchor?: boolean;
  readonly expectedStateAnchor?: {
    readonly source?: "live_rpc";
    readonly status: MissionStatusCode;
    readonly ledger: number;
    readonly fundedStroops: bigint | string;
    readonly spentStroops: bigint | string;
    readonly unlockedStroops: bigint | string;
  };
  readonly operations?: readonly RawOperationInput[];
}

export interface ExportedMissionManifest {
  readonly schemaVersion: string;
  readonly networkPassphrase: "Test SDF Network ; September 2015";
  readonly contractId: string;
  readonly assetContractId: string;
  readonly actors: {
    readonly owner: ManifestActor;
    readonly manager: ManifestActor;
    readonly workers: readonly {
      readonly alias: string;
      readonly address: string;
      readonly grantId: string;
      readonly vendorAlias: string;
      readonly vendorAddress: string;
      readonly capStroops: string;
      readonly maxPerPaymentStroops: string;
      readonly expiry: string;
    }[];
  };
  readonly budgetStroops: string;
  readonly missionExpiry: string;
  readonly initialTimestamp?: string;
  readonly evaluationTimestamp?: string;
  readonly expectedStateAnchor?: {
    readonly status: MissionStatusCode;
    readonly ledger: number;
    readonly fundedStroops: string;
    readonly spentStroops: string;
    readonly unlockedStroops: string;
  };
  readonly operations: readonly Readonly<Record<string, unknown>>[];
}

export interface AccountingInvariantCheck {
  readonly ok: boolean;
  readonly funded: bigint;
  readonly accountSum: bigint;
  readonly liability: bigint;
  readonly reason: string | null;
}

export function isValidStrKey(addr: unknown, kind: StrKeyKind): addr is string;
export function isValidInvoiceHex(hex: unknown): hex is string;
export function isValidGrantId(id: unknown): id is string;
export function parseDecimalToStroops(val: string | bigint): bigint;
export function formatStroopsToDecimal(stroops: bigint): string;
export function validateMissionManifest(raw: unknown): ManifestValidationResult;
export function computeAccountingInvariant(state: unknown): AccountingInvariantCheck;
export function computeGrantView(
  state: SandboxState,
  grant: SandboxGrant,
  nowOverride?: bigint | number | string,
): SandboxGrantView;
export function createSandboxState(config: SandboxStateConfig): SandboxState;
export function evaluateOperation(
  state: SandboxState,
  operation: RawOperationInput,
  options?: EvaluateOperationOptions,
): OperationDecision;
export function simulateMissionPlan(
  rawManifest: RawMissionManifest | unknown,
  options?: SimulatePlanOptions,
): PlanSimulationResult;
export function exportSandboxToManifest(
  state: SandboxState,
  options?: ExportManifestOptions,
): ExportedMissionManifest;
