import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Account,
  Address,
  Contract,
  Networks,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const ROOT = path.resolve(import.meta.dirname, "..");
const EVIDENCE_PATH = path.join(ROOT, "evidence", "testnet-run.json");
const SNAPSHOT_PATH = path.join(ROOT, "evidence", "verified-rpc-snapshot.json");
const WEB_SNAPSHOT_PATH = path.join(ROOT, "web", "src", "data", "verified-rpc-snapshot.json");

const EXPECTED_RPC_URL = "https://soroban-testnet.stellar.org";
const EXPECTED_ASSET_CONTRACT_ID = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const EXPECTED_USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const EXPECTED_CONTRACT_ID = "CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ";
const EXPECTED_OWNER_ADDR = "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I";
const EXPECTED_MANAGER_ADDR = "GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO";
const EXPECTED_RESEARCH_ADDR = "GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW";
const EXPECTED_VISION_ADDR = "GCONQXSRTF2IJ5SUIKDVJQWHSKPLRX7FOXUKA25OLYCOPNKKUKGBVSXE";
const EXPECTED_VENDOR_R_ADDR = "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2";
const EXPECTED_VENDOR_V_ADDR = "GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL";

export const CANONICAL_V2_CONFIG = Object.freeze({
  rpcUrl: EXPECTED_RPC_URL,
  networkPassphrase: Networks.TESTNET,
  contractId: EXPECTED_CONTRACT_ID,
  wasmHash: "d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f",
  wasmByteLength: 19235,
  assetContractId: EXPECTED_ASSET_CONTRACT_ID,
  assetSymbol: "USDC",
  assetCode: "USDC",
  assetIssuer: EXPECTED_USDC_ISSUER,
  assetDecimals: 7,
  stroopsPerUnit: "10000000",
  assetSep11: `USDC:${EXPECTED_USDC_ISSUER}`,
  missionExpiry: 1799100079n,
  grantExpiry: 1798581679n,
  actors: Object.freeze({
    owner: EXPECTED_OWNER_ADDR,
    manager: EXPECTED_MANAGER_ADDR,
    research: EXPECTED_RESEARCH_ADDR,
    vision: EXPECTED_VISION_ADDR,
    vendor_research: EXPECTED_VENDOR_R_ADDR,
    vendor_vision: EXPECTED_VENDOR_V_ADDR,
  }),
  expectedContractStatus: 2,
  expectedGrantCount: 2,
  expectedGrants: Object.freeze([
    Object.freeze({
      grant_id: "research",
      agent: EXPECTED_RESEARCH_ADDR,
      vendor: EXPECTED_VENDOR_R_ADDR,
      cap: 4_000_000n,
      spent: 2_000_000n,
      remaining: 0n,
      max_per_payment: 2_000_000n,
      expiry: 1798581679n,
      revoked: false,
      computed_status: 1,
      pair_approved: true,
    }),
    Object.freeze({
      grant_id: "vision",
      agent: EXPECTED_VISION_ADDR,
      vendor: EXPECTED_VENDOR_V_ADDR,
      cap: 3_000_000n,
      spent: 1_000_000n,
      remaining: 0n,
      max_per_payment: 2_500_000n,
      expiry: 1798581679n,
      revoked: false,
      computed_status: 1,
      pair_approved: true,
    }),
  ]),
  expectedApprovedPairs: Object.freeze([
    Object.freeze({ agent: EXPECTED_RESEARCH_ADDR, vendor: EXPECTED_VENDOR_R_ADDR }),
    Object.freeze({ agent: EXPECTED_VISION_ADDR, vendor: EXPECTED_VENDOR_V_ADDR }),
  ]),
  expectedAccounting: Object.freeze({
    fundedStroops: "10000000",
    researchCapStroops: "4000000",
    visionCapStroops: "3000000",
    initialReserveStroops: "3000000",
    researchSpentStroops: "2000000",
    visionSpentStroops: "1000000",
    totalSpentStroops: "3000000",
    refundedStroops: "7000000",
    vaultFinalBalanceStroops: "0",
  }),
});

export function jsonSafe(value) {
  return JSON.parse(
    JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}

export function toBigIntField(v, name) {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) {
      throw new Error(`Unsafe integer field ${name}: ${v}`);
    }
    return BigInt(v);
  }
  if (typeof v === "string" && /^-?\d+$/.test(v)) {
    return BigInt(v);
  }
  throw new Error(`Expected integer-compatible field ${name}, got ${typeof v} (${String(v)})`);
}

function sha256Hex(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function bytesToHex(val, label) {
  if (val instanceof Uint8Array || Buffer.isBuffer(val)) {
    return Buffer.from(val).toString("hex");
  }
  throw new Error(`Expected binary byte buffer for ${label}, got ${typeof val}`);
}

export function deriveContractIdFromPreimage(contractIdPreimage, networkPassphrase) {
  const networkIdHash = crypto.createHash("sha256").update(networkPassphrase, "utf8").digest();
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: new xdr.Hash(networkIdHash),
      contractIdPreimage,
    }),
  );
  return StrKey.encodeContract(crypto.createHash("sha256").update(preimage.toXdr()).digest());
}

