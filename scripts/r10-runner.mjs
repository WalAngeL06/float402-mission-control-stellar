import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  Account,
  Address,
  Contract,
  Networks,
  StrKey,
  TimeoutInfinite,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { validateR10OperationManifest } from "./r10-preflight.mjs";
import {
  deriveContractIdFromPreimage,
  extractSacTransfersFromMeta,
  parseEnvelope,
  toBigIntField,
} from "./verify-testnet.mjs";
import { inspectContractState } from "../sdk/rpc-planner.mjs";
import { createVerifiedRescueArtifact } from "../web/src/lib/rescue/rescue-artifacts.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_MANIFEST_PATH = path.join(REPO_ROOT, "scripts", "r10-operation-manifest.json");
const DEFAULT_RPC_URL = "https://soroban-testnet.stellar.org";
const DEFAULT_HORIZON_URL = "https://horizon-testnet.stellar.org";
const EXPECTED_PASSPHRASE = Networks.TESTNET;
const HEX64_RE = /^[0-9a-f]{64}$/;
const TRANSPORT_ERR_RE =
  /timed out|timeout|error sending request|connection refused|connection reset|could not resolve|failed to lookup|HTTP status|502 Bad Gateway|503 Service|504 Gateway|transport error|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed/i;

function logStderr(msg) {
  process.stderr.write(`${msg}\n`);
}

function fail(message, exitCode = 1) {
  const err = new Error(message);
  err.exitCode = exitCode;
  throw err;
}

function resolveEndpointUrls() {
  const rawRpc = process.env.R10_RPC_URL || DEFAULT_RPC_URL;
  const rawHorizon = process.env.R10_HORIZON_URL || DEFAULT_HORIZON_URL;
  const allowLocalMock = process.env.R10_ALLOW_MOCK_LOCAL_RPC === "1";

  const isLocal127 = (u) => /^http:\/\/127\.0\.0\.1:\d+(?:\/.*)?$/.test(u);
  if (rawRpc !== DEFAULT_RPC_URL && !(allowLocalMock && isLocal127(rawRpc))) {
    fail(`FATAL: Untrusted R10_RPC_URL '${rawRpc}'. Only Testnet RPC or gated 127.0.0.1 mock is allowed.`);
  }
  if (rawHorizon !== DEFAULT_HORIZON_URL && !(allowLocalMock && isLocal127(rawHorizon))) {
    fail(
      `FATAL: Untrusted R10_HORIZON_URL '${rawHorizon}'. Only Testnet Horizon or gated 127.0.0.1 mock is allowed.`,
    );
  }
  return { rpcUrl: rawRpc, horizonUrl: rawHorizon };
}

