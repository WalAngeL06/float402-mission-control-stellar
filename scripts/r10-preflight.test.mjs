import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { validateR10OperationManifest } from "./r10-preflight.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const MANIFEST_PATH = path.join(ROOT, "scripts", "r10-operation-manifest.json");
const PREFLIGHT_PATH = path.join(ROOT, "scripts", "r10-preflight.mjs");
const RUNNER_SH_PATH = path.join(ROOT, "scripts", "run-r10-rescue.sh");
const RUNNER_MJS_PATH = path.join(ROOT, "scripts", "r10-runner.mjs");

function cloneJson(v) {
  return JSON.parse(JSON.stringify(v));
}

describe("R10 preflight manifest & execution safety guards", () => {
  it("validates the canonical 20-step (14 writes + 6 unsigned probes) manifest cleanly", () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
    const summary = validateR10OperationManifest(manifest);
    assert.deepEqual(summary, {
      totalOrderedSteps: 20,
      signedWriteCount: 14,
      unsignedProbeCount: 6,
    });
  });

  it("rejects every single canonical field mutation (fn, actor/role, vendor/target, amount, grant, invoice, fee, probe label, unlock==refund)", () => {
    const base = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));

    const mWrongClosed = cloneJson(base);
    mWrongClosed.forbiddenHistoricalClosedContractId = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
    assert.throws(() => validateR10OperationManifest(mWrongClosed), /forbiddenHistoricalClosedContractId/);

    const mUnlockRefund = cloneJson(base);
    mUnlockRefund.accountingSemantics.unlockIsRefund = true;
    assert.throws(() => validateR10OperationManifest(mUnlockRefund), /unlockIsRefund=false/);

    const mWrongFn = cloneJson(base);
    mWrongFn.operations[3].fn = "close";
    assert.throws(() => validateR10OperationManifest(mWrongFn), /field 'fn'/);

    const mWrongSigner = cloneJson(base);
    mWrongSigner.operations[3].expectedSignerAddress = base.actors.manager.address;
    assert.throws(() => validateR10OperationManifest(mWrongSigner), /signer binding mismatch/);

    const mWrongRole = cloneJson(base);
    mWrongRole.operations[3].expectedRole = "Manager";
    assert.throws(() => validateR10OperationManifest(mWrongRole), /signer binding mismatch/);

    const mWrongVendor = cloneJson(base);
    mWrongVendor.operations[6].vendorAddress = base.actors.vendor_vision.address;
    assert.throws(() => validateR10OperationManifest(mWrongVendor), /field 'vendorAddress'/);

    const mWrongAmount = cloneJson(base);
    mWrongAmount.operations[6].amountStroops = "1500000";
    assert.throws(() => validateR10OperationManifest(mWrongAmount), /field 'amountStroops'/);

    const mWrongGrant = cloneJson(base);
    mWrongGrant.operations[6].grantId = "secondary_vision";
    assert.throws(() => validateR10OperationManifest(mWrongGrant), /field 'grantId'/);

    const mWrongInvoice = cloneJson(base);
    mWrongInvoice.operations[6].invoiceId = "f".repeat(64);
    assert.throws(() => validateR10OperationManifest(mWrongInvoice), /field 'invoiceId'/);

    const mWrongTopInvoice = cloneJson(base);
    mWrongTopInvoice.invoices.PRIMARY_A = "e".repeat(64);
    assert.throws(() => validateR10OperationManifest(mWrongTopInvoice), /RESCUE_INVOICES/);

    const mHighFee = cloneJson(base);
    mHighFee.operations[3].maxResourceFeeStroops = "99000000";
    assert.throws(() => validateR10OperationManifest(mHighFee), /exceeds policy/);

    const mMissingFee = cloneJson(base);
    delete mMissingFee.operations[3].maxInclusionFeeStroops;
    assert.throws(() => validateR10OperationManifest(mMissingFee), /Fee limit missing/);

    const mBadProbe = cloneJson(base);
    mBadProbe.operations[8].notARejectedOnChainTransaction = false;
    assert.throws(() => validateR10OperationManifest(mBadProbe), /notARejectedOnChainTransaction/);

    const mExternalDelivery = cloneJson(base);
    mExternalDelivery.deliveryEvidencePolicy.externalApiDeliveryClaimed = true;
    assert.throws(() => validateR10OperationManifest(mExternalDelivery), /local_svg_artifact_only/);
  });

  it("ensures preflight wording says 6 unsigned probes and runner entrypoint delegates strictly to r10-runner.mjs", () => {
    const preflightSrc = fs.readFileSync(PREFLIGHT_PATH, "utf8");
    assert.match(preflightSrc, /14 signed Testnet transactions \+ 6 non-submitting \(--send=no\) guardrail probes/);
    assert.doesNotMatch(preflightSrc, /14 signed Testnet transactions \+ 5 non-submitting/);

    const sh = fs.readFileSync(RUNNER_SH_PATH, "utf8");
    assert.match(sh, /--confirm-owner-approved-testnet-write/);
    assert.match(sh, /exec node "\$SCRIPT_DIR\/r10-runner\.mjs" "\$@"/);
    assert.ok(!sh.includes("\r\n"), "run-r10-rescue.sh must use LF line endings");

    const runnerSrc = fs.readFileSync(RUNNER_MJS_PATH, "utf8");
    assert.doesNotMatch(runnerSrc, /python\s+-c/);
  });
});