export function buildExpectedLifecycle(config = CANONICAL_V2_CONFIG) {
  const inv1 = sha256Hex("float402:stellar:v2:research:01");
  const inv2 = sha256Hex("float402:stellar:v2:vision:01");
  const inv5 = sha256Hex("float402:stellar:v2:research:02");

  return [
    {
      index: 0,
      stage: "0",
      action: "wasm_upload",
      actorRole: "owner",
      sourceAddress: config.actors.owner,
      operation: "uploadContractWasm",
      method: null,
      amountStroops: null,
      expectedSacTransfer: null,
    },
    {
      index: 1,
      stage: "0",
      action: "deploy",
      actorRole: "owner",
      sourceAddress: config.actors.owner,
      operation: "createContractV2",
      method: "__constructor",
      constructorArgs: [
        config.actors.owner,
        config.actors.manager,
        config.assetContractId,
        BigInt(config.missionExpiry),
      ],
      amountStroops: null,
      expectedSacTransfer: null,
    },
    {
      index: 2,
      stage: "1",
      action: "approve_pair",
      actorRole: "owner",
      sourceAddress: config.actors.owner,
      operation: "invokeContractFunction",
      method: "approve_pair",
      grantId: "research",
      vendorRole: "vendor_research",
      args: [config.actors.research, config.actors.vendor_research],
      amountStroops: null,
      expectedSacTransfer: null,
    },
    {
      index: 3,
      stage: "1",
      action: "approve_pair",
      actorRole: "owner",
      sourceAddress: config.actors.owner,
      operation: "invokeContractFunction",
      method: "approve_pair",
      grantId: "vision",
      vendorRole: "vendor_vision",
      args: [config.actors.vision, config.actors.vendor_vision],
      amountStroops: null,
      expectedSacTransfer: null,
    },
    {
      index: 4,
      stage: "1",
      action: "fund",
      actorRole: "owner",
      sourceAddress: config.actors.owner,
      operation: "invokeContractFunction",
      method: "fund",
      args: [10_000_000n],
      amountStroops: "10000000",
      expectedSacTransfer: {
        fromKey: "owner",
        fromAddress: config.actors.owner,
        toKey: "vault",
        toAddress: config.contractId,
        amount: 10_000_000n,
      },
    },
    {
      index: 5,
      stage: "1",
      action: "grant",
      actorRole: "manager",
      sourceAddress: config.actors.manager,
      operation: "invokeContractFunction",
      method: "grant",
      grantId: "research",
      args: [
        "research",
        config.actors.research,
        config.actors.vendor_research,
        4_000_000n,
        2_000_000n,
        BigInt(config.grantExpiry),
      ],
      amountStroops: "4000000",
      expectedSacTransfer: null,
    },
    {
      index: 6,
      stage: "1",
      action: "grant",
      actorRole: "manager",
      sourceAddress: config.actors.manager,
      operation: "invokeContractFunction",
      method: "grant",
      grantId: "vision",
      args: [
        "vision",
        config.actors.vision,
        config.actors.vendor_vision,
        3_000_000n,
        2_500_000n,
        BigInt(config.grantExpiry),
      ],
      amountStroops: "3000000",
      expectedSacTransfer: null,
    },
    {
      index: 7,
      stage: "2",
      action: "pay",
      actorRole: "research",
      sourceAddress: config.actors.research,
      operation: "invokeContractFunction",
      method: "pay",
      grantId: "research",
      vendorRole: "vendor_research",
      invoiceId: inv1,
      args: ["research", inv1, config.actors.vendor_research, 1_200_000n],
      amountStroops: "1200000",
      expectedSacTransfer: {
        fromKey: "vault",
        fromAddress: config.contractId,
        toKey: "vendor_research",
        toAddress: config.actors.vendor_research,
        amount: 1_200_000n,
      },
    },
    {
      index: 8,
      stage: "2",
      action: "pay",
      actorRole: "vision",
      sourceAddress: config.actors.vision,
      operation: "invokeContractFunction",
      method: "pay",
      grantId: "vision",
      vendorRole: "vendor_vision",
      invoiceId: inv2,
      args: ["vision", inv2, config.actors.vendor_vision, 1_000_000n],
      amountStroops: "1000000",
      expectedSacTransfer: {
        fromKey: "vault",
        fromAddress: config.contractId,
        toKey: "vendor_vision",
        toAddress: config.actors.vendor_vision,
        amount: 1_000_000n,
      },
    },
    {
      index: 9,
      stage: "4",
      action: "pay",
      actorRole: "research",
      sourceAddress: config.actors.research,
      operation: "invokeContractFunction",
      method: "pay",
      grantId: "research",
      vendorRole: "vendor_research",
      invoiceId: inv5,
      args: ["research", inv5, config.actors.vendor_research, 800_000n],
      amountStroops: "800000",
      expectedSacTransfer: {
        fromKey: "vault",
        fromAddress: config.contractId,
        toKey: "vendor_research",
        toAddress: config.actors.vendor_research,
        amount: 800_000n,
      },
    },
    {
      index: 10,
      stage: "5",
      action: "close",
      actorRole: "owner",
      sourceAddress: config.actors.owner,
      operation: "invokeContractFunction",
      method: "close",
      args: [],
      amountStroops: "7000000",
      expectedSacTransfer: {
        fromKey: "vault",
        fromAddress: config.contractId,
        toKey: "owner",
        toAddress: config.actors.owner,
        amount: 7_000_000n,
      },
    },
  ];
}

export function parseEnvelope(envelopeXdr, networkPassphrase) {
  if (!envelopeXdr) {
    throw new Error("Missing envelopeXdr");
  }
  return TransactionBuilder.fromXDR(envelopeXdr, networkPassphrase);
}

export function parseTransactionMeta(resultMetaXdr) {
  if (!resultMetaXdr) {
    throw new Error("Missing resultMetaXdr");
  }
  if (typeof resultMetaXdr === "string") {
    return xdr.TransactionMeta.fromXdr(resultMetaXdr, "base64");
  }
  return resultMetaXdr;
}

export function parseTransactionResult(resultXdr) {
  if (!resultXdr) return null;
  if (typeof resultXdr === "string") {
    return xdr.TransactionResult.fromXdr(resultXdr, "base64");
  }
  return resultXdr;
}

export function decodeContractEventsFromMeta(resultMetaXdr) {
  const meta = parseTransactionMeta(resultMetaXdr);
  const rawEvents = [];
  if (meta.type === "v3") {
    if (meta.v3.sorobanMeta) {
      rawEvents.push(...meta.v3.sorobanMeta.events);
    }
  } else if (meta.type === "v4") {
    for (const opMeta of meta.v4.operations) {
      rawEvents.push(...opMeta.events);
    }
  } else {
    throw new Error(`Unsupported TransactionMeta version: ${meta.type}`);
  }

  return rawEvents.map((ev) => {
    const contractId = ev.contractId ? StrKey.encodeContract(ev.contractId.toBytes()) : null;
    if (ev.body.type !== "v0") {
      throw new Error(`Unsupported ContractEventBody type: ${ev.body.type}`);
    }
    const topics = ev.body.value.topics.map((t) => scValToNative(t));
    const data = scValToNative(ev.body.value.data);
    return {
      contractId,
      type: ev.type.name,
      topics,
      data,
    };
  });
}

export function extractSacTransfersFromMeta(
  resultMetaXdr,
  expectedAssetContractId,
  expectedSep11Asset,
) {
  const events = decodeContractEventsFromMeta(resultMetaXdr);
  const transfers = [];
  for (const ev of events) {
    if (
      ev.type === "contract" &&
      ev.contractId === expectedAssetContractId &&
      Array.isArray(ev.topics) &&
      ev.topics[0] === "transfer"
    ) {
      if (ev.topics.length < 4) {
        throw new Error(`Malformed SAC transfer event topics: ${JSON.stringify(ev.topics)}`);
      }
      const from = ev.topics[1];
      const to = ev.topics[2];
      const sep11Asset = ev.topics[3];
      if (expectedSep11Asset && sep11Asset !== expectedSep11Asset) {
        throw new Error(
          `SAC transfer SEP-11 asset mismatch: expected=${expectedSep11Asset}, got=${sep11Asset}`,
        );
      }
      let amount;
      if (typeof ev.data === "bigint") {
        amount = ev.data;
      } else if (ev.data && typeof ev.data === "object" && "amount" in ev.data) {
        amount = toBigIntField(ev.data.amount, "sac_transfer.amount");
      } else {
        throw new Error(`Unexpected SAC transfer event data payload: ${JSON.stringify(jsonSafe(ev.data))}`);
      }
      transfers.push({
        assetContractId: ev.contractId,
        from,
        to,
        sep11Asset,
        amount,
      });
    }
  }
  return transfers;
}

function normalizeDecodedArg(val) {
  if (val instanceof Uint8Array || Buffer.isBuffer(val)) {
    return Buffer.from(val).toString("hex");
  }
  return val;
}

export function assertEvidenceMatchesCanonicalConfig(evidence, canonical = CANONICAL_V2_CONFIG) {
  if (!evidence || typeof evidence !== "object") {
    throw new Error("Missing evidence JSON object");
  }
  if (evidence.rpcUrl !== canonical.rpcUrl) {
    throw new Error(
      `Evidence rpcUrl mismatch: expected=${canonical.rpcUrl}, got=${evidence.rpcUrl}`,
    );
  }
  if (evidence.networkPassphrase !== canonical.networkPassphrase) {
    throw new Error(
      `Evidence networkPassphrase mismatch: expected=${canonical.networkPassphrase}, got=${evidence.networkPassphrase}`,
    );
  }
  if (evidence.contractId !== canonical.contractId) {
    throw new Error(
      `Evidence contractId mismatch: expected=${canonical.contractId}, got=${evidence.contractId}`,
    );
  }
  if (evidence.wasmHash !== canonical.wasmHash) {
    throw new Error(
      `Evidence wasmHash mismatch: expected=${canonical.wasmHash}, got=${evidence.wasmHash}`,
    );
  }
  if (evidence.asset?.symbol !== canonical.assetSymbol) {
    throw new Error(
      `Evidence asset.symbol mismatch: expected=${canonical.assetSymbol}, got=${evidence.asset?.symbol}`,
    );
  }
  if (evidence.asset?.code !== canonical.assetCode) {
    throw new Error(
      `Evidence asset.code mismatch: expected=${canonical.assetCode}, got=${evidence.asset?.code}`,
    );
  }
  if (evidence.asset?.issuer !== canonical.assetIssuer) {
    throw new Error(
      `Evidence asset.issuer mismatch: expected=${canonical.assetIssuer}, got=${evidence.asset?.issuer}`,
    );
  }
  if (evidence.asset?.contractId !== canonical.assetContractId) {
    throw new Error(
      `Evidence asset.contractId mismatch: expected=${canonical.assetContractId}, got=${evidence.asset?.contractId}`,
    );
  }
  if (evidence.asset?.decimals !== canonical.assetDecimals) {
    throw new Error(
      `Evidence asset.decimals mismatch: expected=${canonical.assetDecimals}, got=${evidence.asset?.decimals}`,
    );
  }
  if (String(evidence.asset?.stroopsPerUnit ?? "") !== canonical.stroopsPerUnit) {
    throw new Error(
      `Evidence asset.stroopsPerUnit mismatch: expected=${canonical.stroopsPerUnit}, got=${evidence.asset?.stroopsPerUnit}`,
    );
  }
  for (const [role, expectedAddr] of Object.entries(canonical.actors)) {
    const actualAddr = evidence.actors?.[role]?.address;
    if (actualAddr !== expectedAddr) {
      throw new Error(`Evidence actor ${role} mismatch: expected=${expectedAddr}, got=${actualAddr}`);
    }
  }
}

