import type {
  RawMissionManifest,
  SandboxGrantView,
  SandboxState,
} from "../sandbox/policy-engine";
import type { VerifiedRescueArtifact } from "./rescue-artifacts";

export const RESCUE_SCENARIO_ID: "R9_MISSION_RESCUE_RISK_RADAR";
export const RESCUE_EXECUTION_MODE: "local_missionvault_v2_simulation";
export const TOTAL_RESCUE_STAGES: 9;

export const RESCUE_CONTRACTS: {
  readonly NETWORK_PASSPHRASE: "Test SDF Network ; September 2015";
  readonly HISTORICAL_V2_CONTRACT_ID: string;
  readonly PLANNED_ISOLATED_CONTRACT_ID: string;
  readonly USDC_ASSET_CONTRACT_ID: string;
  readonly FROZEN_WASM_SHA256: string;
  readonly FROZEN_WASM_BYTES: number;
};

export const RESCUE_ACTORS: {
  readonly owner: { readonly alias: string; readonly address: string; readonly role: string };
  readonly manager: { readonly alias: string; readonly address: string; readonly role: string };
  readonly primaryWorker: { readonly alias: string; readonly address: string; readonly role: string };
  readonly secondaryWorker: { readonly alias: string; readonly address: string; readonly role: string };
  readonly vendorResearch: { readonly alias: string; readonly address: string; readonly role: string };
  readonly vendorVision: { readonly alias: string; readonly address: string; readonly role: string };
};

export const RESCUE_GRANTS: {
  readonly PRIMARY_RESEARCH: {
    readonly grantId: string;
    readonly agentAlias: string;
    readonly agentAddress: string;
    readonly vendorAlias: string;
    readonly vendorAddress: string;
    readonly capStroops: bigint;
    readonly maxPerPaymentStroops: bigint;
    readonly expiry: bigint;
  };
  readonly SECONDARY_VISION: {
    readonly grantId: string;
    readonly agentAlias: string;
    readonly agentAddress: string;
    readonly vendorAlias: string;
    readonly vendorAddress: string;
    readonly capStroops: bigint;
    readonly maxPerPaymentStroops: bigint;
    readonly expiry: bigint;
  };
  readonly BACKUP_RESCUE: {
    readonly grantId: string;
    readonly agentAlias: string;
    readonly agentAddress: string;
    readonly vendorAlias: string;
    readonly vendorAddress: string;
    readonly capStroops: bigint;
    readonly maxPerPaymentStroops: bigint;
    readonly expiry: bigint;
  };
};

export const RESCUE_INVOICES: {
  readonly PRIMARY_A: string;
  readonly SECONDARY_B: string;
  readonly BACKUP_C: string;
  readonly PAUSED_PROBE: string;
};

export interface RescueStageMeta {
  readonly stage: number;
  readonly key: string;
  readonly title: string;
  readonly summary: string;
}

export const RESCUE_STAGE_DEFINITIONS: readonly RescueStageMeta[];

export interface RescueDeliverableRecord {
  readonly id: "pay_a" | "pay_b" | "pay_c";
  readonly stage: number;
  readonly grantId: string;
  readonly workerAlias: string;
  readonly vendorAlias: string;
  readonly invoiceId: string;
  readonly amountStroops: string;
  readonly deliveryStatus: "delivered" | "paid_delivery_unknown";
  readonly fundsClassification: "verified_delivered_spend" | "paid_delivery_unconfirmed";
  readonly artifact: VerifiedRescueArtifact | null;
  readonly truthNotice: string;
}

export interface RescueLedgerEntry {
  readonly stage: number;
  readonly opId: string;
  readonly title: string;
  readonly action: string;
  readonly actorAlias: string;
  readonly outcome: "ACCEPTED" | "BLOCKED";
  readonly observedAt: string;
  readonly contractErrorCode: number | null;
  readonly localErrorCode: string | null;
  readonly debitStroops: string;
  readonly fundedStroops: string;
  readonly spentStroops: string;
  readonly unlockedStroops: string;
  readonly activeAllocatedStroops: string;
  readonly refundedStroops: string;
  readonly note: string;
}

export interface RescuePaymentStats {
  readonly settledPaymentCount: number;
  readonly attemptedPaymentCount: number;
  readonly blockedPaymentAttemptCount: number;
}

export interface RescueFailoverSemantics {
  readonly failoverType: "vendor_delivery_path_failover";
  readonly backupUsesSameWorkerSigner: true;
  readonly workerOfflineFailoverSupported: false;
  readonly ownerPairApprovalScope: string;
}

export const RESCUE_FAILOVER_SEMANTICS: RescueFailoverSemantics;

export interface RescueSession {
  readonly scenarioId: "R9_MISSION_RESCUE_RISK_RADAR";
  readonly executionMode: "local_missionvault_v2_simulation";
  readonly historicalCfoReceiptModified: false;
  readonly failoverSemantics: RescueFailoverSemantics;
  readonly paymentStats: RescuePaymentStats;
  readonly currentStage: number;
  readonly totalStages: 9;
  readonly stageMeta: RescueStageMeta;
  readonly vault: SandboxState;
  readonly grants: readonly SandboxGrantView[];
  readonly deliverables: readonly RescueDeliverableRecord[];
  readonly ledger: readonly RescueLedgerEntry[];
  readonly notes?: string;
}