function writeFileAtomic(filePath, contentStr) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tmpPath = path.join(dir, `.${base}.tmp.${process.pid}.${Date.now()}`);
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, "w", 0o600);
    fs.writeFileSync(fd, contentStr, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function writeCheckpointAtomic(checkpointPath, checkpointObj) {
  writeFileAtomic(checkpointPath, `${JSON.stringify(checkpointObj, null, 2)}\n`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonStrict(url, init, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status} from ${url}${errBody ? `: ${errBody.slice(0, 300)}` : ""}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function rpcCall(rpcUrl, method, params, timeoutMs = 15000) {
  const payload = {
    jsonrpc: "2.0",
    id: 1,
    method,
    ...(params !== undefined ? { params } : {}),
  };
  const json = await fetchJsonStrict(
    rpcUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
    timeoutMs,
  );
  if (!json || json.jsonrpc !== "2.0") {
    throw new Error(`Malformed JSON-RPC envelope on ${method}.`);
  }
  if (json.error) {
    const msg = json.error.message ? String(json.error.message) : JSON.stringify(json.error);
    throw new Error(`RPC error on ${method}: ${msg}`);
  }
  if (!("result" in json)) {
    throw new Error(`Missing JSON-RPC result on ${method}.`);
  }
  return json.result;
}

function runStellarCli(stellarBin, args, { input = undefined, env = process.env, timeoutMs = 30000 } = {}) {
  const isNodeScript = stellarBin.endsWith(".mjs") || stellarBin.endsWith(".js");
  const cmd = isNodeScript ? process.execPath : stellarBin;
  const fullArgs = isNodeScript ? [stellarBin, ...args] : args;
  const res = spawnSync(cmd, fullArgs, {
    input,
    env,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 10 * 1024 * 1024,
  });
  return {
    status: res.status,
    signal: res.signal,
    error: res.error ? res.error.message : null,
    stdout: typeof res.stdout === "string" ? res.stdout : "",
    stderr: typeof res.stderr === "string" ? res.stderr : "",
  };
}

function normalizeArgVal(val) {
  if (val instanceof Uint8Array || Buffer.isBuffer(val)) {
    return Buffer.from(val).toString("hex");
  }
  return val;
}

function valuesEqual(a, b) {
  if (typeof a === "bigint" && typeof b === "bigint") return a === b;
  return a === b;
}

function getExpectedInvokeArgs(op, grantExpiry) {
  switch (op.fn) {
    case "approve_pair":
    case "revoke_pair":
      return [op.agentAddress, op.vendorAddress];
    case "fund":
      return [BigInt(op.amountStroops)];
    case "grant":
      return [
        op.grantId,
        op.agentAddress,
        op.vendorAddress,
        BigInt(op.capStroops),
        BigInt(op.maxPerPaymentStroops),
        grantExpiry,
      ];
    case "pay":
      return [op.grantId, op.invoiceId, op.vendorAddress, BigInt(op.amountStroops)];
    case "revoke":
      return [op.grantId];
    case "close":
      return [];
    default:
      fail(`FATAL: Unsupported invoke function '${op.fn}' on ${op.stepId}.`);
  }
}

function buildInvokeCliArgs(op, grantExpiry) {
  switch (op.fn) {
    case "approve_pair":
    case "revoke_pair":
      return [op.fn, "--agent", op.agentAddress, "--vendor", op.vendorAddress];
    case "fund":
      return ["fund", "--amount", op.amountStroops];
    case "grant":
      return [
        "grant",
        "--grant_id",
        op.grantId,
        "--agent",
        op.agentAddress,
        "--vendor",
        op.vendorAddress,
        "--cap",
        op.capStroops,
        "--max_per_payment",
        op.maxPerPaymentStroops,
        "--expiry",
        grantExpiry.toString(10),
      ];
    case "pay":
      return [
        "pay",
        "--grant_id",
        op.grantId,
        "--invoice_id",
        op.invoiceId,
        "--vendor",
        op.vendorAddress,
        "--amount",
        op.amountStroops,
      ];
    case "revoke":
      return ["revoke", "--grant_id", op.grantId];
    case "close":
      return ["close"];
    default:
      fail(`FATAL: Unsupported invoke CLI function '${op.fn}' on ${op.stepId}.`);
  }
}

function parseStrictPositiveIntString(rawVal, label) {
  if (rawVal === undefined || rawVal === null) {
    fail(`FAIL-CLOSED: Missing ${label} in simulation response.`);
  }
  let s;
  if (typeof rawVal === "string") {
    s = rawVal.trim();
  } else if (typeof rawVal === "number" && Number.isSafeInteger(rawVal)) {
    s = String(rawVal);
  } else {
    fail(`FAIL-CLOSED: Malformed ${label} type (${typeof rawVal}).`);
  }
  if (!/^[1-9]\d*$/.test(s)) {
    fail(`FAIL-CLOSED: Invalid/non-positive ${label}: '${String(rawVal)}'.`);
  }
  return BigInt(s);
}

function bytesToHex(val, label) {
  if (val instanceof Uint8Array || Buffer.isBuffer(val)) {
    return Buffer.from(val).toString("hex");
  }
  fail(`FAIL-CLOSED: Expected byte buffer for ${label}, got ${typeof val}.`);
}

function verifyPreparedEnvelope({
  preparedXdr,
  op,
  manifest,
  expectedWasmHash = manifest.wasmHash,
  minResourceFee,
  simResourceFee,
  totalRunFeesBefore,
  deployedContractId,
  missionExpiry,
  grantExpiry,
}) {
  let tx;
  try {
    tx = TransactionBuilder.fromXDR(preparedXdr, EXPECTED_PASSPHRASE);
  } catch (err) {
    fail(
      `FAIL-CLOSED: Invalid prepared envelope XDR on ${op.stepId}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (tx.signatures.length !== 0) {
    fail(`FAIL-CLOSED: Prepared XDR unexpectedly already signed on ${op.stepId}.`);
  }
  if (tx.source !== op.expectedSignerAddress) {
    fail(
      `FAIL-CLOSED: Envelope source '${tx.source}' != expected '${op.expectedSignerAddress}' on ${op.stepId}.`,
    );
  }
  if (tx.operations.length !== 1 || tx.operations[0].type !== "invokeHostFunction") {
    fail(`FAIL-CLOSED: Envelope must contain exactly 1 invokeHostFunction op on ${op.stepId}.`);
  }

  const envelope = tx.toEnvelope();
  if (envelope.type !== "envelopeTypeTx" || envelope.value.tx.ext.type !== "sorobanData") {
    fail(`FAIL-CLOSED: Envelope missing sorobanData extension on ${op.stepId}.`);
  }
  const sorobanData = envelope.value.tx.ext.value;
  const envelopeResourceFee = BigInt(sorobanData.resourceFee);
  if (envelopeResourceFee <= 0n) {
    fail(`FAIL-CLOSED: Envelope sorobanData.resourceFee must be positive on ${op.stepId}.`);
  }
  if (envelopeResourceFee < minResourceFee) {
    fail(
      `FAIL-CLOSED: Envelope resourceFee (${envelopeResourceFee}) < minResourceFee (${minResourceFee}) on ${op.stepId}.`,
    );
  }
  if (envelopeResourceFee !== simResourceFee) {
    fail(
      `FAIL-CLOSED: Envelope resourceFee (${envelopeResourceFee}) != simulation transactionData.resourceFee (${simResourceFee}) on ${op.stepId}.`,
    );
  }
  const maxResourceFee = BigInt(op.maxResourceFeeStroops);
  const policyMaxResource = BigInt(manifest.feePolicy.maxResourceFeeStroops);
  if (envelopeResourceFee > maxResourceFee || envelopeResourceFee > policyMaxResource) {
    fail(
      `FAIL-CLOSED: ${op.stepId} resourceFee ${envelopeResourceFee} exceeds ceiling ${maxResourceFee} stroops.`,
    );
  }

  const totalFee = BigInt(tx.fee);
  const inclusionFee = totalFee - envelopeResourceFee;
  const maxInclusionFee = BigInt(op.maxInclusionFeeStroops);
  const policyMaxInclusion = BigInt(manifest.feePolicy.maxInclusionFeeStroops);
  if (inclusionFee <= 0n || inclusionFee > maxInclusionFee || inclusionFee > policyMaxInclusion) {
    fail(
      `FAIL-CLOSED: ${op.stepId} inclusionFee ${inclusionFee} out of policy bounds (1..${maxInclusionFee}).`,
    );
  }
  const maxTotalPerTx = BigInt(manifest.feePolicy.maxTotalFeePerTxStroops);
  if (totalFee > maxTotalPerTx) {
    fail(
      `FAIL-CLOSED: ${op.stepId} totalFee ${totalFee} exceeds maxTotalFeePerTxStroops ${maxTotalPerTx}.`,
    );
  }
  const maxRunFees = BigInt(manifest.feePolicy.maxTotalRunFeeStroops);
  if (totalRunFeesBefore + totalFee > maxRunFees) {
    fail(
      `FAIL-CLOSED: Cumulative run fees (${totalRunFeesBefore + totalFee}) exceed ${maxRunFees}.`,
    );
  }

  const fn = tx.operations[0].func;
  let derivedContractId = null;
  if (op.fn === "deploy_and_init") {
    if (fn.type !== "hostFunctionTypeCreateContractV2") {
      fail(`FAIL-CLOSED: Deploy step ${op.stepId} must use createContractV2, got ${fn.type}.`);
    }
    const createArgs = fn.createContractV2;
    if (createArgs.executable.type !== "contractExecutableWasm") {
      fail(`FAIL-CLOSED: Deploy executable must be contractExecutableWasm on ${op.stepId}.`);
    }
    const deployWasmHash = bytesToHex(createArgs.executable.value.value, "deploy.wasmHash");
    if (deployWasmHash !== expectedWasmHash) {
      fail(
        `FAIL-CLOSED: Deploy wasmHash ${deployWasmHash} != frozen ${expectedWasmHash} on ${op.stepId}.`,
      );
    }
    derivedContractId = deriveContractIdFromPreimage(
      createArgs.contractIdPreimage,
      EXPECTED_PASSPHRASE,
    );
    if (
      !StrKey.isValidContract(derivedContractId) ||
      derivedContractId === manifest.forbiddenHistoricalClosedContractId
    ) {
      fail(
        `FAIL-CLOSED: Derived contractId '${derivedContractId}' is invalid or matches forbidden historical contract.`,
      );
    }
    const ctorDecoded = createArgs.constructorArgs.map((a) => normalizeArgVal(scValToNative(a)));
    const expectedCtor = [
      op.ownerAddress,
      op.managerAddress,
      op.assetContractId,
      missionExpiry,
    ];
    if (
      ctorDecoded.length !== expectedCtor.length ||
      ctorDecoded.some((val, idx) => !valuesEqual(val, expectedCtor[idx]))
    ) {
      fail(
        `FAIL-CLOSED: Deploy constructorArgs mismatch on ${op.stepId}: got=${JSON.stringify(ctorDecoded.map((v) => String(v)))}.`,
      );
    }
  } else {
    if (fn.type !== "hostFunctionTypeInvokeContract") {
      fail(`FAIL-CLOSED: Step ${op.stepId} must invoke contract function, got ${fn.type}.`);
    }
    const inv = fn.invokeContract;
    const targetContractId = Address.fromScAddress(inv.contractAddress).toString();
    if (
      targetContractId === manifest.forbiddenHistoricalClosedContractId ||
      targetContractId !== deployedContractId
    ) {
      fail(
        `FAIL-CLOSED: Target contract '${targetContractId}' != deployed '${deployedContractId}' (or matches forbidden historical closed contract) on ${op.stepId}.`,
      );
    }
    const fnName = inv.functionName.toString();
    if (fnName !== op.fn) {
      fail(`FAIL-CLOSED: Function mismatch on ${op.stepId}: expected '${op.fn}', got '${fnName}'.`);
    }
    const decodedArgs = inv.args.map((a) => normalizeArgVal(scValToNative(a)));
    const expectedArgs = getExpectedInvokeArgs(op, grantExpiry);
    if (
      decodedArgs.length !== expectedArgs.length ||
      decodedArgs.some((val, idx) => !valuesEqual(val, expectedArgs[idx]))
    ) {
      fail(
        `FAIL-CLOSED: Decoded invoke args mismatch on ${op.stepId} (${op.fn}): expected=${JSON.stringify(expectedArgs.map((v) => String(v)))}, got=${JSON.stringify(decodedArgs.map((v) => String(v)))}.`,
      );
    }
  }

  return {
    preparedTx: tx,
    derivedContractId,
    inclusionFeeStroops: inclusionFee.toString(10),
    resourceFeeStroops: envelopeResourceFee.toString(10),
    totalFeeStroops: totalFee.toString(10),
    totalFeeBigInt: totalFee,
  };
}

function assertSignedEnvelopeMatchesPrepared(preparedTx, signedXdr, op) {
  let signedTx;
  try {
    signedTx = TransactionBuilder.fromXDR(signedXdr, EXPECTED_PASSPHRASE);
  } catch (err) {
    fail(
      `FAIL-CLOSED: Signed XDR invalid on ${op.stepId}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const prepSigBase = Buffer.from(preparedTx.signatureBase());
  const signedSigBase = Buffer.from(signedTx.signatureBase());
  if (Buffer.compare(prepSigBase, signedSigBase) !== 0) {
    fail(`FAIL-CLOSED: Signed XDR signatureBase differs from verified prepared envelope on ${op.stepId}.`);
  }
  const prepTxBytes = Buffer.from(preparedTx.toEnvelope().value.tx.toXdr());
  const signedTxBytes = Buffer.from(signedTx.toEnvelope().value.tx.toXdr());
  if (Buffer.compare(prepTxBytes, signedTxBytes) !== 0) {
    fail(`FAIL-CLOSED: Signed inner Transaction XDR was altered after verification on ${op.stepId}.`);
  }
  if (!Array.isArray(signedTx.signatures) || signedTx.signatures.length < 1) {
    fail(`FAIL-CLOSED: Signed XDR carries zero signatures on ${op.stepId}.`);
  }
  const txHash = Buffer.from(signedTx.hash()).toString("hex");
  if (!HEX64_RE.test(txHash)) {
    fail(`FAIL-CLOSED: Computed signed txHash invalid on ${op.stepId}: '${txHash}'.`);
  }
  return { signedTx, txHash };
}

function extractTxHashArgCheck(txRecord, expectedTxHash, expectedOp, expectedContractId, manifest) {
  if (!txRecord || txRecord.status !== "SUCCESS") {
    fail(`FAIL-CLOSED: getTransaction(${expectedTxHash}) status != SUCCESS (${String(txRecord?.status)}).`);
  }
  const parsed = parseEnvelope(txRecord.envelopeXdr, EXPECTED_PASSPHRASE);
  const envHash = Buffer.from(parsed.hash()).toString("hex");
  if (envHash !== expectedTxHash) {
    fail(`FAIL-CLOSED: Confirmed envelope hash ${envHash} != ${expectedTxHash}.`);
  }
  const inner = "innerTransaction" in parsed ? parsed.innerTransaction : parsed;
  if (inner.source !== expectedOp.expectedSignerAddress) {
    fail(
      `FAIL-CLOSED: Confirmed tx ${expectedTxHash} source ${inner.source} != ${expectedOp.expectedSignerAddress}.`,
    );
  }
  if (inner.operations.length !== 1 || inner.operations[0].type !== "invokeHostFunction") {
    fail(`FAIL-CLOSED: Confirmed tx ${expectedTxHash} must have 1 invokeHostFunction.`);
  }
  const inv = inner.operations[0].func.invokeContract;
  if (!inv) {
    fail(`FAIL-CLOSED: Confirmed tx ${expectedTxHash} is not invokeContract.`);
  }
  const contractId = Address.fromScAddress(inv.contractAddress).toString();
  if (contractId !== expectedContractId) {
    fail(`FAIL-CLOSED: Confirmed tx ${expectedTxHash} target contract ${contractId} != ${expectedContractId}.`);
  }
  const fnName = inv.functionName.toString();
  if (fnName !== expectedOp.fn) {
    fail(`FAIL-CLOSED: Confirmed tx ${expectedTxHash} method ${fnName} != ${expectedOp.fn}.`);
  }
  const sep11Asset = `${manifest.assetCode}:${manifest.assetIssuer}`;
  const transfers = extractSacTransfersFromMeta(
    txRecord.resultMetaXdr,
    manifest.assetContractId,
    sep11Asset,
  );
  return { inner, decodedArgs: inv.args.map((a) => normalizeArgVal(scValToNative(a))), transfers };
}

async function verifyPhase1ToPhase2Gate({
  rpcUrl,
  manifest,
  contractId,
  txHashA,
  txHashB,
  opPayA,
  opPayB,
  missionExpiry,
  maxAttempts,
  pollMs,
  rpcTimeoutMs,
}) {
  const txA = await fetchConfirmedTransaction(rpcUrl, txHashA, maxAttempts, pollMs, rpcTimeoutMs);
  const decA = extractTxHashArgCheck(txA, txHashA, opPayA, contractId, manifest);
  const expArgsA = [opPayA.grantId, opPayA.invoiceId, opPayA.vendorAddress, BigInt(opPayA.amountStroops)];
  if (
    decA.decodedArgs.length !== expArgsA.length ||
    decA.decodedArgs.some((v, idx) => !valuesEqual(v, expArgsA[idx]))
  ) {
    fail(`FAIL-CLOSED: Phase2 Gate Payment A XDR args mismatch on ${txHashA}.`);
  }
  if (
    decA.transfers.length !== 1 ||
    decA.transfers[0].from !== contractId ||
    decA.transfers[0].to !== opPayA.vendorAddress ||
    decA.transfers[0].amount !== BigInt(opPayA.amountStroops)
  ) {
    fail(`FAIL-CLOSED: Phase2 Gate Payment A SAC transfer event mismatch on ${txHashA}.`);
  }

  const txB = await fetchConfirmedTransaction(rpcUrl, txHashB, maxAttempts, pollMs, rpcTimeoutMs);
  const decB = extractTxHashArgCheck(txB, txHashB, opPayB, contractId, manifest);
  const expArgsB = [opPayB.grantId, opPayB.invoiceId, opPayB.vendorAddress, BigInt(opPayB.amountStroops)];
  if (
    decB.decodedArgs.length !== expArgsB.length ||
    decB.decodedArgs.some((v, idx) => !valuesEqual(v, expArgsB[idx]))
  ) {
    fail(`FAIL-CLOSED: Phase2 Gate Payment B XDR args mismatch on ${txHashB}.`);
  }
  if (
    decB.transfers.length !== 1 ||
    decB.transfers[0].from !== contractId ||
    decB.transfers[0].to !== opPayB.vendorAddress ||
    decB.transfers[0].amount !== BigInt(opPayB.amountStroops)
  ) {
    fail(`FAIL-CLOSED: Phase2 Gate Payment B SAC transfer event mismatch on ${txHashB}.`);
  }

  const s6 = await inspectContractState({
    rpcUrl,
    contractId,
    assetContractId: manifest.assetContractId,
    expectedOwner: manifest.actors.owner.address,
    expectedManager: manifest.actors.manager.address,
    expectedMissionExpiry: missionExpiry.toString(10),
    invoiceIds: [manifest.invoices.PRIMARY_A, manifest.invoices.SECONDARY_B],
    sourceAccount: manifest.actors.owner.address,
    timeoutMs: rpcTimeoutMs,
  });

  if (!s6.ok) {
    fail(`FAIL-CLOSED: Phase2 Gate inspectContractState failed: ${String(s6.message)}`);
  }
  if (!s6.allReadLedgersPresent || !s6.atomicLedgerRead) {
    fail(
      `FAIL-CLOSED: Phase2 Gate readback was not atomic across single ledger (range=${JSON.stringify(s6.ledgerRange)}).`,
    );
  }
  const expStatus = manifest.phase2BoundaryGate.expectedStage6Status;
  if (
    s6.status?.status !== expStatus.status ||
    s6.status?.fundedStroops !== expStatus.funded ||
    s6.status?.spentStroops !== expStatus.spent ||
    s6.status?.unlockedStroops !== expStatus.unlocked ||
    s6.status?.activeAllocatedStroops !== expStatus.active_allocated ||
    s6.status?.refundedStroops !== expStatus.refunded ||
    s6.vaultSacBalanceStroops !== "7800000"
  ) {
    fail(
      `FAIL-CLOSED: Phase2 Gate Stage 6 status mismatch: ${JSON.stringify(s6.status)} / balance=${s6.vaultSacBalanceStroops}.`,
    );
  }
  if (
    s6.invoicePaidStatus?.[manifest.invoices.PRIMARY_A] !== true ||
    s6.invoicePaidStatus?.[manifest.invoices.SECONDARY_B] !== true
  ) {
    fail("FAIL-CLOSED: Phase2 Gate requires both PRIMARY_A and SECONDARY_B paid on-chain.");
  }
  const gPrimary = s6.grants.find((g) => g.grantId === "primary_research");
  const gSecondary = s6.grants.find((g) => g.grantId === "secondary_vision");
  if (
    !gPrimary ||
    !gPrimary.revoked ||
    gPrimary.spentStroops !== "1200000" ||
    gPrimary.remainingStroops !== "0" ||
    gPrimary.pairApproved !== false ||
    !gSecondary ||
    gSecondary.revoked ||
    gSecondary.spentStroops !== "1000000" ||
    gSecondary.remainingStroops !== "2000000" ||
    gSecondary.pairApproved !== true
  ) {
    fail("FAIL-CLOSED: Phase2 Gate grant state mismatch.");
  }
  if (
    s6.approvedPairs.length !== 1 ||
    s6.approvedPairs[0].agent !== manifest.actors.vision.address ||
    s6.approvedPairs[0].vendor !== manifest.actors.vendor_vision.address
  ) {
    fail("FAIL-CLOSED: Phase2 Gate approvedPairs must hold only secondary (vision, vendor_vision) before backup approval.");
  }

  return {
    ok: true,
    checkedAfterStepId: manifest.phase2BoundaryGate.afterStepId,
    checkedBeforeStepId: manifest.phase2BoundaryGate.beforeStepId,
    latestLedger: s6.latestLedger,
    atomicLedgerRead: s6.atomicLedgerRead,
    paymentAVerified: {
      txHash: txHashA,
      grantId: "primary_research",
      invoiceId: manifest.invoices.PRIMARY_A,
      vendor: opPayA.vendorAddress,
      amountStroops: opPayA.amountStroops,
    },
    paymentBVerified: {
      txHash: txHashB,
      grantId: "secondary_vision",
      invoiceId: manifest.invoices.SECONDARY_B,
      vendor: opPayB.vendorAddress,
      amountStroops: opPayB.amountStroops,
    },
    stage6Status: s6.status,
  };
}

async function fetchConfirmedTransaction(rpcUrl, txHash, maxAttempts, pollMs, timeoutMs) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const res = await rpcCall(rpcUrl, "getTransaction", { hash: txHash }, timeoutMs);
    if (res.status === "SUCCESS" || res.status === "FAILED") {
      return res;
    }
    if (attempt + 1 < maxAttempts) {
      await sleep(pollMs);
    }
  }
  fail(
    `FATAL: Transaction ${txHash} did not reach terminal status in ${maxAttempts} polls; inspect getTransaction before any retry.`,
  );
}

async function readSacBalanceRpc(rpcUrl, sourceAccount, assetContractId, holderAddress, timeoutMs) {
  const tx = new TransactionBuilder(new Account(sourceAccount, "0"), {
    fee: "100",
    networkPassphrase: EXPECTED_PASSPHRASE,
  })
    .addOperation(new Contract(assetContractId).call("balance", new Address(holderAddress).toScVal()))
    .setTimeout(30)
    .build();
  const sim = await rpcCall(rpcUrl, "simulateTransaction", { transaction: tx.toXDR() }, timeoutMs);
  if (sim?.error || !sim?.results?.[0]?.xdr) {
    fail(`FAIL-CLOSED: Unable to read SAC balance(${holderAddress}): ${String(sim?.error)}`);
  }
  return toBigIntField(scValToNative(xdr.ScVal.fromXdr(sim.results[0].xdr, "base64")), "sac.balance").toString(
    10,
  );
}

function resolveExpectedWasmHash(manifest, rpcUrl) {
  const isGatedLocalMock =
    process.env.R10_ALLOW_MOCK_LOCAL_RPC === "1" &&
    /^http:\/\/127\.0\.0\.1:\d+(?:\/.*)?$/.test(rpcUrl);
  if (isGatedLocalMock && HEX64_RE.test(process.env.R10_TEST_EXPECTED_WASM_HASH || "")) {
    return process.env.R10_TEST_EXPECTED_WASM_HASH;
  }
  return manifest.wasmHash;
}

async function fetchAndVerifyFrozenWasmToTempFile(
  rpcUrl,
  expectedWasmHash,
  expectedWasmBytes,
  timeoutMs,
) {
  const server = new rpc.Server(rpcUrl, {
    timeout: timeoutMs,
    allowHttp: rpcUrl.startsWith("http://127.0.0.1"),
  });
  let rawBytes;
  try {
    rawBytes = await server.getContractWasmByHash(Buffer.from(expectedWasmHash, "hex"));
  } catch (err) {
    fail(
      `FAIL-CLOSED: Unable to fetch frozen WASM ${expectedWasmHash} from Soroban RPC: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const wasmBuf = Buffer.from(rawBytes);
  if (wasmBuf.byteLength !== expectedWasmBytes) {
    fail(
      `FAIL-CLOSED: Frozen WASM byte length mismatch (${wasmBuf.byteLength} != ${expectedWasmBytes}).`,
    );
  }
  const actualSha256 = crypto.createHash("sha256").update(wasmBuf).digest("hex");
  if (actualSha256 !== expectedWasmHash) {
    fail(`FAIL-CLOSED: Frozen WASM SHA-256 mismatch (${actualSha256} != ${expectedWasmHash}).`);
  }
  const tmpWasmPath = path.join(
    os.tmpdir(),
    `f402-r10-frozen-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.wasm`,
  );
  fs.writeFileSync(tmpWasmPath, wasmBuf, { mode: 0o600 });
  return {
    tmpWasmPath,
    wasmBytes: wasmBuf.byteLength,
    wasmSha256: actualSha256,
  };
}

async function prepareAndVerifyUnsignedOp({
  stellarBin,
  rpcUrl,
  manifest,
  op,
  expectedWasmHash,
  deploySaltHex,
  deployedContractId,
  missionExpiry,
  grantExpiry,
  totalRunFeesBefore,
  rpcTimeoutMs,
}) {
  let tmpWasmPath = null;
  let tmpWasmCleanedUp = false;
  let unsignedXdr;
  let wasmFetchMeta = null;

  try {
    if (op.fn === "deploy_and_init") {
      wasmFetchMeta = await fetchAndVerifyFrozenWasmToTempFile(
        rpcUrl,
        expectedWasmHash,
        manifest.wasmBytes,
        rpcTimeoutMs,
      );
      tmpWasmPath = wasmFetchMeta.tmpWasmPath;
    }

    const buildArgs =
      op.fn === "deploy_and_init"
        ? [
            "contract",
            "deploy",
            "--wasm",
            tmpWasmPath,
            "--salt",
            deploySaltHex,
            "--source-account",
            op.signerAlias,
            "--rpc-url",
            rpcUrl,
            "--network-passphrase",
            EXPECTED_PASSPHRASE,
            "--inclusion-fee",
            op.maxInclusionFeeStroops,
            "--build-only",
            "--",
            "--owner",
            op.ownerAddress,
            "--manager",
            op.managerAddress,
            "--asset",
            op.assetContractId,
            "--mission_expiry",
            missionExpiry.toString(10),
          ]
        : [
            "contract",
            "invoke",
            "--id",
            deployedContractId,
            "--source-account",
            op.signerAlias,
            "--rpc-url",
            rpcUrl,
            "--network-passphrase",
            EXPECTED_PASSPHRASE,
            "--inclusion-fee",
            op.maxInclusionFeeStroops,
            "--send=no",
            "--build-only",
            "--",
            ...buildInvokeCliArgs(op, grantExpiry),
          ];

    const buildRes = runStellarCli(stellarBin, buildArgs);
    if (buildRes.status !== 0 || buildRes.error) {
      fail(
        `FAIL-CLOSED: CLI --build-only failed on ${op.stepId} (exit=${buildRes.status}): ${buildRes.stderr.trim() || buildRes.error}`,
      );
    }
    unsignedXdr = buildRes.stdout.trim();
    if (!unsignedXdr || /\s/.test(unsignedXdr)) {
      fail(`FAIL-CLOSED: Malformed unsigned XDR output from CLI on ${op.stepId}.`);
    }
  } finally {
    if (tmpWasmPath) {
      try {
        if (fs.existsSync(tmpWasmPath)) fs.unlinkSync(tmpWasmPath);
      } catch {
        // ignore cleanup error
      }
      tmpWasmCleanedUp = !fs.existsSync(tmpWasmPath);
    }
  }

  const simResult = await rpcCall(
    rpcUrl,
    "simulateTransaction",
    { transaction: unsignedXdr },
    rpcTimeoutMs,
  );
  if (typeof simResult?.error === "string" && simResult.error.length > 0) {
    fail(`FAIL-CLOSED: Pre-sign simulation failed on ${op.stepId}: ${simResult.error}`);
  }
  if (simResult?.restorePreamble && simResult.restorePreamble.transactionData) {
    fail(`FAIL-CLOSED: Pre-sign simulation returned restorePreamble on ${op.stepId}.`);
  }

  const minResourceFee = parseStrictPositiveIntString(simResult?.minResourceFee, "minResourceFee");
  if (minResourceFee > BigInt(op.maxResourceFeeStroops)) {
    fail(
      `FAIL-CLOSED: ${op.stepId} minResourceFee ${minResourceFee} exceeds maxResourceFeeStroops ${op.maxResourceFeeStroops}.`,
    );
  }
  if (typeof simResult?.transactionData !== "string" || simResult.transactionData.length === 0) {
    fail(`FAIL-CLOSED: Missing simulation transactionData on ${op.stepId}.`);
  }
  if (!Array.isArray(simResult?.results) || simResult.results.length === 0) {
    fail(`FAIL-CLOSED: Missing simulation results[] on ${op.stepId}.`);
  }

  const simTxData = xdr.SorobanTransactionData.fromXdr(simResult.transactionData, "base64");
  const simResourceFee = BigInt(simTxData.resourceFee);

  const rawTx = TransactionBuilder.fromXDR(unsignedXdr, EXPECTED_PASSPHRASE);
  const assembledBuilder = rpc.assembleTransaction(rawTx, simResult);
  if (!rawTx.timeBounds) {
    assembledBuilder.setTimeout(TimeoutInfinite);
  }
  const preparedXdr = assembledBuilder.build().toXDR();

  const verified = verifyPreparedEnvelope({
    preparedXdr,
    op,
    manifest,
    expectedWasmHash,
    minResourceFee,
    simResourceFee,
    totalRunFeesBefore,
    deployedContractId,
    missionExpiry,
    grantExpiry,
  });

  return {
    preparedXdr,
    minResourceFeeStroops: minResourceFee.toString(10),
    latestLedger: simResult.latestLedger ?? null,
    verified,
    wasmFetchMeta,
    tmpWasmCleanedUp,
  };
}

export async function verifyUnsignedDeployOnly() {
  const stellarNetwork = process.env.STELLAR_NETWORK || "testnet";
  if (stellarNetwork !== "testnet") {
    fail(`FATAL: Refusing non-testnet STELLAR_NETWORK='${stellarNetwork}' (Mainnet NO-GO).`, 1);
  }

  const { rpcUrl, horizonUrl } = resolveEndpointUrls();
  const stellarBin = process.env.R10_STELLAR_BIN || "stellar";
  const manifestPath = process.env.R10_MANIFEST_PATH || DEFAULT_MANIFEST_PATH;
  const rpcTimeoutMs = Number(process.env.R10_RPC_TIMEOUT_MS || "15000");

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  validateR10OperationManifest(manifest);
  const expectedWasmHash = resolveExpectedWasmHash(manifest, rpcUrl);

  const verRes = runStellarCli(stellarBin, ["--version"]);
  const cliVersion = verRes.status === 0 ? verRes.stdout.trim().split(/\r?\n/)[0] : "unknown";

  const horizonRoot = await fetchJsonStrict(`${horizonUrl.replace(/\/$/, "")}/`, undefined, rpcTimeoutMs);
  if (horizonRoot?.network_passphrase !== EXPECTED_PASSPHRASE) {
    fail(`FATAL: Horizon network_passphrase mismatch: ${String(horizonRoot?.network_passphrase)}.`);
  }
  const rpcNet = await rpcCall(rpcUrl, "getNetwork", undefined, rpcTimeoutMs);
  if (rpcNet?.passphrase !== EXPECTED_PASSPHRASE) {
    fail(`FATAL: Soroban RPC passphrase mismatch: ${String(rpcNet?.passphrase)}.`);
  }

  const sacIdRes = runStellarCli(stellarBin, [
    "contract",
    "id",
    "asset",
    "--asset",
    `${manifest.assetCode}:${manifest.assetIssuer}`,
    "--rpc-url",
    rpcUrl,
    "--network-passphrase",
    EXPECTED_PASSPHRASE,
  ]);
  if (sacIdRes.status !== 0 || sacIdRes.stdout.trim() !== manifest.assetContractId) {
    fail(`FATAL: Derived USDC SAC mismatch: '${sacIdRes.stdout.trim()}'.`);
  }

  const deployOp = manifest.operations[0];
  const ownerRes = runStellarCli(stellarBin, ["keys", "address", deployOp.signerAlias]);
  if (ownerRes.status !== 0 || ownerRes.stdout.trim() !== deployOp.expectedSignerAddress) {
    fail(
      `FATAL: Identity mismatch for ${deployOp.signerAlias}: actual='${ownerRes.stdout.trim()}' expected='${deployOp.expectedSignerAddress}'.`,
    );
  }

  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const missionExpiry =
    process.env.R10_MISSION_EXPIRY && /^\d+$/.test(process.env.R10_MISSION_EXPIRY)
      ? BigInt(process.env.R10_MISSION_EXPIRY)
      : nowSec + 604800n;
  const grantExpiry =
    process.env.R10_GRANT_EXPIRY && /^\d+$/.test(process.env.R10_GRANT_EXPIRY)
      ? BigInt(process.env.R10_GRANT_EXPIRY)
      : nowSec + 86400n;
  const deploySaltHex =
    process.env.R10_DEPLOY_SALT && HEX64_RE.test(process.env.R10_DEPLOY_SALT)
      ? process.env.R10_DEPLOY_SALT
      : crypto.randomBytes(32).toString("hex");

  const prepared = await prepareAndVerifyUnsignedOp({
    stellarBin,
    rpcUrl,
    manifest,
    op: deployOp,
    expectedWasmHash,
    deploySaltHex,
    deployedContractId: null,
    missionExpiry,
    grantExpiry,
    totalRunFeesBefore: 0n,
    rpcTimeoutMs,
  });

  logStderr(
    `[UNSIGNED DEPLOY VERIFY OK] cli='${cliVersion}' wasm=${expectedWasmHash} derivedContract=${prepared.verified.derivedContractId} totalFee=${prepared.verified.totalFeeStroops} (signed=false submitted=false)`,
  );

  return {
    ok: true,
    mode: "verify_unsigned_deploy_only",
    signed: false,
    submitted: false,
    uploadPerformed: false,
    cliVersion,
    rpcUrl,
    networkPassphrase: EXPECTED_PASSPHRASE,
    latestLedger: prepared.latestLedger,
    wasmHash: prepared.wasmFetchMeta?.wasmSha256 ?? expectedWasmHash,
    wasmBytes: prepared.wasmFetchMeta?.wasmBytes ?? manifest.wasmBytes,
    hostFunctionType: prepared.verified.preparedTx.operations[0].func.type,
    derivedContractId: prepared.verified.derivedContractId,
    forbiddenHistoricalClosedContractId: manifest.forbiddenHistoricalClosedContractId,
    constructorArgs: {
      owner: deployOp.ownerAddress,
      manager: deployOp.managerAddress,
      asset: deployOp.assetContractId,
      missionExpiry: missionExpiry.toString(10),
    },
    minResourceFeeStroops: prepared.minResourceFeeStroops,
    inclusionFeeStroops: prepared.verified.inclusionFeeStroops,
    resourceFeeStroops: prepared.verified.resourceFeeStroops,
    totalFeeStroops: prepared.verified.totalFeeStroops,
    tempWasmCleanedUp: prepared.tmpWasmCleanedUp,
  };
}

export async function runR10Rescue(argv = process.argv.slice(2)) {
  if (argv[0] === "--verify-unsigned-deploy-only") {
    return verifyUnsignedDeployOnly();
  }
  if (argv[0] !== "--confirm-owner-approved-testnet-write") {
    fail(
      "ABORTED: Refusing to sign or submit Stellar Testnet transactions without explicit --confirm-owner-approved-testnet-write approval.",
      2,
    );
  }

  const stellarNetwork = process.env.STELLAR_NETWORK || "testnet";
  if (stellarNetwork !== "testnet") {
    fail(`FATAL: Refusing non-testnet STELLAR_NETWORK='${stellarNetwork}' (Mainnet NO-GO).`, 1);
  }

  const { rpcUrl, horizonUrl } = resolveEndpointUrls();
  const stellarBin = process.env.R10_STELLAR_BIN || "stellar";
  const manifestPath = process.env.R10_MANIFEST_PATH || DEFAULT_MANIFEST_PATH;
  const outJsonPath = process.env.R10_OUTPUT_JSON || path.join(REPO_ROOT, ".tmp-r10-run-raw.json");
  const checkpointPath =
    process.env.R10_CHECKPOINT_FILE || path.join(REPO_ROOT, ".tmp-r10-checkpoint.json");
  const lockPath = process.env.R10_LOCK_FILE || `${checkpointPath}.lock`;
  const rpcTimeoutMs = Number(process.env.R10_RPC_TIMEOUT_MS || "15000");
  const pollMs = Number(process.env.R10_POLL_MS || "1000");
  const maxPollAttempts = Number(process.env.R10_MAX_POLL_ATTEMPTS || "25");

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  validateR10OperationManifest(manifest);

  let lockFd = null;
  let acquiredLock = false;
  try {
    try {
      lockFd = fs.openSync(lockPath, "wx", 0o600);
      fs.writeFileSync(
        lockFd,
        JSON.stringify({ pid: process.pid, startedAtUtc: new Date().toISOString() }),
        "utf8",
      );
      acquiredLock = true;
    } catch (err) {
      if (err && err.code === "EEXIST") {
        fail(
          `FATAL: Concurrent R10 runner process lock already exists at ${lockPath}. Aborting without modifying state.`,
          4,
        );
      }
      fail(`FATAL: Failed to acquire process lock ${lockPath}: ${err.message}`, 1);
    }

    if (fs.existsSync(checkpointPath)) {
      fail(
        `FATAL: Existing R10_CHECKPOINT_FILE detected at ${checkpointPath}. Blind retry after partial failure is forbidden; inspect checkpoint + getTransaction + status() first.`,
        3,
      );
    }

    // Network & asset verification
    const horizonRoot = await fetchJsonStrict(`${horizonUrl.replace(/\/$/, "")}/`, undefined, rpcTimeoutMs);
    if (horizonRoot?.network_passphrase !== EXPECTED_PASSPHRASE) {
      fail(`FATAL: Horizon network_passphrase mismatch: ${String(horizonRoot?.network_passphrase)}.`);
    }
    const rpcNet = await rpcCall(rpcUrl, "getNetwork", undefined, rpcTimeoutMs);
    if (rpcNet?.passphrase !== EXPECTED_PASSPHRASE) {
      fail(`FATAL: Soroban RPC passphrase mismatch: ${String(rpcNet?.passphrase)}.`);
    }

    const sacIdRes = runStellarCli(stellarBin, [
      "contract",
      "id",
      "asset",
      "--asset",
      `${manifest.assetCode}:${manifest.assetIssuer}`,
      "--rpc-url",
      rpcUrl,
      "--network-passphrase",
      EXPECTED_PASSPHRASE,
    ]);
    if (sacIdRes.status !== 0 || sacIdRes.stdout.trim() !== manifest.assetContractId) {
      fail(
        `FATAL: Derived USDC SAC mismatch: status=${sacIdRes.status}, out='${sacIdRes.stdout.trim()}', err='${sacIdRes.stderr.trim()}'.`,
      );
    }

    // Verify all 6 local signing aliases match manifest public keys
    for (const actor of Object.values(manifest.actors)) {
      const addrRes = runStellarCli(stellarBin, ["keys", "address", actor.alias]);
      const actual = addrRes.stdout.trim();
      if (addrRes.status !== 0 || actual !== actor.address) {
        fail(
          `FATAL: Identity mismatch for ${actor.alias}: actual='${actual}' expected='${actor.address}' (exit=${addrRes.status}).`,
        );
      }
    }

    const ownerAddr = manifest.actors.owner.address;
    const vendorRAddr = manifest.actors.vendor_research.address;
    const vendorVAddr = manifest.actors.vendor_vision.address;

    const preBalances = {
      owner: await readSacBalanceRpc(rpcUrl, ownerAddr, manifest.assetContractId, ownerAddr, rpcTimeoutMs),
      vendorResearch: await readSacBalanceRpc(
        rpcUrl,
        ownerAddr,
        manifest.assetContractId,
        vendorRAddr,
        rpcTimeoutMs,
      ),
      vendorVision: await readSacBalanceRpc(
        rpcUrl,
        ownerAddr,
        manifest.assetContractId,
        vendorVAddr,
        rpcTimeoutMs,
      ),
    };

    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const missionExpiry =
      process.env.R10_MISSION_EXPIRY && /^\d+$/.test(process.env.R10_MISSION_EXPIRY)
        ? BigInt(process.env.R10_MISSION_EXPIRY)
        : nowSec + 604800n;
    const grantExpiry =
      process.env.R10_GRANT_EXPIRY && /^\d+$/.test(process.env.R10_GRANT_EXPIRY)
        ? BigInt(process.env.R10_GRANT_EXPIRY)
        : nowSec + 86400n;
    const deploySaltHex =
      process.env.R10_DEPLOY_SALT && HEX64_RE.test(process.env.R10_DEPLOY_SALT)
        ? process.env.R10_DEPLOY_SALT
        : crypto.randomBytes(32).toString("hex");

    let deployedContractId = null;
    let totalRunFeesStroops = 0n;
    const seenTxHashes = new Set();
    const txResultsByStepId = new Map();
    const txHashesSummary = {};
    const probes = [];
    const snapshots = {};
    let stage6BoundaryVerification = null;

    const expectedWasmHash = resolveExpectedWasmHash(manifest, rpcUrl);
    const checkpointState = {
      schemaVersion: "1.0",
      manifestKind: manifest.manifestKind,
      networkPassphrase: EXPECTED_PASSPHRASE,
      wasmHash: expectedWasmHash,
      expectedContractId: null,
      lastPending: null,
      steps: {},
    };

    for (const op of manifest.operations) {
      if (op.kind === "signed_write") {
        // Re-check signer identity at step boundary
        const addrRes = runStellarCli(stellarBin, ["keys", "address", op.signerAlias]);
        if (addrRes.status !== 0 || addrRes.stdout.trim() !== op.expectedSignerAddress) {
          fail(
            `FAIL-CLOSED: Runtime signer mismatch on ${op.stepId}: got '${addrRes.stdout.trim()}'.`,
          );
        }

        const prepared = await prepareAndVerifyUnsignedOp({
          stellarBin,
          rpcUrl,
          manifest,
          op,
          expectedWasmHash,
          deploySaltHex,
          deployedContractId,
          missionExpiry,
          grantExpiry,
          totalRunFeesBefore: totalRunFeesStroops,
          rpcTimeoutMs,
        });
        const { preparedXdr, verified } = prepared;

        // Sign THE EXACT prepared XDR
        const signRes = runStellarCli(
          stellarBin,
          ["tx", "sign", "--sign-with-key", op.signerAlias, "--network-passphrase", EXPECTED_PASSPHRASE],
          { input: `${preparedXdr}\n` },
        );
        if (signRes.status !== 0 || signRes.error) {
          fail(
            `FAIL-CLOSED: stellar tx sign failed on ${op.stepId} (exit=${signRes.status}): ${signRes.stderr.trim() || signRes.error}`,
          );
        }
        const signedXdr = signRes.stdout.trim();
        const { txHash } = assertSignedEnvelopeMatchesPrepared(verified.preparedTx, signedXdr, op);
        if (seenTxHashes.has(txHash)) {
          fail(`FAIL-CLOSED: Duplicate signed txHash ${txHash} detected on ${op.stepId}.`);
        }

        const stepContractId = op.fn === "deploy_and_init" ? verified.derivedContractId : deployedContractId;
        checkpointState.expectedContractId = stepContractId;
        checkpointState.lastPending = {
          seq: op.seq,
          stepId: op.stepId,
          fn: op.fn,
          signerAlias: op.signerAlias,
          expectedSignerAddress: op.expectedSignerAddress,
          txHash,
          expectedContractId: stepContractId,
          status: "PENDING_SUBMISSION",
          updatedAtUtc: new Date().toISOString(),
        };
        checkpointState.steps[op.stepId] = { ...checkpointState.lastPending };

        // Durable checkpoint write MUST succeed BEFORE broadcast
        writeCheckpointAtomic(checkpointPath, checkpointState);

        logStderr(
          `[SIGNED & CHECKPOINTED] ${op.stepId} txHash=${txHash} expectedContract=${stepContractId} totalFee=${verified.totalFeeStroops}`,
        );

        // Broadcast exact signedXdr (never rebuild, never auto-retry)
        const sendRes = await rpcCall(
          rpcUrl,
          "sendTransaction",
          { transaction: signedXdr },
          rpcTimeoutMs,
        );
        if (!sendRes || (sendRes.status !== "PENDING" && sendRes.status !== "SYNC")) {
          fail(
            `FATAL: sendTransaction failed/rejected on ${op.stepId} (tx=${txHash}, status=${String(sendRes?.status)}). Do NOT retry blindly.`,
          );
        }
        if (sendRes.hash && sendRes.hash.toLowerCase() !== txHash) {
          fail(`FATAL: sendTransaction returned mismatched hash '${sendRes.hash}' != '${txHash}'.`);
        }

        const txRecord = await fetchConfirmedTransaction(
          rpcUrl,
          txHash,
          maxPollAttempts,
          pollMs,
          rpcTimeoutMs,
        );
        if (txRecord.status === "FAILED") {
          checkpointState.steps[op.stepId].status = "FAILED_ON_CHAIN";
          checkpointState.lastPending.status = "FAILED_ON_CHAIN";
          writeCheckpointAtomic(checkpointPath, checkpointState);
          fail(`FATAL: ${op.stepId} FAILED on-chain (tx=${txHash}).`);
        }

        const confParsed = parseEnvelope(txRecord.envelopeXdr, EXPECTED_PASSPHRASE);
        const confHash = Buffer.from(confParsed.hash()).toString("hex");
        if (confHash !== txHash) {
          fail(`FATAL: Confirmed RPC envelope hash ${confHash} != signed ${txHash} on ${op.stepId}.`);
        }

        seenTxHashes.add(txHash);
        totalRunFeesStroops += verified.totalFeeBigInt;
        if (op.fn === "deploy_and_init") {
          deployedContractId = verified.derivedContractId;
        }

        checkpointState.steps[op.stepId].status = "CONFIRMED";
        checkpointState.steps[op.stepId].ledger = Number(txRecord.ledger);
        checkpointState.lastPending = null;
        writeCheckpointAtomic(checkpointPath, checkpointState);

        txResultsByStepId.set(op.stepId, {
          seq: op.seq,
          stepId: op.stepId,
          fn: op.fn,
          signerAlias: op.signerAlias,
          txHash,
          ledger: Number(txRecord.ledger),
          inclusionFeeStroops: verified.inclusionFeeStroops,
          resourceFeeStroops: verified.resourceFeeStroops,
          totalFeeStroops: verified.totalFeeStroops,
        });
        logStderr(`[TX CONFIRMED] ${op.stepId} (${op.amountStroops} stroops) -> ${txHash}`);

        // Immediate post-step chain invariants on key milestones
        if (op.stepId === "01_deploy_isolated_vault") {
          const s0 = await inspectContractState({
            rpcUrl,
            contractId: deployedContractId,
            assetContractId: manifest.assetContractId,
            expectedOwner: manifest.actors.owner.address,
            expectedManager: manifest.actors.manager.address,
            expectedMissionExpiry: missionExpiry.toString(10),
            sourceAccount: ownerAddr,
            timeoutMs: rpcTimeoutMs,
          });
          if (!s0.ok || s0.status?.status !== 0 || s0.status?.fundedStroops !== "0") {
            fail(`FATAL: Bad post-deploy init status on ${deployedContractId}: ${String(s0.message)}`);
          }
          snapshots.init = s0.status;
        } else if (op.stepId === "11_pause_primary_pair") {
          const sPause = await inspectContractState({
            rpcUrl,
            contractId: deployedContractId,
            assetContractId: manifest.assetContractId,
            expectedOwner: manifest.actors.owner.address,
            expectedManager: manifest.actors.manager.address,
            expectedMissionExpiry: missionExpiry.toString(10),
            sourceAccount: ownerAddr,
            timeoutMs: rpcTimeoutMs,
          });
          if (
            !sPause.ok ||
            sPause.status?.unlockedStroops !== "0" ||
            sPause.status?.refundedStroops !== "0" ||
            sPause.status?.activeAllocatedStroops !== "7800000"
          ) {
            fail(`FATAL: Bad post-pause status: ${JSON.stringify(sPause.status)}`);
          }
          snapshots.afterPause = sPause.status;
        } else if (op.stepId === "13_revoke_primary_grant") {
          const sRevoke = await inspectContractState({
            rpcUrl,
            contractId: deployedContractId,
            assetContractId: manifest.assetContractId,
            expectedOwner: manifest.actors.owner.address,
            expectedManager: manifest.actors.manager.address,
            expectedMissionExpiry: missionExpiry.toString(10),
            sourceAccount: ownerAddr,
            timeoutMs: rpcTimeoutMs,
          });
          if (
            !sRevoke.ok ||
            sRevoke.status?.unlockedStroops !== "5800000" ||
            sRevoke.status?.refundedStroops !== "0" ||
            sRevoke.status?.activeAllocatedStroops !== "2000000"
          ) {
            fail(`FATAL: Bad post-revoke status: ${JSON.stringify(sRevoke.status)}`);
          }
          snapshots.afterRevoke = sRevoke.status;
        }
      } else if (op.kind === "unsigned_simulation_probe") {
        const probeArgs = [
          "contract",
          "invoke",
          "--id",
          deployedContractId,
          "--source-account",
          op.signerAlias,
          "--rpc-url",
          rpcUrl,
          "--network-passphrase",
          EXPECTED_PASSPHRASE,
          "--send=no",
          "--",
          ...buildInvokeCliArgs(op, grantExpiry),
        ];
        const probeRes = runStellarCli(stellarBin, probeArgs);
        const combined = `${probeRes.stderr}\n${probeRes.stdout}`;
        if (probeRes.error || TRANSPORT_ERR_RE.test(combined)) {
          fail(
            `FATAL: Network/RPC transport failure during probe ${op.stepId}: ${probeRes.error || combined.trim()}`,
          );
        }
        if (probeRes.status === 0 || !combined.includes(op.expectedError)) {
          fail(
            `FATAL: Unsigned probe ${op.stepId} did not return expected '${op.expectedError}' (exit=${probeRes.status}): ${combined.trim()}`,
          );
        }
        probes.push({
          seq: op.seq,
          stepId: op.stepId,
          fn: op.fn,
          signerAlias: op.signerAlias,
          expectedSignerAddress: op.expectedSignerAddress,
          cliFlag: "--send=no",
          submittedOnChain: false,
          txHash: null,
          notARejectedOnChainTransaction: true,
          expectedError: op.expectedError,
          exitCode: probeRes.status,
          capturedStderr: probeRes.stderr.trim(),
          capturedStdout: probeRes.stdout.trim(),
        });
        logStderr(
          `[UNSIGNED_SIMULATION_ONLY | txHash=null | NOT on-chain tx] ${op.stepId} -> ${op.expectedError}`,
        );

        // Enforce mandatory Phase 1 -> Phase 2 verification boundary before step 16
        if (op.stepId === manifest.phase2BoundaryGate.afterStepId) {
          const opPayA = manifest.operations.find((x) => x.stepId === "07_pay_a_delivery_unknown");
          const opPayB = manifest.operations.find((x) => x.stepId === "08_pay_b_delivered");
          stage6BoundaryVerification = await verifyPhase1ToPhase2Gate({
            rpcUrl,
            manifest,
            contractId: deployedContractId,
            txHashA: txResultsByStepId.get("07_pay_a_delivery_unknown")?.txHash,
            txHashB: txResultsByStepId.get("08_pay_b_delivered")?.txHash,
            opPayA,
            opPayB,
            missionExpiry,
            maxAttempts: maxPollAttempts,
            pollMs,
            rpcTimeoutMs,
          });
          logStderr(
            `[PHASE2 GATE VERIFIED] Ledger ${stage6BoundaryVerification.latestLedger} (Payment A+B XDR/SAC + atomic Stage 6 readback OK)`,
          );
        }
      }
    }

    if (seenTxHashes.size !== 14) {
      fail(`FATAL: Expected 14 unique 64-hex tx hashes, got ${seenTxHashes.size}.`);
    }
    if (probes.length !== 6) {
      fail(`FATAL: Expected 6 unsigned probes, got ${probes.length}.`);
    }

    const postBalances = {
      owner: await readSacBalanceRpc(rpcUrl, ownerAddr, manifest.assetContractId, ownerAddr, rpcTimeoutMs),
      vendorResearch: await readSacBalanceRpc(
        rpcUrl,
        ownerAddr,
        manifest.assetContractId,
        vendorRAddr,
        rpcTimeoutMs,
      ),
      vendorVision: await readSacBalanceRpc(
        rpcUrl,
        ownerAddr,
        manifest.assetContractId,
        vendorVAddr,
        rpcTimeoutMs,
      ),
      vault: await readSacBalanceRpc(
        rpcUrl,
        ownerAddr,
        manifest.assetContractId,
        deployedContractId,
        rpcTimeoutMs,
      ),
    };

    const finalInspect = await inspectContractState({
      rpcUrl,
      contractId: deployedContractId,
      assetContractId: manifest.assetContractId,
      expectedOwner: manifest.actors.owner.address,
      expectedManager: manifest.actors.manager.address,
      expectedMissionExpiry: missionExpiry.toString(10),
      invoiceIds: [
        manifest.invoices.PRIMARY_A,
        manifest.invoices.SECONDARY_B,
        manifest.invoices.BACKUP_C,
      ],
      sourceAccount: ownerAddr,
      timeoutMs: rpcTimeoutMs,
    });
    if (
      !finalInspect.ok ||
      finalInspect.status?.status !== 2 ||
      finalInspect.status?.fundedStroops !== "10000000" ||
      finalInspect.status?.spentStroops !== "3200000" ||
      finalInspect.status?.refundedStroops !== "6800000" ||
      finalInspect.status?.unlockedStroops !== "0" ||
      finalInspect.status?.activeAllocatedStroops !== "0" ||
      finalInspect.vaultSacBalanceStroops !== "0" ||
      postBalances.vault !== "0"
    ) {
      fail(
        `FATAL: Final close accounting equation failed: status=${JSON.stringify(finalInspect.status)}, vault=${postBalances.vault}.`,
      );
    }
    snapshots.final = finalInspect.status;

    const hashKeyMap = {
      "01_deploy_isolated_vault": "deploy",
      "02_approve_primary_pair": "approvePrimary",
      "03_approve_secondary_pair": "approveSecondary",
      "04_fund_vault_1_00_usdc": "fund",
      "05_grant_primary_research": "grantPrimary",
      "06_grant_secondary_vision": "grantSecondary",
      "07_pay_a_delivery_unknown": "payA",
      "08_pay_b_delivered": "payB",
      "11_pause_primary_pair": "pausePrimaryPair",
      "13_revoke_primary_grant": "revokePrimaryGrant",
      "16_approve_backup_pair": "approveBackupPair",
      "17_grant_backup_rescue": "grantBackup",
      "18_pay_c_backup_delivered": "payC",
      "19_close_mission_refund": "close",
    };
    for (const [stepId, key] of Object.entries(hashKeyMap)) {
      txHashesSummary[key] = txResultsByStepId.get(stepId).txHash;
    }

    const artifactB = createVerifiedRescueArtifact("secondary_audit_chart", {
      jobId: "r10_pay_b",
      invoiceId: manifest.invoices.SECONDARY_B,
      amountStroops: "1000000",
      vendorAlias: manifest.actors.vendor_vision.alias,
    });
    const artifactC = createVerifiedRescueArtifact("backup_failover_chart", {
      jobId: "r10_pay_c",
      invoiceId: manifest.invoices.BACKUP_C,
      amountStroops: "1000000",
      vendorAlias: manifest.actors.vendor_vision.alias,
    });

    const resultPayload = {
      schemaVersion: "1.1",
      contractId: deployedContractId,
      forbiddenHistoricalClosedContractId: manifest.forbiddenHistoricalClosedContractId,
      wasmHash: manifest.wasmHash,
      networkPassphrase: EXPECTED_PASSPHRASE,
      missionExpiry: missionExpiry.toString(10),
      grantExpiry: grantExpiry.toString(10),
      unlockedIsRefund: false,
      realizedRefundOnlyAfterVerifiedClose: true,
      paymentALossClassification: manifest.accountingSemantics.paymentALossClassification,
      deliveryEvidencePolicy: manifest.deliveryEvidencePolicy,
      deliverables: {
        B: {
          txHash: txHashesSummary.payB,
          invoiceId: manifest.invoices.SECONDARY_B,
          deliveryEvidenceScope: "local_svg_artifact_only",
          externalApiDeliveryClaimed: false,
          x402ProtocolClaimed: false,
          artifactId: artifactB.artifactId,
          mimeType: artifactB.mimeType,
          byteLength: artifactB.byteLength,
          sha256Hex: artifactB.sha256Hex,
        },
        C: {
          txHash: txHashesSummary.payC,
          invoiceId: manifest.invoices.BACKUP_C,
          deliveryEvidenceScope: "local_svg_artifact_only",
          externalApiDeliveryClaimed: false,
          x402ProtocolClaimed: false,
          artifactId: artifactC.artifactId,
          mimeType: artifactC.mimeType,
          byteLength: artifactC.byteLength,
          sha256Hex: artifactC.sha256Hex,
        },
      },
      invoices: manifest.invoices,
      txHashes: txHashesSummary,
      signedWrites: Array.from(txResultsByStepId.values()),
      totalRunFeesStroops: totalRunFeesStroops.toString(10),
      stage6BoundaryVerification,
      unsignedSimulationProbes: probes,
      balances: {
        pre: preBalances,
        post: postBalances,
      },
      snapshots,
    };

    writeFileAtomic(outJsonPath, `${JSON.stringify(resultPayload, null, 2)}\n`);
    logStderr(`R10 live execution complete -> ${outJsonPath}`);
    return resultPayload;
  } finally {
    if (lockFd !== null) {
      try {
        fs.closeSync(lockFd);
      } catch {
        // ignore
      }
    }
    if (acquiredLock) {
      try {
        if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
      } catch {
        // ignore
      }
    }
  }
}

const isEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  runR10Rescue()
    .then((result) => {
      if (result?.mode === "verify_unsigned_deploy_only") {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }
      process.stdout.write(
        `${JSON.stringify({
          ok: true,
          contractId: result.contractId,
          signedWriteCount: result.signedWrites.length,
          unsignedProbeCount: result.unsignedSimulationProbes.length,
          totalRunFeesStroops: result.totalRunFeesStroops,
          fundedStroops: result.snapshots.final.fundedStroops,
          spentStroops: result.snapshots.final.spentStroops,
          refundedStroops: result.snapshots.final.refundedStroops,
          outputFile: process.env.R10_OUTPUT_JSON || path.join(REPO_ROOT, ".tmp-r10-run-raw.json"),
        })}\n`,
      );
    })
    .catch((err) => {
      const code = typeof err?.exitCode === "number" ? err.exitCode : 1;
      const baseMsg = err instanceof Error ? err.message : String(err);
      const causeMsg =
        err && typeof err === "object" && "cause" in err && err.cause
          ? ` (${err.cause instanceof Error ? err.cause.message : String(err.cause)})`
          : "";
      process.stderr.write(`${baseMsg}${causeMsg}\n`);
      process.exit(code);
    });
}