export function verifyWasmHash({ instance, liveWasmBytes, expectedWasmHash, expectedByteLength }) {
  if (!instance || !instance.executable) {
    throw new Error("Missing contract instance executable");
  }
  if (instance.executable.type !== "contractExecutableWasm") {
    throw new Error(`Unexpected contract executable type: ${instance.executable.type}`);
  }
  const instanceWasmHash = bytesToHex(instance.executable.value.value, "instance.executable");
  if (!liveWasmBytes || liveWasmBytes.length === 0) {
    throw new Error("Empty live WASM bytecode");
  }
  const liveWasmSha256 = sha256Hex(liveWasmBytes);

  if (instanceWasmHash !== expectedWasmHash || liveWasmSha256 !== expectedWasmHash) {
    throw new Error(
      `WASM hash mismatch: expected=${expectedWasmHash}, instance=${instanceWasmHash}, sha256=${liveWasmSha256}`,
    );
  }
  if (expectedByteLength !== undefined && liveWasmBytes.length !== expectedByteLength) {
    throw new Error(
      `WASM byte length mismatch: expected=${expectedByteLength}, got=${liveWasmBytes.length}`,
    );
  }

  return {
    instanceWasmHash,
    liveWasmSha256,
    wasmByteLength: liveWasmBytes.length,
    wasmHashMatches: true,
  };
}