export interface RescueRiskRadar {
  readonly level: string;
  readonly headline: string;
  readonly detail: string;
  readonly recommendedAction: string;
  readonly fundedStroops: string;
  readonly spentStroops: string;
  readonly unlockedStroops: string;
  readonly spendableStroops: string;
  readonly cumulativeEligibleStroops: string;
  readonly maxSinglePaymentEligibleStroops: string;
  readonly pausedReservedStroops: string;
  readonly projectedReclaimableStroops: string;
  readonly refundedStroops: string;
  readonly paidUnknownDeliveryStroops: string;
  readonly verifiedDeliveredSpendStroops: string;
  readonly verifiedArtifactCount: number;
  readonly unconfirmedPaymentCount: number;
  readonly invariantOk: boolean;
}

export type RescueProbeId =
  | "duplicate_invoice_a"
  | "paused_primary_pay"
  | "unapproved_backup_grant"
  | "manager_close_attempt";

export interface RescueProbeResult {
  readonly probeId: RescueProbeId;
  readonly label: string;
  readonly executed: boolean;
  readonly blocked: boolean;
  readonly preconditionUnmet: string | null;
  readonly expectedRuleAtCurrentStage: string;
  readonly observedAt: string;
  readonly errorKind: "contract_rule" | "local_planner" | null;
  readonly contractErrorCode: number | null;
  readonly contractErrorName: string | null;
  readonly localErrorCode: string | null;
  readonly debitStroops: string;
  readonly message: string;
}

export interface RescueBaselineRow {
  readonly id: string;
  readonly label: string;
  readonly fundedStroops: string;
  readonly spentStroops: string;
  readonly refundedStroops: string;
  readonly deltaSpendVsMissionVaultStroops: string;
  readonly verifiedArtifacts: number;
  readonly unknownDeliveryPayments: number;
  readonly onChainContainment: string;
  readonly hypotheticalCounterfactual: boolean;
}

export interface IsolatedTestnetRescuePlan {
  readonly planScope: "offline_template_planning_only";
  readonly contractIdIsExampleTemplateOnly: true;
  readonly deployedOnChain: false;
  readonly grantsLiveExecutionAuthority: false;
  readonly phase2StandaloneExpectsOkFalse: true;
  readonly requiresFreshContractDeploy: true;
  readonly contractUpgradeNeeded: false;
  readonly reusesClosedHistoricalV2Contract: false;
  readonly preservesHistorical3070CfoReceipt: true;
  readonly requiresExplicitOwnerApproval: true;
  readonly mainnetAllowed: false;
  readonly historicalV2ContractId: string;
  readonly plannedContractId: string;
  readonly frozenWasmSha256: string;
  readonly assetContractId: string;
  readonly stage6KeystoneRequirements: {
    readonly fundedStroops: string;
    readonly spentStroops: string;
    readonly unlockedStroops: string;
    readonly activeAllocatedStroops: string;
    readonly refundedStroops: string;
    readonly primaryRevokedAndPairDisabled: true;
    readonly secondaryActiveRemainingStroops: string;
    readonly requiredPaidInvoices: readonly [string, string];
  };
  readonly executionPrerequisite: string;
  readonly phase1AllocationManifest: RawMissionManifest;
  readonly phase2FailoverManifest: RawMissionManifest;
}

export const SANDBOX_STATE_INVOICE_LIMITATION: string;

export interface Stage6KeystoneValidation {
  readonly ok: boolean;
  readonly errorCode: "RESCUE_STAGE6_KEYSTONE_UNMET" | null;
  readonly reasons: readonly string[];
  readonly sandboxStateInvoiceLimitation: string;
}

export interface IsolatedPhase2SimulationResult {
  readonly ok: boolean;
  readonly ready: boolean;
  readonly planHelperOnly: true;
  readonly grantsSigningAuthority: false;
  readonly errorCode: string | null;
  readonly reasons: readonly string[];
  readonly finalSpentStroops: string | null;
  readonly finalRefundedStroops: string | null;
  readonly backupInvoicePaid: boolean;
  readonly backupGrantRemainingStroops: string | null;
  readonly sandboxStateInvoiceLimitation: string;
  readonly simulation: unknown;
}

export function createInitialRescueSession(): RescueSession;
export function advanceRescueStage(session: RescueSession): RescueSession;
export function runRescueToStage(targetStage?: number): RescueSession;
export function computeRiskRadar(session: RescueSession): RescueRiskRadar;
export function runRescueGuardrailProbe(
  session: RescueSession,
  probeId: RescueProbeId,
): RescueProbeResult;
export function computeRescueBaselineComparison(): {
  readonly comparisonNote: string;
  readonly missionVaultV2: RescueBaselineRow;
  readonly strongIdempotentBaseline: RescueBaselineRow;
  readonly hypotheticalNaiveRetry: RescueBaselineRow;
};
export function buildIsolatedTestnetRescuePlan(): IsolatedTestnetRescuePlan;
export function validateStage6KeystoneForPhase2(state: SandboxState): Stage6KeystoneValidation;
export function simulateIsolatedPhase2Failover(
  phase2Manifest: RawMissionManifest,
  initialState: SandboxState,
): IsolatedPhase2SimulationResult;
export function serializeRescueReportJson(session: RescueSession): string;
