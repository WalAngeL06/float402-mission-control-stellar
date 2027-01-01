import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { importReconcileReport } from "./reconcile-import.ts";

const R15_IDS = {
  contractId: "CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ",
  assetContractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
};

const VENDOR_A = "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2";
const VENDOR_B = "GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL";

const CANONICAL_R15_REPORT = {
  scope: "Stellar Testnet RPC check by transaction hash",
  contract: R15_IDS.contractId,
  asset: R15_IDS.assetContractId,
  check: {
    checkedAt: "2026-12-31T13:38:00.235Z",
    results: [
      {
        hash: "04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36",
        status: "verified",
        payment: {
          id: "f32b1390386d086044d6a52b47f90232bb26e5d9da5754c8fbc8fecc4f603ebf",
          hash: "04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36",
          to: VENDOR_A,
          amount: "0.12",
          ledger: 6494331,
        },
        latestLedger: 6540121,
      },
      {
        hash: "24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9",
        status: "verified",
        payment: {
          id: "2fe0e060095f23be7af4c9cbee41a0b251628a8c59b65f941c66997d39bc1ecb",
          hash: "24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9",
          to: VENDOR_B,
          amount: "0.10",
          ledger: 6494332,
        },
        latestLedger: 6540121,
      },
      {
        hash: "31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619",
        status: "verified",
        payment: {
          id: "7cf97165767679ba9c6ac7b04b99562c7e5ddac1602d6972c85a27cce7a2cefc",
          hash: "31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619",
          to: VENDOR_A,
          amount: "0.08",
          ledger: 6494334,
        },
        latestLedger: 6540121,
      },
    ],
  },
  partial: false,
  sample: false,
  rows: [
    {
      ref: "INV-42",
      to: VENDOR_A,
      amount: "0.12",
      invoice: "f32b1390386d086044d6a52b47f90232bb26e5d9da5754c8fbc8fecc4f603ebf",
      tx: "04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36",
      status: "Matched",
      evidence: [
        {
          id: "f32b1390386d086044d6a52b47f90232bb26e5d9da5754c8fbc8fecc4f603ebf",
          hash: "04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36",
          to: VENDOR_A,
          amount: "0.12",
          ledger: 6494331,
        },
      ],
      reviewed: true,
    },
    {
      ref: "INV-43",
      to: VENDOR_A,
      amount: "0.08",
      invoice: "",
      tx: "",
      status: "Possible payment",
      evidence: [
        {
          id: "7cf97165767679ba9c6ac7b04b99562c7e5ddac1602d6972c85a27cce7a2cefc",
          hash: "31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619",
          to: VENDOR_A,
          amount: "0.08",
          ledger: 6494334,
        },
      ],
      reviewed: false,
    },
  ],
  unmatchedPayments: [
    {
      id: "2fe0e060095f23be7af4c9cbee41a0b251628a8c59b65f941c66997d39bc1ecb",
      hash: "24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9",
      to: VENDOR_B,
      amount: "0.10",
      ledger: 6494332,
    },
    {
      id: "7cf97165767679ba9c6ac7b04b99562c7e5ddac1602d6972c85a27cce7a2cefc",
      hash: "31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619",
      to: VENDOR_A,
      amount: "0.08",
      ledger: 6494334,
    },
  ],
};

function cloneReport<T>(obj: T): T {
  return structuredClone(obj);
}

test("exact R15-report.json classification: INV-42 settled_excluded (1_200_000n), INV-43 reserved_day0 (800_000n), unmatchedPayments warning", () => {
  const externalPath = process.env.R15_REPORT_PATH;
  const payload =
    externalPath && fs.existsSync(externalPath)
      ? JSON.parse(fs.readFileSync(externalPath, "utf8"))
      : cloneReport(CANONICAL_R15_REPORT);

  const summary = importReconcileReport(payload, R15_IDS);

  assert.equal(summary.settledCount, 1);
  assert.equal(summary.settledStroops, 1_200_000n);
  assert.equal(summary.reservedCount, 1);
  assert.equal(summary.reservedStroops, 800_000n);
  assert.equal(summary.unmatchedPaymentCount, 2);
  assert.equal(summary.unmatchedPaymentStroops, 1_800_000n);
  assert.equal(summary.partial, false);
  assert.equal(summary.liveVerified, true);
  assert.equal(summary.checkedAt, "2026-12-31T13:38:00.235Z");

  assert.equal(summary.items.length, 2);
  assert.equal(summary.items[0]?.ref, "INV-42");
  assert.equal(summary.items[0]?.amountStroops, 1_200_000n);
  assert.equal(summary.items[0]?.classification, "settled_excluded");
  assert.equal(summary.items[1]?.ref, "INV-43");
  assert.equal(summary.items[1]?.amountStroops, 800_000n);
  assert.equal(summary.items[1]?.classification, "reserved_day0");

  assert.equal(summary.warnings.length, 1);
  assert.match(summary.warnings[0] ?? "", /unmatched on-chain/i);
});

