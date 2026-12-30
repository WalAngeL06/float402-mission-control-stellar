import type {
  ExportedMissionManifest,
  ManifestValidationResult,
  PlanSimulationResult,
  RawOperationInput,
  SandboxState,
} from "./policy-engine";

export interface RecordedSandboxOp {
  readonly op: RawOperationInput;
  readonly succeeded: boolean;
  readonly decision?: {
    readonly ok: boolean;
    readonly errorKind: "local_planner" | "contract_rule" | null;
    readonly localErrorCode: string | null;
    readonly contractError: { readonly code: number; readonly name: string } | null;
  };
}

export interface SanitizedExportResult {
  readonly entries: readonly RecordedSandboxOp[];
  readonly operations: readonly RawOperationInput[];
  readonly excludedSecretCount: number;
  readonly excludedMalformedCount: number;
}

export interface ReplayComparisonResult {
  readonly ok: boolean;
  readonly mismatches: readonly string[];
}

export interface ReleaseGuardResult {
  readonly ok: boolean;
  readonly reason: string | null;
}

export interface RedactedSecretLogFields {
  readonly badgeText: string;
  readonly actionLabel: string;
  readonly actorLabel: string;
  readonly sourceAccountLabel: string;
  readonly message: string;
  readonly affectedSummary: string;
}

export type SandboxProbeId =
  | "valid_payment"
  | "wrong_vendor"
  | "exceeds_max_per_tx"
  | "exceeds_remaining_cap"
  | "duplicate_invoice"
  | "revoked_or_unapproved_pair"
  | "wrong_actor"
  | "post_close_vs_missing_grant";

export interface PlannedProbeBatchItem {
  readonly op: RawOperationInput;
  readonly label: string;
  readonly attemptedAmountText?: string | null;
}

export interface PlannedProbeResult {
  readonly ready: boolean;
  readonly actionLabel: string;
  readonly summaryHint: string;
  readonly expectedOutcome?: string;
  readonly reason?: string;
  readonly batch?: readonly PlannedProbeBatchItem[];
}

export function safeActionLabel(action?: string | null): string;
export function resolveActorAlias(
  addr: string,
  actors?: Record<string, { readonly alias?: string; readonly address?: string }> | null,
): string;
export function buildRedactedSecretLogFields(action?: string | null): RedactedSecretLogFields;
export function planSandboxProbe(
  probeId: SandboxProbeId,
  state: SandboxState,
  actors: Record<string, { readonly alias: string; readonly address: string }>,
  options?: { readonly invoiceSeq?: number; readonly nextOpSeq?: number },
): PlannedProbeResult;
export function containsSecretShapedValue(value: unknown): boolean;
export function sanitizeExportableOperations(
  recordedEntries: readonly RecordedSandboxOp[],
  options?: { readonly includeRejected?: boolean },
): SanitizedExportResult;
export function compareSandboxAndReplayStates(
  uiState: SandboxState,
  sanitizedEntries: readonly RecordedSandboxOp[],
  replayResult: PlanSimulationResult | null,
): ReplayComparisonResult;
export function guardManifestTextForRelease(
  manifestText: string,
  validation: ManifestValidationResult | null,
  manifestObject?: ExportedMissionManifest,
  replayComparison?: ReplayComparisonResult,
): ReleaseGuardResult;