export function verifyDecodedTransaction({ item, expectedStep, txRecord, config }) {
  if (!item || !/^[0-9a-fA-F]{64}$/.test(item.txHash ?? "")) {
    throw new Error(`Invalid tx hash format at step ${expectedStep.index}: ${item?.txHash}`);
  }
  if (!txRecord) {
    throw new Error(`Missing RPC transaction record for ${item.txHash}`);
  }
  if (txRecord.txHash && txRecord.txHash.toLowerCase() !== item.txHash.toLowerCase()) {
    throw new Error(`RPC txHash mismatch: requested=${item.txHash}, got=${txRecord.txHash}`);
  }
  if (txRecord.status !== "SUCCESS") {
    throw new Error(
      `Transaction step ${expectedStep.index} (${expectedStep.action}, ${item.txHash}) status=${txRecord.status}`,
    );
  }

  const txResult = parseTransactionResult(txRecord.resultXdr);
  if (txResult) {
    const resType = txResult.result.type;
    if (resType !== "txSuccess" && resType !== "txFeeBumpInnerSuccess") {
      throw new Error(`TransactionResult XDR not successful for ${item.txHash}: ${resType}`);
    }
  }

  const parsedEnvelope = parseEnvelope(txRecord.envelopeXdr, config.networkPassphrase);
  const envelopeHash = Buffer.from(parsedEnvelope.hash()).toString("hex");
  if (envelopeHash.toLowerCase() !== item.txHash.toLowerCase()) {
    throw new Error(
      `Envelope XDR hash mismatch for step ${expectedStep.index}: expected=${item.txHash}, computed=${envelopeHash}`,
    );
  }

  const innerTx = "innerTransaction" in parsedEnvelope ? parsedEnvelope.innerTransaction : parsedEnvelope;
  const sourceAddress = innerTx.source;
  if (sourceAddress !== expectedStep.sourceAddress) {
    throw new Error(
      `Source actor mismatch at step ${expectedStep.index} (${expectedStep.action}): expected=${expectedStep.sourceAddress} (${expectedStep.actorRole}), got=${sourceAddress}`,
    );
  }

  if (innerTx.operations.length !== 1) {
    throw new Error(
      `Expected exactly 1 operation at step ${expectedStep.index}, got ${innerTx.operations.length}`,
    );
  }

  const op = innerTx.operations[0];
  if (op.type !== "invokeHostFunction") {
    throw new Error(`Expected invokeHostFunction at step ${expectedStep.index}, got ${op.type}`);
  }

  const fn = op.func;
  const events = decodeContractEventsFromMeta(txRecord.resultMetaXdr);

  if (expectedStep.operation === "uploadContractWasm") {
    if (fn.type !== "hostFunctionTypeUploadContractWasm") {
      throw new Error(`Expected uploadContractWasm at step ${expectedStep.index}, got ${fn.type}`);
    }
    const uploadedSha256 = sha256Hex(fn.wasm);
    if (uploadedSha256 !== config.wasmHash) {
      throw new Error(
        `Uploaded WASM SHA-256 mismatch at step ${expectedStep.index}: expected=${config.wasmHash}, got=${uploadedSha256}`,
      );
    }
    if (config.wasmByteLength !== undefined && fn.wasm.length !== config.wasmByteLength) {
      throw new Error(
        `Uploaded WASM byte length mismatch: expected=${config.wasmByteLength}, got=${fn.wasm.length}`,
      );
    }
  } else if (expectedStep.operation === "createContractV2") {
    if (fn.type !== "hostFunctionTypeCreateContractV2" && fn.type !== "hostFunctionTypeCreateContract") {
      throw new Error(`Expected createContract/createContractV2 at step ${expectedStep.index}, got ${fn.type}`);
    }
    const createArgs = fn.type === "hostFunctionTypeCreateContractV2" ? fn.createContractV2 : fn.createContract;
    if (createArgs.executable.type !== "contractExecutableWasm") {
      throw new Error(`Expected contractExecutableWasm on deploy, got ${createArgs.executable.type}`);
    }
    const deployWasmHash = bytesToHex(createArgs.executable.value.value, "deploy.executable.wasmHash");
    if (deployWasmHash !== config.wasmHash) {
      throw new Error(`Deploy wasmHash mismatch: expected=${config.wasmHash}, got=${deployWasmHash}`);
    }
    const derivedContractId = deriveContractIdFromPreimage(
      createArgs.contractIdPreimage,
      config.networkPassphrase,
    );
    if (derivedContractId !== config.contractId) {
      throw new Error(
        `Deployed contract ID preimage mismatch: expected=${config.contractId}, derived=${derivedContractId}`,
      );
    }
    if (fn.type !== "hostFunctionTypeCreateContractV2") {
      throw new Error("Expected createContractV2 with constructorArgs for MissionVault v2");
    }
    const decodedCtorArgs = createArgs.constructorArgs.map((a) => normalizeDecodedArg(scValToNative(a)));
    const expectedCtor = expectedStep.constructorArgs;
    if (
      decodedCtorArgs.length !== expectedCtor.length ||
      decodedCtorArgs.some((v, idx) => v !== expectedCtor[idx])
    ) {
      throw new Error(
        `Deploy constructor args mismatch: expected=${JSON.stringify(jsonSafe(expectedCtor))}, got=${JSON.stringify(jsonSafe(decodedCtorArgs))}`,
      );
    }
    const initEvent = events.find(
      (ev) =>
        ev.type === "contract" &&
        ev.contractId === config.contractId &&
        ev.topics?.[0] === "mission_initialized",
    );
    if (!initEvent) {
      throw new Error(`Missing mission_initialized event from ${config.contractId} on deploy tx`);
    }
  } else if (expectedStep.operation === "invokeContractFunction") {
    if (fn.type !== "hostFunctionTypeInvokeContract") {
      throw new Error(`Expected invokeContract at step ${expectedStep.index}, got ${fn.type}`);
    }
    const inv = fn.invokeContract;
    const calledContractId = Address.fromScAddress(inv.contractAddress).toString();
    if (calledContractId !== config.contractId) {
      throw new Error(
        `Contract ID mismatch at step ${expectedStep.index} (${expectedStep.action}): expected=${config.contractId}, got=${calledContractId}`,
      );
    }
    const fnName = inv.functionName.toString();
    if (fnName !== expectedStep.method) {
      throw new Error(
        `Contract method mismatch at step ${expectedStep.index}: expected=${expectedStep.method}, got=${fnName}`,
      );
    }
    const decodedArgs = inv.args.map((a) => normalizeDecodedArg(scValToNative(a)));
    const expectedArgs = expectedStep.args;
    if (
      decodedArgs.length !== expectedArgs.length ||
      decodedArgs.some((v, idx) => v !== expectedArgs[idx])
    ) {
      throw new Error(
        `Decoded XDR args mismatch at step ${expectedStep.index} (${fnName}): expected=${JSON.stringify(jsonSafe(expectedArgs))}, got=${JSON.stringify(jsonSafe(decodedArgs))}`,
      );
    }
  } else {
    throw new Error(`Unknown expected operation ${expectedStep.operation}`);
  }

  // Cross-check JSON label metadata matches canonical step so tampered JSON metadata fails
  if (item.stage !== expectedStep.stage) {
    throw new Error(`JSON stage mismatch at step ${expectedStep.index}: expected=${expectedStep.stage}, got=${item.stage}`);
  }
  if (item.action !== expectedStep.action) {
    throw new Error(`JSON action mismatch at step ${expectedStep.index}: expected=${expectedStep.action}, got=${item.action}`);
  }
  if (item.actor !== expectedStep.actorRole) {
    throw new Error(`JSON actor mismatch at step ${expectedStep.index}: expected=${expectedStep.actorRole}, got=${item.actor}`);
  }
  if ((item.amountStroops ?? null) !== (expectedStep.amountStroops ?? null)) {
    throw new Error(
      `JSON amountStroops mismatch at step ${expectedStep.index}: expected=${expectedStep.amountStroops}, got=${item.amountStroops}`,
    );
  }
  if (expectedStep.grantId !== undefined && item.grantId !== expectedStep.grantId) {
    throw new Error(
      `JSON grantId mismatch at step ${expectedStep.index}: expected=${expectedStep.grantId}, got=${item.grantId}`,
    );
  }
  if (expectedStep.invoiceId !== undefined && item.invoiceId !== expectedStep.invoiceId) {
    throw new Error(
      `JSON invoiceId mismatch at step ${expectedStep.index}: expected=${expectedStep.invoiceId}, got=${item.invoiceId}`,
    );
  }

  // Extract & verify SAC transfer events from resultMetaXdr ONLY
  const sacTransfers = extractSacTransfersFromMeta(
    txRecord.resultMetaXdr,
    config.assetContractId,
    config.assetSep11,
  );
  if (expectedStep.expectedSacTransfer === null) {
    if (sacTransfers.length !== 0) {
      throw new Error(
        `Unexpected SAC transfer events at step ${expectedStep.index} (${expectedStep.action}): count=${sacTransfers.length}`,
      );
    }
  } else {
    if (sacTransfers.length !== 1) {
      throw new Error(
        `Expected exactly 1 SAC transfer event at step ${expectedStep.index} (${expectedStep.action}), got ${sacTransfers.length}`,
      );
    }
    const tr = sacTransfers[0];
    const exp = expectedStep.expectedSacTransfer;
    if (tr.from !== exp.fromAddress || tr.to !== exp.toAddress || tr.amount !== exp.amount) {
      throw new Error(
        `SAC transfer mismatch at step ${expectedStep.index} (${expectedStep.action}): expected=${exp.fromAddress}->${exp.toAddress} (${exp.amount}), got=${tr.from}->${tr.to} (${tr.amount})`,
      );
    }
  }

  const ledger = toBigIntField(txRecord.ledger, `tx[${expectedStep.index}].ledger`);
  if (ledger <= 0n) {
    throw new Error(`Invalid ledger number at step ${expectedStep.index}: ${ledger}`);
  }

  return {
    verifiedTx: {
      stage: expectedStep.stage,
      action: expectedStep.action,
      label: item.label,
      actor: expectedStep.actorRole,
      sourceAddress,
      operation: expectedStep.operation,
      decodedMethod: expectedStep.method,
      txHash: item.txHash,
      status: txRecord.status,
      ledger: Number(ledger),
      createdAt: String(txRecord.createdAt ?? ""),
      amountStroops: expectedStep.amountStroops,
      sacTransfersCount: sacTransfers.length,
    },
    sacTransfers: sacTransfers.map((tr) => ({
      stage: expectedStep.stage,
      action: expectedStep.action,
      txHash: item.txHash,
      ledger: Number(ledger),
      assetContractId: tr.assetContractId,
      from: tr.from,
      to: tr.to,
      sep11Asset: tr.sep11Asset,
      amountStroops: tr.amount.toString(),
    })),
  };
}

export function verifyLifecycleAndTransfers({ confirmedTxs, txRecordsByHash, config = CANONICAL_V2_CONFIG }) {
  const expectedSteps = buildExpectedLifecycle(config);
  if (!Array.isArray(confirmedTxs) || confirmedTxs.length !== expectedSteps.length) {
    throw new Error(
      `Expected exactly ${expectedSteps.length} confirmedTxs, got ${Array.isArray(confirmedTxs) ? confirmedTxs.length : typeof confirmedTxs}`,
    );
  }

  const uniqueHashes = new Set(confirmedTxs.map((t) => String(t?.txHash ?? "").toLowerCase()));
  if (uniqueHashes.size !== expectedSteps.length) {
    throw new Error(
      `Duplicate or invalid tx hashes detected: unique=${uniqueHashes.size}, expected=${expectedSteps.length}`,
    );
  }

  const verifiedTxs = [];
  const historicalTransfers = [];
  let prevLedger = 0;

  for (let i = 0; i < expectedSteps.length; i++) {
    const item = confirmedTxs[i];
    const expectedStep = expectedSteps[i];
    const txRecord = txRecordsByHash.get(item.txHash) ?? txRecordsByHash.get(item.txHash.toLowerCase());
    const decoded = verifyDecodedTransaction({ item, expectedStep, txRecord, config });

    if (decoded.verifiedTx.ledger <= prevLedger) {
      throw new Error(
        `Strict ascending ledger order violated at step ${i} (${expectedStep.action}): ledger=${decoded.verifiedTx.ledger} <= prev=${prevLedger}`,
      );
    }
    prevLedger = decoded.verifiedTx.ledger;
    verifiedTxs.push(decoded.verifiedTx);
    historicalTransfers.push(...decoded.sacTransfers);
  }

  if (historicalTransfers.length !== 5) {
    throw new Error(`Expected exactly 5 historical USDC SAC transfers, got ${historicalTransfers.length}`);
  }

  // Derive historical deltas & total ONLY from resultMetaXdr SAC transfer events
  const addressToRole = new Map([
    [config.contractId, "vault"],
    [config.actors.owner, "owner"],
    [config.actors.vendor_research, "vendor_research"],
    [config.actors.vendor_vision, "vendor_vision"],
  ]);
  const deltas = {
    vault: 0n,
    owner: 0n,
    vendor_research: 0n,
    vendor_vision: 0n,
  };
  let totalTransferred = 0n;

  for (const tr of historicalTransfers) {
    const amt = toBigIntField(tr.amountStroops, "historicalTransfer.amountStroops");
    totalTransferred += amt;
    const fromRole = addressToRole.get(tr.from);
    const toRole = addressToRole.get(tr.to);
    if (!fromRole || !toRole) {
      throw new Error(`Unexpected transfer participant in resultMetaXdr: from=${tr.from}, to=${tr.to}`);
    }
    deltas[fromRole] -= amt;
    deltas[toRole] += amt;
  }

  if (
    deltas.vault !== 0n ||
    deltas.owner !== -3_000_000n ||
    deltas.vendor_research !== 2_000_000n ||
    deltas.vendor_vision !== 1_000_000n
  ) {
    throw new Error(
      `Derived historicalTransferDeltasStroops mismatch: ${JSON.stringify(jsonSafe(deltas))}`,
    );
  }

  if (totalTransferred !== 20_000_000n) {
    throw new Error(`Derived historicalTransferTotalStroops mismatch: ${totalTransferred}`);
  }

  return {
    verifiedTxs,
    historicalTransfers,
    historicalTransferDeltasStroops: {
      vault: deltas.vault.toString(),
      owner: deltas.owner.toString(),
      vendor_research: deltas.vendor_research.toString(),
      vendor_vision: deltas.vendor_vision.toString(),
    },
    historicalTransferTotalStroops: totalTransferred.toString(),
  };
}

