export type RescueArtifactKind = "secondary_audit_chart" | "backup_failover_chart";

export interface RescueArtifactContext {
  readonly jobId?: string;
  readonly invoiceId?: string;
  readonly amountStroops?: string;
  readonly vendorAlias?: string;
}

export interface VerifiedRescueArtifact {
  readonly artifactId: string;
  readonly artifactScope: "local_generated_template_only";
  readonly kind: RescueArtifactKind;
  readonly title: string;
  readonly mimeType: "image/svg+xml";
  readonly svgMarkup: string;
  readonly byteLength: number;
  readonly sha256Hex: string;
  readonly verified: true;
  readonly dataUri: string;
}

export function sha256HexUtf8(text: string): string;
export function escapeXml(value: unknown): string;
export function validateSvgArtifactMarkup(
  svgMarkup: unknown,
): { readonly ok: true } | { readonly ok: false; readonly reason: string };
export function buildSecondaryDeliverableSvg(context?: RescueArtifactContext): string;
export function buildBackupDeliverableSvg(context?: RescueArtifactContext): string;
export function createVerifiedRescueArtifact(
  kind: RescueArtifactKind,
  context?: RescueArtifactContext,
): VerifiedRescueArtifact;