test("duplicate tx hash claimed across two Matched + reviewed rows reserves the second claim at Day 0", () => {
  const report = cloneReport(CANONICAL_R15_REPORT);
  const firstRow = cloneReport(report.rows[0]);
  const duplicateClaimUpper = {
    ...cloneReport(report.rows[0]),
    ref: "INV-42-DUP",
    tx: firstRow.tx.toUpperCase(),
  };
  report.rows = [firstRow, duplicateClaimUpper];

  const summary = importReconcileReport(report, R15_IDS);
  assert.equal(summary.settledCount, 1);
  assert.equal(summary.settledStroops, 1_200_000n);
  assert.equal(summary.reservedCount, 1);
  assert.equal(summary.reservedStroops, 1_200_000n);
  assert.equal(summary.items[0]?.classification, "settled_excluded");
  assert.equal(summary.items[1]?.classification, "reserved_day0");
  assert.ok(summary.warnings.some((w) => /duplicate transaction hash/i.test(w)));
});

test("Matched row with reviewed: false is classified reserved_day0", () => {
  const report = cloneReport(CANONICAL_R15_REPORT);
  report.rows[0].reviewed = false;

  const summary = importReconcileReport(report, R15_IDS);
  assert.equal(summary.settledCount, 0);
  assert.equal(summary.settledStroops, 0n);
  assert.equal(summary.reservedCount, 2);
  assert.equal(summary.reservedStroops, 2_000_000n);
  assert.equal(summary.items[0]?.classification, "reserved_day0");
  assert.match(summary.items[0]?.reason ?? "", /human-reviewed/i);
});

test("tampered evidence amount, recipient, identifiers, evidence count, or failed RPC check never count as settled", () => {
  // 1. Tampered evidence amount (valid decimal but != row.amount) -> fails closed to reserved_day0
  const wrongEvAmount = cloneReport(CANONICAL_R15_REPORT);
  wrongEvAmount.rows[0].evidence[0].amount = "0.10";
  const resAmt = importReconcileReport(wrongEvAmount, R15_IDS);
  assert.equal(resAmt.settledCount, 0);
  assert.equal(resAmt.settledStroops, 0n);
  assert.equal(resAmt.items[0]?.classification, "reserved_day0");
  assert.equal(resAmt.reservedStroops, 2_000_000n);
  assert.ok(resAmt.warnings.some((w) => /failed settlement proof verification/i.test(w)));

  // 2. Tampered evidence recipient (valid G... account != row.to) -> fails closed to reserved_day0
  const wrongEvRecipient = cloneReport(CANONICAL_R15_REPORT);
  wrongEvRecipient.rows[0].evidence[0].to = VENDOR_B;
  const resTo = importReconcileReport(wrongEvRecipient, R15_IDS);
  assert.equal(resTo.settledCount, 0);
  assert.equal(resTo.settledStroops, 0n);
  assert.equal(resTo.items[0]?.classification, "reserved_day0");
  assert.equal(resTo.reservedStroops, 2_000_000n);

  // 3. Tampered evidence tx hash / missing row invoice hex / multiple evidence entries -> reserved_day0
  const wrongEvHash = cloneReport(CANONICAL_R15_REPORT);
  wrongEvHash.rows[0].evidence[0].hash =
    "31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619";
  assert.equal(importReconcileReport(wrongEvHash, R15_IDS).settledCount, 0);

  const missingInvoice = cloneReport(CANONICAL_R15_REPORT);
  missingInvoice.rows[0].invoice = "";
  assert.equal(importReconcileReport(missingInvoice, R15_IDS).settledCount, 0);

  const doubleEvidence = cloneReport(CANONICAL_R15_REPORT);
  doubleEvidence.rows[0].evidence.push(cloneReport(doubleEvidence.rows[0].evidence[0]));
  assert.equal(importReconcileReport(doubleEvidence, R15_IDS).settledCount, 0);

  // 4. RPC check marks tx as failed or RPC verified payment disagrees with tampered row+evidence
  const failedRpc = cloneReport(CANONICAL_R15_REPORT);
  failedRpc.check.results[0].status = "failed";
  delete (failedRpc.check.results[0] as { payment?: unknown }).payment;
  const resRpcFail = importReconcileReport(failedRpc, R15_IDS);
  assert.equal(resRpcFail.settledCount, 0);
  assert.equal(resRpcFail.items[0]?.classification, "reserved_day0");

  const mismatchedRpcPayment = cloneReport(CANONICAL_R15_REPORT);
  mismatchedRpcPayment.rows[0].amount = "9.99";
  mismatchedRpcPayment.rows[0].evidence[0].amount = "9.99";
  const resRpcMismatch = importReconcileReport(mismatchedRpcPayment, R15_IDS);
  assert.equal(resRpcMismatch.settledCount, 0);
  assert.equal(resRpcMismatch.reservedStroops, 100_700_000n);
});