export function verifyRejectedSimulations(rejectedSimulations, config = CANONICAL_V2_CONFIG) {
  if (!Array.isArray(rejectedSimulations) || rejectedSimulations.length !== 5) {
    throw new Error(
      `Expected 5 rejectedSimulations, got ${Array.isArray(rejectedSimulations) ? rejectedSimulations.length : typeof rejectedSimulations}`,
    );
  }
  const inv3 = sha256Hex("float402:stellar:v2:vision:overcap");
  const inv4 = sha256Hex("float402:stellar:v2:vision:wrongvendor");
  const expectedSpecs = new Map([
    [
      "pay_over_cap",
      {
        stage: "3",
        actor: "vision",
        grantId: "vision",
        vendor: "vendor_vision",
        invoiceId: inv3,
        attemptedAmountStroops: "2500000",
        rejectionKind: "contract_simulation",
        errorCode: "Error(Contract, #15) — ExceedsGrantRemaining",
        rawFragments: ["HostError: Error(Contract, #15)"],
        cmdFragments: [
          config.contractId,
          "--source-account f402-vision",
          " pay ",
          "--grant_id vision",
          `--invoice_id ${inv3}`,
          `--vendor ${config.actors.vendor_vision}`,
          "--amount 2500000",
        ],
      },
    ],
    [
      "pay_wrong_vendor",
      {
        stage: "3",
        actor: "vision",
        grantId: "vision",
        vendor: "vendor_research",
        invoiceId: inv4,
        attemptedAmountStroops: "500000",
        rejectionKind: "contract_simulation",
        errorCode: "Error(Contract, #13) — InvalidVendor",
        rawFragments: ["HostError: Error(Contract, #13)"],
        cmdFragments: [
          config.contractId,
          "--source-account f402-vision",
          " pay ",
          "--grant_id vision",
          `--invoice_id ${inv4}`,
          `--vendor ${config.actors.vendor_research}`,
          "--amount 500000",
        ],
      },
    ],
    [
      "unauthorized_close",
      {
        stage: "3",
        actor: "manager",
        grantId: null,
        vendor: null,
        invoiceId: null,
        attemptedAmountStroops: null,
        rejectionKind: "missing_owner_signature",
        errorCode: "AuthEnforcement — Missing Owner signature (GD6G27...)",
        rawFragments: [`Missing signing key for account ${config.actors.owner}`],
        cmdFragments: [config.contractId, "--source-account f402-manager", "-- close"],
      },
    ],
    [
      "grant_unapproved_pair",
      {
        stage: "3",
        actor: "manager",
        grantId: "sybil",
        vendor: "vendor_vision",
        invoiceId: null,
        attemptedAmountStroops: "1000000",
        rejectionKind: "contract_simulation",
        errorCode: "Error(Contract, #21) — PairNotApproved",
        rawFragments: ["HostError: Error(Contract, #21)"],
        cmdFragments: [
          config.contractId,
          "--source-account f402-manager",
          " grant ",
          "--grant_id sybil",
          `--agent ${config.actors.research}`,
          `--vendor ${config.actors.vendor_vision}`,
          "--cap 1000000",
          "--max_per_payment 500000",
        ],
      },
    ],
    [
      "unauthorized_approve_pair",
      {
        stage: "3",
        actor: "manager",
        grantId: null,
        vendor: "vendor_vision",
        invoiceId: null,
        attemptedAmountStroops: null,
        rejectionKind: "missing_owner_signature",
        errorCode: "AuthEnforcement — Missing Owner signature (GD6G27...)",
        rawFragments: [`Missing signing key for account ${config.actors.owner}`],
        cmdFragments: [
          config.contractId,
          "--source-account f402-manager",
          " approve_pair ",
          `--agent ${config.actors.research}`,
          `--vendor ${config.actors.vendor_vision}`,
        ],
      },
    ],
  ]);

  const seenActions = new Set();
  for (const rej of rejectedSimulations) {
    if (!rej || typeof rej !== "object") {
      throw new Error("Rejected simulation entry must be an object");
    }
    if (rej.txHash !== null) {
      throw new Error(`Rejected simulation ${rej.label} must have txHash === null`);
    }
    if (rej.status !== "Rejected during simulation") {
      throw new Error(`Rejected simulation ${rej.label} has invalid status: ${rej.status}`);
    }
    if (rej.evidenceNature !== "historical_cli_log") {
      throw new Error(
        `Rejected simulation ${rej.action} must mark evidenceNature === "historical_cli_log", got ${rej.evidenceNature}`,
      );
    }
    const spec = expectedSpecs.get(rej.action);
    if (!spec) {
      throw new Error(`Unexpected rejectedSimulation action: ${rej.action}`);
    }
    if (seenActions.has(rej.action)) {
      throw new Error(`Duplicate rejectedSimulation action: ${rej.action}`);
    }
    seenActions.add(rej.action);

    if (rej.stage !== spec.stage) {
      throw new Error(`Rejected simulation ${rej.action} stage mismatch: got ${rej.stage}`);
    }
    if (rej.actor !== spec.actor) {
      throw new Error(`Rejected simulation ${rej.action} actor mismatch: expected=${spec.actor}, got=${rej.actor}`);
    }
    if ((rej.grantId ?? null) !== spec.grantId) {
      throw new Error(`Rejected simulation ${rej.action} grantId mismatch: got ${rej.grantId}`);
    }
    if ((rej.vendor ?? null) !== spec.vendor) {
      throw new Error(`Rejected simulation ${rej.action} vendor mismatch: got ${rej.vendor}`);
    }
    if ((rej.invoiceId ?? null) !== spec.invoiceId) {
      throw new Error(`Rejected simulation ${rej.action} invoiceId mismatch: got ${rej.invoiceId}`);
    }
    if ((rej.attemptedAmountStroops ?? null) !== spec.attemptedAmountStroops) {
      throw new Error(
        `Rejected simulation ${rej.action} attemptedAmountStroops mismatch: got ${rej.attemptedAmountStroops}`,
      );
    }
    if (rej.rejectionKind !== spec.rejectionKind) {
      throw new Error(
        `Rejected simulation ${rej.action} invalid rejectionKind=${rej.rejectionKind} (expected ${spec.rejectionKind})`,
      );
    }
    if (rej.errorCode !== spec.errorCode) {
      throw new Error(
        `Rejected simulation ${rej.action} errorCode mismatch: expected="${spec.errorCode}", got="${rej.errorCode}"`,
      );
    }
    if (typeof rej.rawError !== "string" || !spec.rawFragments.every((f) => rej.rawError.includes(f))) {
      throw new Error(`Rejected simulation ${rej.action} rawError mismatch: got=${rej.rawError}`);
    }
    if ("reproduceCommand" in rej) {
      throw new Error(`Rejected simulation ${rej.action} must replace reproduceCommand with historicalCommand`);
    }
    if (typeof rej.historicalCommand !== "string") {
      throw new Error(`Rejected simulation ${rej.action} missing historicalCommand`);
    }
    if (rej.historicalCommand.includes("--send=no")) {
      throw new Error(
        `Historical Stage-3 record ${rej.action} must not falsely claim --send=no (absent in original active-mission run)`,
      );
    }
    if (!spec.cmdFragments.every((f) => rej.historicalCommand.includes(f))) {
      throw new Error(
        `Rejected simulation ${rej.action} historicalCommand missing canonical arguments/authority: ${rej.historicalCommand}`,
      );
    }
    if (typeof rej.closedContractNote !== "string" || rej.closedContractNote.trim().length === 0) {
      throw new Error(`Rejected simulation ${rej.action} missing closedContractNote`);
    }
  }
  if (seenActions.size !== expectedSpecs.size) {
    throw new Error(`Expected ${expectedSpecs.size} unique rejectedSimulation actions, got ${seenActions.size}`);
  }
}

