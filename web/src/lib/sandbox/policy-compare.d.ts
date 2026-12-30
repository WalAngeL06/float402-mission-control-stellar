// Strict TypeScript declarations for pure browser-safe Policy A vs Policy B comparison model.

import type {
  ApprovedPair,
  ContractRuleErrorRef,
  LocalPlannerErrorCode,
  MissionStatusCode,
  SandboxAction,
  SandboxState,
} from "./policy-engine";

export type PolicyComparePresetId =
  | "strict_vs_permissive_max_tx"
  | "revoked_vs_active_vision_pair"
  | "tight_vs_expanded_cap";

export interface PolicyComparePresetMeta {
  readonly id: PolicyComparePresetId;
  readonly title: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const POLICY_COMPARE_DISCLAIMER: string;
export const POLICY_COMPARE_PRESETS: readonly PolicyComparePresetMeta[];

export interface PolicyGrantConfig {
  readonly grantId: string;
  readonly agent: string;
  readonly vendor: string;
  readonly capStroops?: bigint | string;
  readonly cap?: string;
  readonly maxPerPaymentStroops?: bigint | string;
  readonly maxPerPayment?: string;
  readonly expiry?: bigint | number | string;
  readonly pairApproved?: boolean;
  readonly revokePairAfterGrant?: boolean;
}

export interface PolicyConfig {
  readonly label: string;
  readonly grants: readonly PolicyGrantConfig[];
  readonly approvedPairs?: readonly ApprovedPair[];
  readonly revokedPairs?: readonly ApprovedPair[];
}

export interface CompareWorkflowStep {
  readonly opId: string;
  readonly label: string;
  readonly action: SandboxAction;
  readonly sourceAccount: string;
  readonly grantId?: string;
  readonly agent?: string;
  readonly vendor?: string;
  readonly invoiceId?: string;
  readonly amountStroops?: bigint | string;
  readonly amount?: string;
  readonly capStroops?: bigint | string;
  readonly cap?: string;
  readonly maxPerPaymentStroops?: bigint | string;
  readonly maxPerPayment?: string;
  readonly expiry?: bigint | number | string;
  readonly timestamp?: bigint | number | string;
  readonly now?: bigint | number | string;
}

export interface PolicyCompareInput {
  readonly contractId: string;
  readonly assetContractId?: string;
  readonly asset?: string;
  readonly owner: string;
  readonly manager: string;
  readonly missionExpiry: bigint | number | string;
  readonly initialNow?: bigint | number | string;
  readonly currentLedger?: number | bigint | string;
  readonly fundedStroops?: bigint | string;
  readonly funded?: string;
  readonly policyA: PolicyConfig;
  readonly policyB: PolicyConfig;
  readonly workflow: readonly CompareWorkflowStep[];
}

export interface PolicyStepDecision {
  readonly stepIndex: number;
  readonly opId: string;
  readonly label: string;
  readonly action: SandboxAction | string;
  readonly ok: boolean;
  readonly errorKind: "local_planner" | "contract_rule" | null;
  readonly errorCode: string | null;
  readonly localErrorCode: LocalPlannerErrorCode | null;
  readonly contractError: ContractRuleErrorRef | null;
  readonly reason: string;
  readonly invariantOk: boolean;
  readonly evaluatedAtNow: bigint;
  readonly realizedSpentAfterStroops: bigint;
  readonly remainingUnlockedAfterStroops: bigint;
  readonly remainingAllocatedAfterStroops: bigint;
}

export interface PolicySimulationOutcome {
  readonly label: string;
  readonly setupOk: boolean;
  readonly setupSteps: readonly PolicyStepDecision[];
  readonly steps: readonly PolicyStepDecision[];
  readonly realizedSpentStroops: bigint;
  readonly remainingUnlockedStroops: bigint;
  readonly remainingAllocatedStroops: bigint;
  readonly remainingTotalStroops: bigint;
  readonly projectedRefundStroops: bigint;
  readonly refundedStroops: bigint;
  readonly acceptedCount: number;
  readonly rejectedCount: number;
  readonly finalStatus: MissionStatusCode;
  readonly finalInvariantOk: boolean;
  readonly finalState: SandboxState;
}

export interface PolicyDivergence {
  readonly stepIndex: number;
  readonly opId: string;
  readonly label: string;
  readonly policyAOk: boolean;
  readonly policyBOk: boolean;
  readonly policyACode: string | null;
  readonly policyBCode: string | null;
  readonly policyAReason: string;
  readonly policyBReason: string;
  readonly summary: string;
}

export interface PolicyComparisonDeltas {
  readonly spentDeltaStroops: bigint;
  readonly remainingTotalDeltaStroops: bigint;
  readonly refundDeltaStroops: bigint;
  readonly acceptedStepsDelta: number;
  readonly rejectedStepsDelta: number;
}

export interface PolicyInitialConditionsSummary {
  readonly contractId: string;
  readonly assetContractId: string;
  readonly owner: string;
  readonly manager: string;
  readonly missionExpiry: bigint;
  readonly initialNow: bigint;
  readonly currentLedger: number;
  readonly fundedStroops: bigint;
}

export interface PolicyComparisonResult {
  readonly simulationModelOnly: true;
  readonly mutatesOnChainState: false;
  readonly mutatesSandboxSession: false;
  readonly disclaimer: string;
  readonly verificationLayer: "local_preflight";
  readonly networkPassphrase: "Test SDF Network ; September 2015";
  readonly initialConditions: PolicyInitialConditionsSummary;
  readonly workflowLength: number;
  readonly policyA: PolicySimulationOutcome;
  readonly policyB: PolicySimulationOutcome;
  readonly firstDivergence: PolicyDivergence | null;
  readonly deltas: PolicyComparisonDeltas;
  readonly reservationSummary: {
    readonly remainingUnlockedDeltaStroops: bigint;
    readonly remainingAllocatedDeltaStroops: bigint;
    readonly reservationDiffers: boolean;
  };
}

export interface PolicyComparePresetContext {
  readonly contractId: string;
  readonly assetContractId: string;
  readonly owner: string;
  readonly manager: string;
  readonly research: string;
  readonly vision: string;
  readonly vendorResearch: string;
  readonly vendorVision: string;
  readonly missionExpiry: bigint | number | string;
  readonly grantExpiry: bigint | number | string;
  readonly initialNow?: bigint | number | string;
}

export function containsSecretShapedValue(value: unknown): boolean;
export function comparePolicies(input: PolicyCompareInput): PolicyComparisonResult;
export function serializePolicyCompareJson(comparison: PolicyComparisonResult): string;
export function buildPolicyComparePresetInput(
  presetId: PolicyComparePresetId,
  ctx: PolicyComparePresetContext,
): PolicyCompareInput;