test("historical snapshot and partial RPC flags set liveVerified/partial and emit warnings", () => {
  const historical = cloneReport(CANONICAL_R15_REPORT);
  (historical as { check: unknown }).check = null;
  historical.partial = true;
  historical.unmatchedPayments = [];

  const summary = importReconcileReport(historical, R15_IDS);
  assert.equal(summary.liveVerified, false);
  assert.equal(summary.checkedAt, null);
  assert.equal(summary.partial, true);
  assert.equal(summary.settledCount, 1);
  assert.equal(summary.settledStroops, 1_200_000n);
  assert.equal(summary.unmatchedPaymentCount, 0);
  assert.equal(summary.unmatchedPaymentStroops, 0n);
  assert.ok(summary.warnings.some((w) => /historical snapshot proof/i.test(w)));
  assert.ok(summary.warnings.some((w) => /partial rpc check/i.test(w)));
});

test("fail closed on wrong contract/asset, sample: true, secret keys, malformed amounts, and bad structures", () => {
  // Non-object / array raw inputs
  for (const badRaw of [null, undefined, "{}", 42, []]) {
    assert.throws(() => importReconcileReport(badRaw, R15_IDS));
  }

  // Wrong contractId or assetContractId
  assert.throws(
    () =>
      importReconcileReport(CANONICAL_R15_REPORT, {
        contractId: R15_IDS.assetContractId,
        assetContractId: R15_IDS.assetContractId,
      }),
    /contract does not match/i,
  );
  assert.throws(
    () =>
      importReconcileReport(CANONICAL_R15_REPORT, {
        contractId: R15_IDS.contractId,
        assetContractId: R15_IDS.contractId,
      }),
    /asset does not match/i,
  );

  // Demo sample batch rejected
  const sampleReport = { ...cloneReport(CANONICAL_R15_REPORT), sample: true };
  assert.throws(() => importReconcileReport(sampleReport, R15_IDS), /sample/i);

  // Embedded Stellar S... secret key anywhere in payload rejected
  const syntheticSecret = "S" + "A".repeat(55);
  const secretInRow = cloneReport(CANONICAL_R15_REPORT);
  secretInRow.rows[0].ref = syntheticSecret;
  assert.throws(() => importReconcileReport(secretInRow, R15_IDS), /secret-shaped/i);

  const secretInScope = { ...cloneReport(CANONICAL_R15_REPORT), scope: `note ${syntheticSecret}` };
  assert.throws(() => importReconcileReport(secretInScope, R15_IDS), /secret-shaped/i);

  // Empty or >300 rows, or >300 unmatchedPayments rejected
  assert.throws(
    () => importReconcileReport({ ...cloneReport(CANONICAL_R15_REPORT), rows: [] }, R15_IDS),
    /1 to 300/i,
  );
  const oversizedRows = Array.from({ length: 301 }, (_, i) => ({
    ...cloneReport(CANONICAL_R15_REPORT.rows[1]),
    ref: `INV-${i}`,
  }));
  assert.throws(
    () =>
      importReconcileReport({ ...cloneReport(CANONICAL_R15_REPORT), rows: oversizedRows }, R15_IDS),
    /1 to 300/i,
  );

  // Malformed, zero, negative, >7-decimal, or >12-digit amounts in rows, evidence, or unmatchedPayments
  for (const badAmount of [
    "",
    "0",
    "0.00",
    "0.0000000",
    "-0.12",
    "0.00000001",
    "1000000000000",
    "00.12",
    "0,12",
    "1e2",
    " 0.12",
    "0.12 ",
  ]) {
    const badRowAmt = cloneReport(CANONICAL_R15_REPORT);
    badRowAmt.rows[0].amount = badAmount;
    assert.throws(() => importReconcileReport(badRowAmt, R15_IDS));

    const badEvAmt = cloneReport(CANONICAL_R15_REPORT);
    badEvAmt.rows[0].evidence[0].amount = badAmount;
    assert.throws(() => importReconcileReport(badEvAmt, R15_IDS));

    const badUnmatchedAmt = cloneReport(CANONICAL_R15_REPORT);
    badUnmatchedAmt.unmatchedPayments[0].amount = badAmount;
    assert.throws(() => importReconcileReport(badUnmatchedAmt, R15_IDS));
  }

  // Tampered invalid vendor StrKey in row or evidence fails closed
  const badEvTo = cloneReport(CANONICAL_R15_REPORT);
  badEvTo.rows[0].evidence[0].to = "GINVALIDACCOUNTKEY";
  assert.throws(() => importReconcileReport(badEvTo, R15_IDS));
});
