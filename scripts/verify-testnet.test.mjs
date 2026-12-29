import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  Account,
  Address,
  Contract,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import {
  CANONICAL_V2_CONFIG,
  assertEvidenceMatchesCanonicalConfig,
  deriveContractIdFromPreimage,
  verifyAllEvidence,
  verifyContractReadback,
  verifyLifecycleAndTransfers,
  verifyPostCloseProbes,
  verifyRejectedSimulations,
  verifyWasmHash,
} from "./verify-testnet.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

function makeContractEvent(contractId, topics, data) {
  return new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(),
    contractId: new xdr.ContractId(StrKey.decodeContract(contractId)),
    type: xdr.ContractEventType.contract,
    body: xdr.ContractEventBody.v0(
      new xdr.ContractEventV0({
        topics,
        data,
      }),
    ),
  });
}

function makeSacTransferEvent(assetContractId, from, to, sep11Asset, amount) {
  return makeContractEvent(
    assetContractId,
    [
      nativeToScVal("transfer", { type: "symbol" }),
      new Address(from).toScVal(),
      new Address(to).toScVal(),
      nativeToScVal(sep11Asset, { type: "string" }),
    ],
    nativeToScVal(amount, { type: "i128" }),
  );
}

function wrapEventsV4(events) {
  return xdr.TransactionMeta.v4(
    new xdr.TransactionMetaV4({
      ext: xdr.ExtensionPoint.v0(),
      txChangesBefore: [],
      operations: [
        new xdr.OperationMetaV2({
          ext: xdr.ExtensionPoint.v0(),
          changes: [],
          events,
        }),
      ],
      txChangesAfter: [],
      sorobanMeta: null,
      events: [],
      diagnosticEvents: [],
    }),
  );
}

function wrapEventsV3(events) {
  return xdr.TransactionMeta.v3(
    new xdr.TransactionMetaV3({
      ext: xdr.ExtensionPoint.v0(),
      txChangesBefore: [],
      operations: [],
      txChangesAfter: [],
      sorobanMeta: new xdr.SorobanTransactionMeta({
        ext: xdr.SorobanTransactionMetaExt.v0(),
        events,
        returnValue: xdr.ScVal.scvVoid(),
        diagnosticEvents: [],
      }),
    }),
  );
}

function makeSuccessResult() {
  return new xdr.TransactionResult({
    feeCharged: xdr.Int64.fromString("100"),
    result: xdr.TransactionResultResult.txSuccess([]),
    ext: xdr.TransactionResultExt.v0(),
  });
}