export function verifyPostCloseProbes(probes, config = CANONICAL_V2_CONFIG) {
  if (!Array.isArray(probes) || probes.length !== 2) {
    throw new Error(
      `postCloseUnsignedProbes must contain exactly 2 unique probes, got ${Array.isArray(probes) ? probes.length : typeof probes}`,
    );
  }
  const expectedSpecs = new Map([
    [
      "post_close_pay_unsigned_probe",
      {
        actor: "vision",
        cmdFragments: [
          `--id ${config.contractId}`,
          `--source-account ${config.actors.vision}`,
          `--rpc-url ${config.rpcUrl}`,
          `--network-passphrase "${config.networkPassphrase}"`,
          "--send=no",
          "-- pay",
          "--grant_id vision",
          "--invoice_id eb51b69848516bf4896f70e8400df46b1d689253a8a9bf32062374628f35eb36",
          `--vendor ${config.actors.vendor_vision}`,
          "--amount 2500000",
        ],
      },
    ],
    [
      "post_close_grant_unsigned_probe",
      {
        actor: "manager",
        cmdFragments: [
          `--id ${config.contractId}`,
          `--source-account ${config.actors.manager}`,
          `--rpc-url ${config.rpcUrl}`,
          `--network-passphrase "${config.networkPassphrase}"`,
          "--send=no",
          "-- grant",
          "--grant_id sybil",
          `--agent ${config.actors.research}`,
          `--vendor ${config.actors.vendor_vision}`,
          "--cap 1000000",
          "--max_per_payment 500000",
          `--expiry ${config.grantExpiry.toString()}`,
        ],
      },
    ],
  ]);

  const seenActions = new Set();
  for (const p of probes) {
    if (!p || typeof p !== "object") {
      throw new Error("postCloseUnsignedProbe must be an object");
    }
    const spec = expectedSpecs.get(p.action);
    if (!spec) {
      throw new Error(`Unexpected postCloseUnsignedProbe action: ${String(p.action)}`);
    }
    if (seenActions.has(p.action)) {
      throw new Error(`Duplicate postCloseUnsignedProbe action: ${p.action}`);
    }
    seenActions.add(p.action);

    if (p.evidenceNature !== "dated_simulation_log") {
      throw new Error(
        `Post-close probe ${p.action} must mark evidenceNature === "dated_simulation_log", got ${String(p.evidenceNature)}`,
      );
    }
    if (typeof p.label !== "string" || p.label.trim().length === 0) {
      throw new Error(`Post-close probe ${p.action} missing non-empty label`);
    }
    if (
      typeof p.capturedAtUtc !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(p.capturedAtUtc) ||
      Number.isNaN(Date.parse(p.capturedAtUtc))
    ) {
      throw new Error(
        `Post-close probe ${p.action} missing valid ISO-8601 UTC capturedAtUtc: ${String(p.capturedAtUtc)}`,
      );
    }
    if (typeof p.ledger !== "number" || !Number.isSafeInteger(p.ledger) || p.ledger <= 6494335) {
      throw new Error(`Post-close probe ${p.action} invalid post-close ledger: ${String(p.ledger)}`);
    }
    if (p.actor !== spec.actor) {
      throw new Error(`Post-close probe ${p.action} actor mismatch: expected=${spec.actor}, got=${String(p.actor)}`);
    }
    if (p.txHash !== null) {
      throw new Error(`Post-close probe ${p.action} must have txHash === null`);
    }
    if (p.status !== "Rejected during simulation") {
      throw new Error(`Post-close probe ${p.action} invalid status: ${p.status}`);
    }
    if (
      p.contractId !== config.contractId ||
      p.rpcUrl !== config.rpcUrl ||
      p.networkPassphrase !== config.networkPassphrase
    ) {
      throw new Error(`Post-close probe ${p.action} RPC/contract/network mismatch`);
    }
    if (p.errorCode !== "Error(Contract, #4) — MissionNotActive") {
      throw new Error(
        `Post-close probe ${p.action} must record exact Error(Contract, #4) — MissionNotActive, got=${String(p.errorCode)}`,
      );
    }
    if (
      typeof p.rawError !== "string" ||
      !p.rawError.includes("transaction simulation failed: HostError: Error(Contract, #4)")
    ) {
      throw new Error(
        `Post-close probe ${p.action} rawError missing "transaction simulation failed: HostError: Error(Contract, #4)"`,
      );
    }
    if (typeof p.unsignedCommand !== "string") {
      throw new Error(`Post-close probe ${p.action} unsignedCommand must be a string`);
    }
    const trimmedCmd = p.unsignedCommand.trim();
    if (/[\r\n]/.test(trimmedCmd) || !trimmedCmd.startsWith("stellar contract invoke ")) {
      throw new Error(
        `Post-close probe ${p.action} unsignedCommand must start with single-line "stellar contract invoke ": ${p.unsignedCommand}`,
      );
    }
    for (const frag of spec.cmdFragments) {
      if (!trimmedCmd.includes(frag)) {
        throw new Error(
          `Post-close probe ${p.action} unsignedCommand missing required fragment "${frag}": ${p.unsignedCommand}`,
        );
      }
    }
  }
  if (seenActions.size !== expectedSpecs.size) {
    throw new Error(`Expected ${expectedSpecs.size} unique postCloseUnsignedProbes, got ${seenActions.size}`);
  }
}