function buildTx(sourceAddr, seq, operation, networkPassphrase = Networks.TESTNET) {
  return new TransactionBuilder(new Account(sourceAddr, seq), {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(operation)
    .setTimeout(30)
    .build();
}

function buildSyntheticFixture({ metaVersion = 4 } = {}) {
  const wasmBytes = Buffer.from("0061736d01000000-synthetic-mission-vault-v2", "utf8");
  const wasmHash = crypto.createHash("sha256").update(wasmBytes).digest("hex");
  const salt = Buffer.alloc(32, 0x42);

  const owner = CANONICAL_V2_CONFIG.actors.owner;
  const manager = CANONICAL_V2_CONFIG.actors.manager;
  const research = CANONICAL_V2_CONFIG.actors.research;
  const vision = CANONICAL_V2_CONFIG.actors.vision;
  const vendorResearch = CANONICAL_V2_CONFIG.actors.vendor_research;
  const vendorVision = CANONICAL_V2_CONFIG.actors.vendor_vision;
  const assetContractId = CANONICAL_V2_CONFIG.assetContractId;
  const assetSep11 = CANONICAL_V2_CONFIG.assetSep11;

  const contractIdPreimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({
      address: new Address(owner).toScAddress(),
      salt,
    }),
  );
  const contractId = deriveContractIdFromPreimage(contractIdPreimage, Networks.TESTNET);

  const config = {
    ...CANONICAL_V2_CONFIG,
    contractId,
    wasmHash,
    wasmByteLength: wasmBytes.length,
  };

  const inv1Bytes = crypto.createHash("sha256").update("float402:stellar:v2:research:01").digest();
  const inv2Bytes = crypto.createHash("sha256").update("float402:stellar:v2:vision:01").digest();
  const inv5Bytes = crypto.createHash("sha256").update("float402:stellar:v2:research:02").digest();

  const wrapEvents = metaVersion === 3 ? wrapEventsV3 : wrapEventsV4;
  const contract = new Contract(contractId);

  const stepSpecs = [
    {
      stage: "0",
      action: "wasm_upload",
      label: "Upload WASM",
      actor: "owner",
      amountStroops: null,
      ledger: 1001,
      tx: buildTx(owner, "1", Operation.uploadContractWasm({ wasm: wasmBytes })),
      events: [],
    },
    {
      stage: "0",
      action: "deploy",
      label: "Deploy v2",
      actor: "owner",
      amountStroops: null,
      ledger: 1002,
      tx: buildTx(
        owner,
        "2",
        Operation.createCustomContract({
          address: new Address(owner),
          wasmHash: Buffer.from(wasmHash, "hex"),
          salt,
          constructorArgs: [
            new Address(owner).toScVal(),
            new Address(manager).toScVal(),
            new Address(assetContractId).toScVal(),
            nativeToScVal(config.missionExpiry, { type: "u64" }),
          ],
        }),
      ),
      events: [
        makeContractEvent(
          contractId,
          [nativeToScVal("mission_initialized", { type: "symbol" })],
          nativeToScVal(true),
        ),
      ],
    },
    {
      stage: "1",
      action: "approve_pair",
      label: "Approve research pair",
      actor: "owner",
      grantId: "research",
      vendor: "vendor_research",
      amountStroops: null,
      ledger: 1003,
      tx: buildTx(
        owner,
        "3",
        contract.call("approve_pair", new Address(research).toScVal(), new Address(vendorResearch).toScVal()),
      ),
      events: [],
    },
    {
      stage: "1",
      action: "approve_pair",
      label: "Approve vision pair",
      actor: "owner",
      grantId: "vision",
      vendor: "vendor_vision",
      amountStroops: null,
      ledger: 1004,
      tx: buildTx(
        owner,
        "4",
        contract.call("approve_pair", new Address(vision).toScVal(), new Address(vendorVision).toScVal()),
      ),
      events: [],
    },
    {
      stage: "1",
      action: "fund",
      label: "Fund 1.00 USDC",
      actor: "owner",
      amountStroops: "10000000",
      ledger: 1005,
      tx: buildTx(owner, "5", contract.call("fund", nativeToScVal(10_000_000n, { type: "i128" }))),
      events: [makeSacTransferEvent(assetContractId, owner, contractId, assetSep11, 10_000_000n)],
    },
    {
      stage: "1",
      action: "grant",
      label: "Grant research",
      actor: "manager",
      grantId: "research",
      amountStroops: "4000000",
      ledger: 1006,
      tx: buildTx(
        manager,
        "1",
        contract.call(
          "grant",
          nativeToScVal("research", { type: "symbol" }),
          new Address(research).toScVal(),
          new Address(vendorResearch).toScVal(),
          nativeToScVal(4_000_000n, { type: "i128" }),
          nativeToScVal(2_000_000n, { type: "i128" }),
          nativeToScVal(config.grantExpiry, { type: "u64" }),
        ),
      ),
      events: [],
    },
    {
      stage: "1",
      action: "grant",
      label: "Grant vision",
      actor: "manager",
      grantId: "vision",
      amountStroops: "3000000",
      ledger: 1007,
      tx: buildTx(
        manager,
        "2",
        contract.call(
          "grant",
          nativeToScVal("vision", { type: "symbol" }),
          new Address(vision).toScVal(),
          new Address(vendorVision).toScVal(),
          nativeToScVal(3_000_000n, { type: "i128" }),
          nativeToScVal(2_500_000n, { type: "i128" }),
          nativeToScVal(config.grantExpiry, { type: "u64" }),
        ),
      ),
      events: [],
    },
    {
      stage: "2",
      action: "pay",
      label: "Pay research 1",
      actor: "research",
      grantId: "research",
      vendor: "vendor_research",
      invoiceId: inv1Bytes.toString("hex"),
      amountStroops: "1200000",
      ledger: 1008,
      tx: buildTx(
        research,
        "1",
        contract.call(
          "pay",
          nativeToScVal("research", { type: "symbol" }),
          nativeToScVal(inv1Bytes, { type: "bytes" }),
          new Address(vendorResearch).toScVal(),
          nativeToScVal(1_200_000n, { type: "i128" }),
        ),
      ),
      events: [makeSacTransferEvent(assetContractId, contractId, vendorResearch, assetSep11, 1_200_000n)],
    },
    {
      stage: "2",
      action: "pay",
      label: "Pay vision 1",
      actor: "vision",
      grantId: "vision",
      vendor: "vendor_vision",
      invoiceId: inv2Bytes.toString("hex"),
      amountStroops: "1000000",
      ledger: 1009,
      tx: buildTx(
        vision,
        "1",
        contract.call(
          "pay",
          nativeToScVal("vision", { type: "symbol" }),
          nativeToScVal(inv2Bytes, { type: "bytes" }),
          new Address(vendorVision).toScVal(),
          nativeToScVal(1_000_000n, { type: "i128" }),
        ),
      ),
      events: [makeSacTransferEvent(assetContractId, contractId, vendorVision, assetSep11, 1_000_000n)],
    },
    {
      stage: "4",
      action: "pay",
      label: "Pay research 2",
      actor: "research",
      grantId: "research",
      vendor: "vendor_research",
      invoiceId: inv5Bytes.toString("hex"),
      amountStroops: "800000",
      ledger: 1011,
      tx: buildTx(
        research,
        "2",
        contract.call(
          "pay",
          nativeToScVal("research", { type: "symbol" }),
          nativeToScVal(inv5Bytes, { type: "bytes" }),
          new Address(vendorResearch).toScVal(),
          nativeToScVal(800_000n, { type: "i128" }),
        ),
      ),
      events: [makeSacTransferEvent(assetContractId, contractId, vendorResearch, assetSep11, 800_000n)],
    },
    {
      stage: "5",
      action: "close",
      label: "Close mission",
      actor: "owner",
      amountStroops: "7000000",
      ledger: 1012,
      tx: buildTx(owner, "6", contract.call("close")),
      events: [makeSacTransferEvent(assetContractId, contractId, owner, assetSep11, 7_000_000n)],
    },
  ];

  const confirmedTxs = [];
  const txRecordsByHash = new Map();
  for (const spec of stepSpecs) {
    const txHash = Buffer.from(spec.tx.hash()).toString("hex");
    confirmedTxs.push({
      stage: spec.stage,
      action: spec.action,
      label: spec.label,
      actor: spec.actor,
      ...(spec.grantId !== undefined && { grantId: spec.grantId }),
      ...(spec.vendor !== undefined && { vendor: spec.vendor }),
      ...(spec.invoiceId !== undefined && { invoiceId: spec.invoiceId }),
      txHash,
      amountStroops: spec.amountStroops,
    });
    txRecordsByHash.set(txHash, {
      status: "SUCCESS",
      txHash,
      ledger: spec.ledger,
      createdAt: 1798495276 + spec.ledger,
      envelopeXdr: spec.tx.toEnvelope().toXDR("base64"),
      resultXdr: makeSuccessResult().toXDR("base64"),
      resultMetaXdr: wrapEvents(spec.events).toXDR("base64"),
    });
  }

  const evidenceJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, "evidence", "testnet-run.json"), "utf8"),
  );

  return {
    config,
    wasmBytes,
    instance: {
      executable: {
        type: "contractExecutableWasm",
        value: { value: Buffer.from(wasmHash, "hex") },
      },
    },
    confirmedTxs,
    txRecordsByHash,
    rejectedSimulations: evidenceJson.rejectedSimulations.map((r) => ({
      ...r,
      historicalCommand: r.historicalCommand.replaceAll(CANONICAL_V2_CONFIG.contractId, contractId),
    })),
    status: {
      owner,
      manager,
      asset: assetContractId,
      mission_expiry: config.missionExpiry,
      status: 2,
      funded: 10_000_000n,
      spent: 3_000_000n,
      unlocked: 0n,
      active_allocated: 0n,
      refunded: 7_000_000n,
      grant_count: 2,
      actual_token_balance: 0n,
      untracked_surplus: 0n,
      expired: false,
    },
    grants: CANONICAL_V2_CONFIG.expectedGrants.map((g) => ({ ...g })),
    approvedPairs: CANONICAL_V2_CONFIG.expectedApprovedPairs.map((p) => ({ ...p })),
    vaultSacBalance: 0n,
    stepSpecs,
  };
}