export function verifyContractReadback({
  status,
  grants,
  approvedPairs,
  vaultSacBalance,
  statusLedgerCloseTime = null,
  config = CANONICAL_V2_CONFIG,
}) {
  if (!status || typeof status !== "object") {
    throw new Error("Missing contract status()");
  }
  if (status.owner !== config.actors.owner) {
    throw new Error(`Contract status.owner mismatch: expected=${config.actors.owner}, got=${status.owner}`);
  }
  if (status.manager !== config.actors.manager) {
    throw new Error(`Contract status.manager mismatch: expected=${config.actors.manager}, got=${status.manager}`);
  }
  if (status.asset !== config.assetContractId) {
    throw new Error(`Contract status.asset mismatch: expected=${config.assetContractId}, got=${status.asset}`);
  }
  if (toBigIntField(status.mission_expiry, "status.mission_expiry") !== config.missionExpiry) {
    throw new Error(
      `Contract status.mission_expiry mismatch: expected=${config.missionExpiry}, got=${String(status.mission_expiry)}`,
    );
  }
  if (Number(status.status) !== config.expectedContractStatus) {
    throw new Error(
      `Contract status.status mismatch: expected=${config.expectedContractStatus} (Closed), got=${String(status.status)}`,
    );
  }
  if (Number(status.grant_count) !== config.expectedGrantCount) {
    throw new Error(
      `Contract status.grant_count mismatch: expected=${config.expectedGrantCount}, got=${String(status.grant_count)}`,
    );
  }
  if (typeof status.expired !== "boolean") {
    throw new Error(`Contract status.expired must be a boolean, got ${typeof status.expired}`);
  }
  if (statusLedgerCloseTime !== null && statusLedgerCloseTime !== undefined) {
    const closeTime = toBigIntField(statusLedgerCloseTime, "statusLedgerCloseTime");
    if (closeTime <= 0n) {
      throw new Error(`Invalid statusLedgerCloseTime: ${closeTime}`);
    }
    const expectedExpired = closeTime >= config.missionExpiry;
    if (status.expired !== expectedExpired) {
      throw new Error(
        `Contract status.expired=${String(status.expired)} contradicts ledger closeTime=${closeTime} vs mission_expiry=${config.missionExpiry} (expected expired=${String(expectedExpired)})`,
      );
    }
  }

  const funded = toBigIntField(status.funded, "funded");
  const spent = toBigIntField(status.spent, "spent");
  const unlocked = toBigIntField(status.unlocked, "unlocked");
  const activeAllocated = toBigIntField(status.active_allocated, "active_allocated");
  const refunded = toBigIntField(status.refunded, "refunded");
  const actualBalance = toBigIntField(status.actual_token_balance, "actual_token_balance");
  const untrackedSurplus = toBigIntField(status.untracked_surplus, "untracked_surplus");

  if (
    funded !== BigInt(config.expectedAccounting.fundedStroops) ||
    spent !== BigInt(config.expectedAccounting.totalSpentStroops) ||
    unlocked !== 0n ||
    activeAllocated !== 0n ||
    refunded !== BigInt(config.expectedAccounting.refundedStroops) ||
    actualBalance !== BigInt(config.expectedAccounting.vaultFinalBalanceStroops) ||
    untrackedSurplus !== 0n
  ) {
    throw new Error(
      `Contract final accounting values mismatch: funded=${funded}, spent=${spent}, unlocked=${unlocked}, active=${activeAllocated}, refunded=${refunded}, balance=${actualBalance}, surplus=${untrackedSurplus}`,
    );
  }

  if (funded !== spent + unlocked + activeAllocated + refunded) {
    throw new Error(
      `Accounting invariant failed: funded=${funded} != ${spent + unlocked + activeAllocated + refunded}`,
    );
  }
  if (actualBalance !== unlocked + activeAllocated + untrackedSurplus) {
    throw new Error(
      `Balance invariant failed: balance=${actualBalance} != ${unlocked + activeAllocated + untrackedSurplus}`,
    );
  }

  if (!Array.isArray(grants) || grants.length !== config.expectedGrants.length) {
    throw new Error(`Expected ${config.expectedGrants.length} grants from list_grants(), got ${Array.isArray(grants) ? grants.length : typeof grants}`);
  }
  let grantsRemainingSum = 0n;
  for (const g of grants) {
    grantsRemainingSum += toBigIntField(g.remaining, `grant.${g.grant_id}.remaining`);
  }
  if (grantsRemainingSum !== activeAllocated) {
    throw new Error(
      `Grants remaining sum mismatch: ${grantsRemainingSum} != active_allocated=${activeAllocated}`,
    );
  }
  for (const expGrant of config.expectedGrants) {
    const actualGrant = grants.find((g) => g && g.grant_id === expGrant.grant_id);
    if (!actualGrant) {
      throw new Error(`Missing expected grant "${expGrant.grant_id}" in list_grants()`);
    }
    if (
      actualGrant.agent !== expGrant.agent ||
      actualGrant.vendor !== expGrant.vendor ||
      toBigIntField(actualGrant.cap, `${expGrant.grant_id}.cap`) !== expGrant.cap ||
      toBigIntField(actualGrant.spent, `${expGrant.grant_id}.spent`) !== expGrant.spent ||
      toBigIntField(actualGrant.remaining, `${expGrant.grant_id}.remaining`) !== expGrant.remaining ||
      toBigIntField(actualGrant.max_per_payment, `${expGrant.grant_id}.max_per_payment`) !== expGrant.max_per_payment ||
      Boolean(actualGrant.revoked) !== expGrant.revoked ||
      Number(actualGrant.computed_status) !== expGrant.computed_status ||
      Boolean(actualGrant.pair_approved) !== expGrant.pair_approved
    ) {
      throw new Error(
        `Grant "${expGrant.grant_id}" mismatch: got=${JSON.stringify(jsonSafe(actualGrant))}`,
      );
    }
  }

  if (!Array.isArray(approvedPairs) || approvedPairs.length !== config.expectedApprovedPairs.length) {
    throw new Error(`Expected ${config.expectedApprovedPairs.length} approved pairs, got ${Array.isArray(approvedPairs) ? approvedPairs.length : typeof approvedPairs}`);
  }
  for (const p of approvedPairs) {
    if (!p || typeof p !== "object" || typeof p.agent !== "string" || typeof p.vendor !== "string") {
      throw new Error(`Invalid approvedPair entry: ${JSON.stringify(p)}`);
    }
  }
  for (const expPair of config.expectedApprovedPairs) {
    const found = approvedPairs.some(
      (p) => p.agent === expPair.agent && p.vendor === expPair.vendor,
    );
    if (!found) {
      throw new Error(
        `Missing expected approved pair (${expPair.agent}, ${expPair.vendor}) in list_approved_pairs()`,
      );
    }
  }

  const vaultBal = toBigIntField(vaultSacBalance, "balance.vault");
  if (vaultBal !== actualBalance) {
    throw new Error(
      `Vault SAC balance mismatch: SAC balance(${config.contractId})=${vaultBal} != status.actual_token_balance=${actualBalance}`,
    );
  }
}

export function verifyAllEvidence({
  netPassphrase,
  instance,
  liveWasmBytes,
  confirmedTxs,
  txRecordsByHash,
  rejectedSimulations,
  status,
  grants,
  approvedPairs,
  vaultSacBalance,
  statusLedgerCloseTime = null,
  config = CANONICAL_V2_CONFIG,
}) {
  if (netPassphrase !== config.networkPassphrase) {
    throw new Error(`Unexpected network passphrase: expected=${config.networkPassphrase}, got=${netPassphrase}`);
  }

  const wasmInfo = verifyWasmHash({
    instance,
    liveWasmBytes,
    expectedWasmHash: config.wasmHash,
    expectedByteLength: config.wasmByteLength,
  });

  verifyRejectedSimulations(rejectedSimulations, config);

  const lifecycle = verifyLifecycleAndTransfers({
    confirmedTxs,
    txRecordsByHash,
    config,
  });

  verifyContractReadback({
    status,
    grants,
    approvedPairs,
    vaultSacBalance,
    statusLedgerCloseTime,
    config,
  });

  return {
    wasmInfo,
    ...lifecycle,
  };
}