describe("verify-testnet fail-closed XDR & SAC transfer verification", () => {
  it("verifies full 11-tx lifecycle and derives historical transfer deltas from resultMetaXdr (v4 & v3)", () => {
    for (const metaVersion of [4, 3]) {
      const fx = buildSyntheticFixture({ metaVersion });
      const res = verifyAllEvidence({
        netPassphrase: Networks.TESTNET,
        instance: fx.instance,
        liveWasmBytes: fx.wasmBytes,
        confirmedTxs: fx.confirmedTxs,
        txRecordsByHash: fx.txRecordsByHash,
        rejectedSimulations: fx.rejectedSimulations,
        status: fx.status,
        grants: fx.grants,
        approvedPairs: fx.approvedPairs,
        vaultSacBalance: fx.vaultSacBalance,
        config: fx.config,
      });
      assert.equal(res.wasmInfo.wasmHashMatches, true);
      assert.equal(res.verifiedTxs.length, 11);
      assert.equal(res.historicalTransfers.length, 5);
      assert.deepEqual(res.historicalTransferDeltasStroops, {
        vault: "0",
        owner: "-3000000",
        vendor_research: "2000000",
        vendor_vision: "1000000",
      });
      assert.equal(res.historicalTransferTotalStroops, "20000000");
    }
  });

  it("checks evidence/testnet-run.json & verified-rpc-snapshot.json byte identity with web/src/data/", () => {
    const runEvidence = fs.readFileSync(path.join(ROOT, "evidence", "testnet-run.json"));
    const runWeb = fs.readFileSync(path.join(ROOT, "web", "src", "data", "testnet-run.json"));
    assert.equal(Buffer.compare(runEvidence, runWeb), 0);

    const snapEvidence = fs.readFileSync(path.join(ROOT, "evidence", "verified-rpc-snapshot.json"));
    const snapWeb = fs.readFileSync(path.join(ROOT, "web", "src", "data", "verified-rpc-snapshot.json"));
    assert.equal(Buffer.compare(snapEvidence, snapWeb), 0);

    const parsedRun = JSON.parse(runEvidence.toString("utf8"));
    assertEvidenceMatchesCanonicalConfig(parsedRun, CANONICAL_V2_CONFIG);
    verifyRejectedSimulations(parsedRun.rejectedSimulations, CANONICAL_V2_CONFIG);
    verifyPostCloseProbes(parsedRun.postCloseUnsignedProbes, CANONICAL_V2_CONFIG);
  });

  it("fails on duplicate transaction hash (Set.size !== 11)", () => {
    const fx = buildSyntheticFixture();
    fx.confirmedTxs[3] = { ...fx.confirmedTxs[2] };
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          config: fx.config,
        }),
      /Duplicate or invalid tx hashes/,
    );
  });

  it("fails when two valid transactions are swapped", () => {
    const fx = buildSyntheticFixture();
    const tmp = fx.confirmedTxs[2];
    fx.confirmedTxs[2] = fx.confirmedTxs[3];
    fx.confirmedTxs[3] = tmp;
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          config: fx.config,
        }),
      /Decoded XDR args mismatch/,
    );
  });

  it("fails when XDR invocation amount or JSON amount is altered", () => {
    const fx = buildSyntheticFixture();
    const tamperedTx = buildTx(
      fx.config.actors.research,
      "2",
      new Contract(fx.config.contractId).call(
        "pay",
        nativeToScVal("research", { type: "symbol" }),
        nativeToScVal(
          crypto.createHash("sha256").update("float402:stellar:v2:research:02").digest(),
          { type: "bytes" },
        ),
        new Address(fx.config.actors.vendor_research).toScVal(),
        nativeToScVal(800_001n, { type: "i128" }),
      ),
    );
    const oldHash = fx.confirmedTxs[9].txHash;
    const newHash = Buffer.from(tamperedTx.hash()).toString("hex");
    fx.confirmedTxs[9].txHash = newHash;
    const oldRec = fx.txRecordsByHash.get(oldHash);
    fx.txRecordsByHash.set(newHash, {
      ...oldRec,
      txHash: newHash,
      envelopeXdr: tamperedTx.toEnvelope().toXDR("base64"),
    });
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          config: fx.config,
        }),
      /Decoded XDR args mismatch/,
    );
  });

  it("fails when transaction source actor / role is wrong (e.g. Owner executes Manager grant)", () => {
    const fx = buildSyntheticFixture();
    const wrongSourceTx = buildTx(
      fx.config.actors.owner,
      "99",
      new Contract(fx.config.contractId).call(
        "grant",
        nativeToScVal("research", { type: "symbol" }),
        new Address(fx.config.actors.research).toScVal(),
        new Address(fx.config.actors.vendor_research).toScVal(),
        nativeToScVal(4_000_000n, { type: "i128" }),
        nativeToScVal(2_000_000n, { type: "i128" }),
        nativeToScVal(fx.config.grantExpiry, { type: "u64" }),
      ),
    );
    const oldHash = fx.confirmedTxs[5].txHash;
    const newHash = Buffer.from(wrongSourceTx.hash()).toString("hex");
    fx.confirmedTxs[5].txHash = newHash;
    const oldRec = fx.txRecordsByHash.get(oldHash);
    fx.txRecordsByHash.set(newHash, {
      ...oldRec,
      txHash: newHash,
      envelopeXdr: wrongSourceTx.toEnvelope().toXDR("base64"),
    });
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          config: fx.config,
        }),
      /Source actor mismatch/,
    );
  });

  it("fails when invoked contract ID does not match expected MissionVault contract", () => {
    const fx = buildSyntheticFixture();
    const otherContract = StrKey.encodeContract(Buffer.alloc(32, 0xaa));
    const wrongContractTx = buildTx(
      fx.config.actors.owner,
      "5",
      new Contract(otherContract).call("fund", nativeToScVal(10_000_000n, { type: "i128" })),
    );
    const oldHash = fx.confirmedTxs[4].txHash;
    const newHash = Buffer.from(wrongContractTx.hash()).toString("hex");
    fx.confirmedTxs[4].txHash = newHash;
    const oldRec = fx.txRecordsByHash.get(oldHash);
    fx.txRecordsByHash.set(newHash, {
      ...oldRec,
      txHash: newHash,
      envelopeXdr: wrongContractTx.toEnvelope().toXDR("base64"),
    });
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          config: fx.config,
        }),
      /Contract ID mismatch/,
    );
  });

  it("fails when ledgers are not strictly ascending across the 11 lifecycle steps", () => {
    const fx = buildSyntheticFixture();
    const rec = fx.txRecordsByHash.get(fx.confirmedTxs[6].txHash);
    rec.ledger = fx.txRecordsByHash.get(fx.confirmedTxs[5].txHash).ledger;
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          config: fx.config,
        }),
      /Strict ascending ledger order violated/,
    );
  });

  it("fails when a USDC SAC transfer event in resultMetaXdr is missing or altered", () => {
    const fxMissing = buildSyntheticFixture();
    const closeHash = fxMissing.confirmedTxs[10].txHash;
    fxMissing.txRecordsByHash.get(closeHash).resultMetaXdr = wrapEventsV4([]).toXDR("base64");
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fxMissing.confirmedTxs,
          txRecordsByHash: fxMissing.txRecordsByHash,
          config: fxMissing.config,
        }),
      /Expected exactly 1 SAC transfer event/,
    );

    const fxAltered = buildSyntheticFixture();
    const fundHash = fxAltered.confirmedTxs[4].txHash;
    fxAltered.txRecordsByHash.get(fundHash).resultMetaXdr = wrapEventsV4([
      makeSacTransferEvent(
        fxAltered.config.assetContractId,
        fxAltered.config.actors.owner,
        fxAltered.config.contractId,
        fxAltered.config.assetSep11,
        9_999_999n,
      ),
    ]).toXDR("base64");
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fxAltered.confirmedTxs,
          txRecordsByHash: fxAltered.txRecordsByHash,
          config: fxAltered.config,
        }),
      /SAC transfer mismatch/,
    );
  });

  it("fails on WASM hash mismatch (instance or live bytecode SHA-256)", () => {
    const fx = buildSyntheticFixture();
    assert.throws(
      () =>
        verifyWasmHash({
          instance: fx.instance,
          liveWasmBytes: Buffer.from("tampered-wasm", "utf8"),
          expectedWasmHash: fx.config.wasmHash,
          expectedByteLength: fx.config.wasmByteLength,
        }),
      /WASM hash mismatch/,
    );

    assert.throws(
      () =>
        verifyWasmHash({
          instance: {
            executable: {
              type: "contractExecutableWasm",
              value: { value: Buffer.alloc(32, 0x11) },
            },
          },
          liveWasmBytes: fx.wasmBytes,
          expectedWasmHash: fx.config.wasmHash,
          expectedByteLength: fx.config.wasmByteLength,
        }),
      /WASM hash mismatch/,
    );
  });

  it("fails on wrong network passphrase or vault SAC balance mismatch, while ignoring wallet balance drift", () => {
    const fx = buildSyntheticFixture();
    assert.throws(
      () =>
        verifyAllEvidence({
          netPassphrase: Networks.PUBLIC,
          instance: fx.instance,
          liveWasmBytes: fx.wasmBytes,
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          rejectedSimulations: fx.rejectedSimulations,
          status: fx.status,
          grants: fx.grants,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: fx.vaultSacBalance,
          config: fx.config,
        }),
      /Unexpected network passphrase/,
    );

    assert.throws(
      () =>
        verifyAllEvidence({
          netPassphrase: Networks.TESTNET,
          instance: fx.instance,
          liveWasmBytes: fx.wasmBytes,
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          rejectedSimulations: fx.rejectedSimulations,
          status: fx.status,
          grants: fx.grants,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: 1n,
          config: fx.config,
        }),
      /Vault SAC balance mismatch/,
    );
  });

  it("fails when pay R1 and pay R2 are swapped even if ledgers are reassigned ascending", () => {
    const fxSwappedLabelsAndLedgers = buildSyntheticFixture();
    const payR1 = fxSwappedLabelsAndLedgers.confirmedTxs[7];
    const payR2 = fxSwappedLabelsAndLedgers.confirmedTxs[9];
    fxSwappedLabelsAndLedgers.confirmedTxs[7] = payR2;
    fxSwappedLabelsAndLedgers.confirmedTxs[9] = payR1;
    const recR1 = fxSwappedLabelsAndLedgers.txRecordsByHash.get(payR1.txHash);
    const recR2 = fxSwappedLabelsAndLedgers.txRecordsByHash.get(payR2.txHash);
    const origL1 = recR1.ledger;
    recR1.ledger = recR2.ledger;
    recR2.ledger = origL1;
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fxSwappedLabelsAndLedgers.confirmedTxs,
          txRecordsByHash: fxSwappedLabelsAndLedgers.txRecordsByHash,
          config: fxSwappedLabelsAndLedgers.config,
        }),
      /Decoded XDR args mismatch/,
    );
  });

  it("rejects unexpected SAC transfers on non-transfer actions, tampered rejectedSimulations, and canonical config overrides", () => {
    const fx = buildSyntheticFixture();
    const approveHash = fx.confirmedTxs[2].txHash;
    fx.txRecordsByHash.get(approveHash).resultMetaXdr = wrapEventsV4([
      makeSacTransferEvent(
        fx.config.assetContractId,
        fx.config.actors.owner,
        fx.config.contractId,
        fx.config.assetSep11,
        1_000n,
      ),
    ]).toXDR("base64");
    assert.throws(
      () =>
        verifyLifecycleAndTransfers({
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          config: fx.config,
        }),
      /Unexpected SAC transfer events/,
    );

    const badRejNoSend = structuredClone(fx.rejectedSimulations);
    badRejNoSend[0].historicalCommand = `${badRejNoSend[0].historicalCommand} --send=no`;
    assert.throws(
      () => verifyRejectedSimulations(badRejNoSend, fx.config),
      /must not falsely claim --send=no/,
    );

    const evidenceCopy = JSON.parse(
      fs.readFileSync(path.join(ROOT, "evidence", "testnet-run.json"), "utf8"),
    );
    evidenceCopy.actors.manager.address = CANONICAL_V2_CONFIG.actors.owner;
    assert.throws(
      () => assertEvidenceMatchesCanonicalConfig(evidenceCopy, CANONICAL_V2_CONFIG),
      /Evidence actor manager mismatch/,
    );
  });

  it("Astra Mutation 1: rejects copying one rejection record 5 times", () => {
    const fx = buildSyntheticFixture();
    const copiedFiveTimes = Array.from({ length: 5 }, () =>
      structuredClone(fx.rejectedSimulations[0]),
    );
    assert.throws(
      () => verifyRejectedSimulations(copiedFiveTimes, fx.config),
      /Duplicate rejectedSimulation action/,
    );
  });

  it("Astra Mutation 2: rejects fabricated rawError, errorCode, historicalCommand, or wrong authority", () => {
    const fx = buildSyntheticFixture();

    const badRaw = structuredClone(fx.rejectedSimulations);
    badRaw[0].rawError = "fabricated CLI output";
    assert.throws(() => verifyRejectedSimulations(badRaw, fx.config), /rawError mismatch/);

    const badCode = structuredClone(fx.rejectedSimulations);
    badCode[1].errorCode = "Error(Contract, #999) — FakeError";
    assert.throws(() => verifyRejectedSimulations(badCode, fx.config), /errorCode mismatch/);

    const badCmd = structuredClone(fx.rejectedSimulations);
    badCmd[3].historicalCommand = "stellar contract invoke --id FAKE -- close";
    assert.throws(
      () => verifyRejectedSimulations(badCmd, fx.config),
      /historicalCommand missing canonical arguments/,
    );

    const badActor = structuredClone(fx.rejectedSimulations);
    badActor[2].actor = "vision";
    assert.throws(() => verifyRejectedSimulations(badActor, fx.config), /actor mismatch/);
  });

  it("Astra Mutation 3: rejects fake active status, wrong grant ID/agent/cap, and empty approvedPairs objects", () => {
    const fx = buildSyntheticFixture();

    const activeStatus = { ...fx.status, status: 1 };
    assert.throws(
      () =>
        verifyContractReadback({
          status: activeStatus,
          grants: fx.grants,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: 0n,
          config: fx.config,
        }),
      /Contract status\.status mismatch/,
    );

    const wrongGrantId = fx.grants.map((g, i) =>
      i === 0 ? { ...g, grant_id: "spoofed_grant" } : g,
    );
    assert.throws(
      () =>
        verifyContractReadback({
          status: fx.status,
          grants: wrongGrantId,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: 0n,
          config: fx.config,
        }),
      /Missing expected grant "research"/,
    );

    const wrongGrantCap = fx.grants.map((g, i) =>
      i === 0 ? { ...g, cap: 9_000_000n } : g,
    );
    assert.throws(
      () =>
        verifyContractReadback({
          status: fx.status,
          grants: wrongGrantCap,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: 0n,
          config: fx.config,
        }),
      /Grant "research" mismatch/,
    );

    assert.throws(
      () =>
        verifyContractReadback({
          status: fx.status,
          grants: fx.grants,
          approvedPairs: [{}, {}],
          vaultSacBalance: 0n,
          config: fx.config,
        }),
      /Invalid approvedPair entry/,
    );
  });

  it("Astra Mutation 4: rejects spoofed asset symbol, asset issuer, rpcUrl, or invalid post-close probes", () => {
    const evidenceBase = JSON.parse(
      fs.readFileSync(path.join(ROOT, "evidence", "testnet-run.json"), "utf8"),
    );

    const badSymbol = structuredClone(evidenceBase);
    badSymbol.asset.symbol = "XLM";
    assert.throws(
      () => assertEvidenceMatchesCanonicalConfig(badSymbol, CANONICAL_V2_CONFIG),
      /Evidence asset\.symbol mismatch/,
    );

    const badIssuer = structuredClone(evidenceBase);
    badIssuer.asset.issuer = CANONICAL_V2_CONFIG.actors.owner;
    assert.throws(
      () => assertEvidenceMatchesCanonicalConfig(badIssuer, CANONICAL_V2_CONFIG),
      /Evidence asset\.issuer mismatch/,
    );

    const badRpc = structuredClone(evidenceBase);
    badRpc.rpcUrl = "https://mainnet.stellar.validation.fake";
    assert.throws(
      () => assertEvidenceMatchesCanonicalConfig(badRpc, CANONICAL_V2_CONFIG),
      /Evidence rpcUrl mismatch/,
    );

    const badProbe = structuredClone(evidenceBase.postCloseUnsignedProbes);
    badProbe[0].txHash = "a".repeat(64);
    assert.throws(
      () => verifyPostCloseProbes(badProbe, CANONICAL_V2_CONFIG),
      /must have txHash === null/,
    );
  });

  it("handles mission_expiry boundaries cleanly before, at, and after 1799100079n (2027-01-04T22:01:19Z)", () => {
    const fx = buildSyntheticFixture();

    // Before expiry: closeTime = 1799100078 -> expired: false PASS, expired: true FAIL
    assert.doesNotThrow(() =>
      verifyContractReadback({
        status: { ...fx.status, expired: false },
        grants: fx.grants,
        approvedPairs: fx.approvedPairs,
        vaultSacBalance: 0n,
        statusLedgerCloseTime: "1799100078",
        config: fx.config,
      }),
    );
    assert.throws(
      () =>
        verifyContractReadback({
          status: { ...fx.status, expired: true },
          grants: fx.grants,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: 0n,
          statusLedgerCloseTime: "1799100078",
          config: fx.config,
        }),
      /contradicts ledger closeTime/,
    );

    // Exact expiry boundary (now >= mission_expiry): closeTime = 1799100079 -> expired: true PASS, expired: false FAIL
    assert.doesNotThrow(() =>
      verifyContractReadback({
        status: { ...fx.status, expired: true },
        grants: fx.grants,
        approvedPairs: fx.approvedPairs,
        vaultSacBalance: 0n,
        statusLedgerCloseTime: 1799100079n,
        config: fx.config,
      }),
    );
    assert.throws(
      () =>
        verifyContractReadback({
          status: { ...fx.status, expired: false },
          grants: fx.grants,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: 0n,
          statusLedgerCloseTime: 1799100079n,
          config: fx.config,
        }),
      /contradicts ledger closeTime/,
    );

    // After expiry (post-Jan 5 2027 01:01:19 TSİ): closed vault returns expired: true -> full verifyAllEvidence PASSES
    for (const afterTs of ["1799100080", "1800000000"]) {
      assert.doesNotThrow(() =>
        verifyAllEvidence({
          netPassphrase: Networks.TESTNET,
          instance: fx.instance,
          liveWasmBytes: fx.wasmBytes,
          confirmedTxs: fx.confirmedTxs,
          txRecordsByHash: fx.txRecordsByHash,
          rejectedSimulations: fx.rejectedSimulations,
          status: { ...fx.status, expired: true },
          grants: fx.grants,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: fx.vaultSacBalance,
          statusLedgerCloseTime: afterTs,
          config: fx.config,
        }),
      );
      assert.throws(
        () =>
          verifyContractReadback({
            status: { ...fx.status, expired: false },
            grants: fx.grants,
            approvedPairs: fx.approvedPairs,
            vaultSacBalance: 0n,
            statusLedgerCloseTime: afterTs,
            config: fx.config,
          }),
        /contradicts ledger closeTime/,
      );
    }

    // Wrong mission_expiry or non-boolean expired rejected
    assert.throws(
      () =>
        verifyContractReadback({
          status: { ...fx.status, mission_expiry: fx.config.missionExpiry + 1n },
          grants: fx.grants,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: 0n,
          config: fx.config,
        }),
      /mission_expiry mismatch/,
    );
    assert.throws(
      () =>
        verifyContractReadback({
          status: { ...fx.status, expired: "false" },
          grants: fx.grants,
          approvedPairs: fx.approvedPairs,
          vaultSacBalance: 0n,
          config: fx.config,
        }),
      /must be a boolean/,
    );
  });

  it("enforces mandatory unique, shell-clean, canonical postCloseUnsignedProbes validation", () => {
    const evidenceBase = JSON.parse(
      fs.readFileSync(path.join(ROOT, "evidence", "testnet-run.json"), "utf8"),
    );
    assert.doesNotThrow(() =>
      verifyPostCloseProbes(evidenceBase.postCloseUnsignedProbes, CANONICAL_V2_CONFIG),
    );

    assert.throws(
      () => verifyPostCloseProbes(undefined, CANONICAL_V2_CONFIG),
      /must contain exactly 2 unique probes/,
    );
    assert.throws(
      () => verifyPostCloseProbes([], CANONICAL_V2_CONFIG),
      /must contain exactly 2 unique probes/,
    );

    const dupPay = [
      structuredClone(evidenceBase.postCloseUnsignedProbes[0]),
      structuredClone(evidenceBase.postCloseUnsignedProbes[0]),
    ];
    assert.throws(
      () => verifyPostCloseProbes(dupPay, CANONICAL_V2_CONFIG),
      /Duplicate postCloseUnsignedProbe action/,
    );

    const echoProbe = structuredClone(evidenceBase.postCloseUnsignedProbes);
    echoProbe[0].unsignedCommand = `echo "${echoProbe[0].unsignedCommand}"`;
    assert.throws(
      () => verifyPostCloseProbes(echoProbe, CANONICAL_V2_CONFIG),
      /must start with single-line "stellar contract invoke "/,
    );

    const wrongNetworkProbe = structuredClone(evidenceBase.postCloseUnsignedProbes);
    wrongNetworkProbe[1].unsignedCommand = wrongNetworkProbe[1].unsignedCommand.replace(
      Networks.TESTNET,
      Networks.PUBLIC,
    );
    assert.throws(
      () => verifyPostCloseProbes(wrongNetworkProbe, CANONICAL_V2_CONFIG),
      /unsignedCommand missing required fragment/,
    );

    const missingArgProbe = structuredClone(evidenceBase.postCloseUnsignedProbes);
    missingArgProbe[0].unsignedCommand = missingArgProbe[0].unsignedCommand.replace(
      "--amount 2500000",
      "",
    );
    assert.throws(
      () => verifyPostCloseProbes(missingArgProbe, CANONICAL_V2_CONFIG),
      /unsignedCommand missing required fragment/,
    );

    const wrongNatureProbe = structuredClone(evidenceBase.postCloseUnsignedProbes);
    wrongNatureProbe[0].evidenceNature = "live_onchain_tx";
    assert.throws(
      () => verifyPostCloseProbes(wrongNatureProbe, CANONICAL_V2_CONFIG),
      /evidenceNature === "dated_simulation_log"/,
    );
  });
});