async function simulateReadOnly(server, sourceAddr, contractId, method, args = []) {
  const account = new Account(sourceAddr, "0");
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation error on ${contractId}.${method}: ${sim.error}`);
  }
  if (!sim.result?.retval) {
    throw new Error(`Missing retval on ${contractId}.${method}`);
  }
  return {
    latestLedger: sim.latestLedger,
    value: scValToNative(sim.result.retval),
  };
}

async function main() {
  if (!fs.existsSync(EVIDENCE_PATH)) {
    throw new Error(`Evidence file not found: ${EVIDENCE_PATH}`);
  }
  const evidence = JSON.parse(fs.readFileSync(EVIDENCE_PATH, "utf8"));
  assertEvidenceMatchesCanonicalConfig(evidence, CANONICAL_V2_CONFIG);
  verifyPostCloseProbes(evidence.postCloseUnsignedProbes, CANONICAL_V2_CONFIG);

  const rpcUrl = CANONICAL_V2_CONFIG.rpcUrl;
  const server = new rpc.Server(rpcUrl);

  const net = await server.getNetwork();
  const instance = await server.getContractInstance(CANONICAL_V2_CONFIG.contractId);
  const liveWasmBytes = await server.getContractWasmByContractId(CANONICAL_V2_CONFIG.contractId);

  const txRecordsByHash = new Map();
  for (const item of evidence.confirmedTxs) {
    if (!/^[0-9a-fA-F]{64}$/.test(item.txHash)) {
      throw new Error(`Invalid tx hash format for ${item.label}: ${item.txHash}`);
    }
    const tx = await server.getTransaction(item.txHash);
    txRecordsByHash.set(item.txHash, tx);
  }

  const ownerAddr = CANONICAL_V2_CONFIG.actors.owner;
  const readLedgers = [];
  const trackReadLedger = (ledgerVal, label) => {
    const parsed = Number(ledgerVal);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new Error(`Invalid simulation latestLedger on ${label}: ${String(ledgerVal)}`);
    }
    readLedgers.push(parsed);
  };

  const vaultStatusSim = await simulateReadOnly(server, ownerAddr, CANONICAL_V2_CONFIG.contractId, "status");
  trackReadLedger(vaultStatusSim.latestLedger, "status");

  let statusLedgerCloseTime = null;
  try {
    const latestLedgerInfo = await server.getLatestLedger();
    if (
      latestLedgerInfo &&
      Number(latestLedgerInfo.sequence) === Number(vaultStatusSim.latestLedger) &&
      latestLedgerInfo.closeTime !== undefined &&
      latestLedgerInfo.closeTime !== null
    ) {
      statusLedgerCloseTime = String(latestLedgerInfo.closeTime);
    } else {
      const ledgerPage = await server.getLedgers({
        startLedger: Number(vaultStatusSim.latestLedger),
        limit: 1,
      });
      const matched = ledgerPage?.ledgers?.[0];
      if (
        matched &&
        Number(matched.sequence) === Number(vaultStatusSim.latestLedger) &&
        matched.ledgerCloseTime !== undefined &&
        matched.ledgerCloseTime !== null
      ) {
        statusLedgerCloseTime = String(matched.ledgerCloseTime);
      }
    }
  } catch {
    statusLedgerCloseTime = null;
  }

  const grantsSim = await simulateReadOnly(server, ownerAddr, CANONICAL_V2_CONFIG.contractId, "list_grants");
  trackReadLedger(grantsSim.latestLedger, "list_grants");
  const pairsSim = await simulateReadOnly(
    server,
    ownerAddr,
    CANONICAL_V2_CONFIG.contractId,
    "list_approved_pairs",
  );
  trackReadLedger(pairsSim.latestLedger, "list_approved_pairs");

  const balances = {};
  for (const [key, addr] of [
    ["vault", CANONICAL_V2_CONFIG.contractId],
    ["owner", CANONICAL_V2_CONFIG.actors.owner],
    ["vendor_research", CANONICAL_V2_CONFIG.actors.vendor_research],
    ["vendor_vision", CANONICAL_V2_CONFIG.actors.vendor_vision],
  ]) {
    const balSim = await simulateReadOnly(
      server,
      ownerAddr,
      CANONICAL_V2_CONFIG.assetContractId,
      "balance",
      [new Address(addr).toScVal()],
    );
    trackReadLedger(balSim.latestLedger, `balance.${key}`);
    balances[key] = toBigIntField(balSim.value, `balance.${key}`);
  }

  const ledgerRange = {
    min: Math.min(...readLedgers),
    max: Math.max(...readLedgers),
  };
  const atomicLedgerRead = ledgerRange.min === ledgerRange.max;
  const ledgerReadNote = atomicLedgerRead
    ? `All 7 RPC simulations settled on ledger #${ledgerRange.min}; static JSON snapshot remains a historical point-in-time artifact (not a live atomic read when replayed offline).`
    : `RPC simulations spanned non-atomic ledgers #${ledgerRange.min}..#${ledgerRange.max}; static JSON snapshot is a historical point-in-time record.`;

  const verified = verifyAllEvidence({
    netPassphrase: net.passphrase,
    instance,
    liveWasmBytes,
    confirmedTxs: evidence.confirmedTxs,
    txRecordsByHash,
    rejectedSimulations: evidence.rejectedSimulations,
    status: vaultStatusSim.value,
    grants: grantsSim.value,
    approvedPairs: pairsSim.value,
    vaultSacBalance: balances.vault,
    statusLedgerCloseTime,
    config: CANONICAL_V2_CONFIG,
  });

  // Observational live balance deltas against pre-demo snapshot (never fails historical proof)
  const pre = evidence.preDemoSacBalancesStroops ?? {
    vault: "0",
    owner: "0",
    vendor_research: "0",
    vendor_vision: "0",
  };
  const liveSacDeltas = {
    vault: balances.vault,
    owner: balances.owner - BigInt(pre.owner),
    vendor_research: balances.vendor_research - BigInt(pre.vendor_research),
    vendor_vision: balances.vendor_vision - BigInt(pre.vendor_vision),
  };

  const snapshot = jsonSafe({
    verified: true,
    verifiedAtUtc: new Date().toISOString(),
    rpcUrl,
    networkPassphrase: net.passphrase,
    protocolVersion: Number(net.protocolVersion),
    latestLedger: ledgerRange.max,
    ledgerRange,
    atomicLedgerRead,
    statusLedgerCloseTime,
    ledgerReadNote,
    contractId: CANONICAL_V2_CONFIG.contractId,
    onChainWasmHash: verified.wasmInfo.liveWasmSha256,
    wasmByteLength: verified.wasmInfo.wasmByteLength,
    wasmHashMatches: verified.wasmInfo.wasmHashMatches,
    assetContractId: CANONICAL_V2_CONFIG.assetContractId,
    assetSymbol: CANONICAL_V2_CONFIG.assetSymbol,
    contractStatus: vaultStatusSim.value,
    grants: grantsSim.value,
    approvedPairs: pairsSim.value,
    historicalTransferDeltasStroops: verified.historicalTransferDeltasStroops,
    historicalTransferTotalStroops: verified.historicalTransferTotalStroops,
    historicalTransfers: verified.historicalTransfers,
    sacBalancesStroops: balances,
    sacBalanceDeltasStroops: liveSacDeltas,
    verifiedTxCount: verified.verifiedTxs.length,
    verifiedTxs: verified.verifiedTxs,
    rejectedSimulationCount: evidence.rejectedSimulations.length,
    invariantCheck: "PASS: funded == spent + unlocked + active_allocated + refunded",
  });

  const out = JSON.stringify(snapshot, null, 2) + "\n";
  fs.writeFileSync(SNAPSHOT_PATH, out, "utf8");
  if (fs.existsSync(path.dirname(WEB_SNAPSHOT_PATH))) {
    fs.writeFileSync(WEB_SNAPSHOT_PATH, out, "utf8");
  }
  console.log(out);
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error("VERIFICATION FAILED:", err);
    process.exit(1);
  });
}
