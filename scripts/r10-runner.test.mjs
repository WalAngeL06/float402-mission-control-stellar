import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  Account,
  Address,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { deriveContractIdFromPreimage } from "./verify-testnet.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const MANIFEST_PATH = path.join(REPO_ROOT, "scripts", "r10-operation-manifest.json");
const RUNNER_MJS = path.join(REPO_ROOT, "scripts", "r10-runner.mjs");
const HISTORICAL_CLOSED_CONTRACT_ID = "CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ";
const EPHEMERAL_MOCK_KEYPAIR = Keypair.random();
const MOCK_WASM_BYTES = Buffer.alloc(19235, 0x42);
const MOCK_WASM_HASH = crypto.createHash("sha256").update(MOCK_WASM_BYTES).digest("hex");

function readCanonicalManifest() {
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
}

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
  ).toXdr("base64");
}

function makeSuccessResultXdr() {
  return new xdr.TransactionResult({
    feeCharged: 10000n,
    result: xdr.TransactionResultResult.txSuccess([]),
    ext: xdr.TransactionResultExt.v0(),
  }).toXdr("base64");
}

function makeMockLedgerXdrs(seq, closeTimeBigInt) {
  const zeroHash = Buffer.alloc(32, 0);
  const header = new xdr.LedgerHeader({
    ledgerVersion: 25,
    previousLedgerHash: zeroHash,
    scpValue: new xdr.StellarValue({
      txSetHash: zeroHash,
      closeTime: closeTimeBigInt,
      upgrades: [],
      ext: xdr.StellarValueExt.stellarValueBasic(),
    }),
    txSetResultHash: zeroHash,
    bucketListHash: zeroHash,
    ledgerSeq: seq,
    totalCoins: 1000000000000000000n,
    feePool: 0n,
    inflationSeq: 0,
    idPool: 1n,
    baseFee: 100,
    baseReserve: 5000000,
    maxTxSetSize: 1000,
    skipList: [zeroHash, zeroHash, zeroHash, zeroHash],
    ext: xdr.LedgerHeaderExt.v0(),
  });
  const historyEntry = new xdr.LedgerHeaderHistoryEntry({
    hash: zeroHash,
    header,
    ext: xdr.LedgerHeaderHistoryEntryExt.v0(),
  });
  const closeMeta = xdr.LedgerCloseMeta.v0(
    new xdr.LedgerCloseMetaV0({
      ledgerHeader: historyEntry,
      txSet: new xdr.TransactionSet({
        previousLedgerHash: zeroHash,
        txs: [],
      }),
      txProcessing: [],
      upgradesProcessing: [],
      scpInfo: [],
    }),
  );
  return {
    headerXdr: header.toXdr("base64"),
    metadataXdr: closeMeta.toXdr("base64"),
  };
}

function scMap(pairs) {
  return xdr.ScVal.scvMap(
    pairs.map(([k, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val })),
  );
}

function makeContractFootprintKey(contractId) {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

function buildMockStellarCliSource() {
  return `import crypto from "node:crypto";
import fs from "node:fs";

const MANIFEST = ${JSON.stringify(readCanonicalManifest())};
const FAULT = process.env.MOCK_STELLAR_FAULT ? JSON.parse(process.env.MOCK_STELLAR_FAULT) : {};
const EPHEMERAL_SECRET = ${JSON.stringify(EPHEMERAL_MOCK_KEYPAIR.secret())};

function actorAddressForAlias(alias) {
  if (FAULT.wrongIdentityAlias === alias) {
    return MANIFEST.actors.manager.address === FAULT.overrideAddr
      ? MANIFEST.actors.owner.address
      : (FAULT.overrideAddr || "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
  }
  const found = Object.values(MANIFEST.actors).find((a) => a.alias === alias);
  return found ? found.address : null;
}

const args = process.argv.slice(2);

if (args[0] === "--version") {
  process.stdout.write("stellar 30.1.0 (mock-cli-v30-parity)\\n");
  process.exit(0);
}

if (args[0] === "contract" && args[1] === "id" && args[2] === "asset") {
  process.stdout.write(MANIFEST.assetContractId + "\\n");
  process.exit(0);
}

if (args[0] === "keys" && args[1] === "address") {
  const addr = actorAddressForAlias(args[2]);
  if (!addr) {
    process.stderr.write("Unknown alias\\n");
    process.exit(1);
  }
  process.stdout.write(addr + "\\n");
  process.exit(0);
}

const {
  Account,
  Address,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} = await import(${JSON.stringify(new URL("../node_modules/@stellar/stellar-sdk/lib/axios/esm/base/index.js", import.meta.url).href)});
const EPHEMERAL_KP = Keypair.fromSecret(EPHEMERAL_SECRET);

function parseArgMap(args) {
  const sep = args.indexOf("--");
  const head = sep === -1 ? args : args.slice(0, sep);
  const tail = sep === -1 ? [] : args.slice(sep + 1);
  const opts = {};
  for (let i = 0; i < head.length; i += 1) {
    const a = head[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      if (key === "build-only" || key.startsWith("send=")) {
        if (key.startsWith("send=")) opts.send = key.split("=")[1];
        else opts[key] = true;
      } else if (i + 1 < head.length) {
        opts[key] = head[i + 1];
        i += 1;
      }
    }
  }
  const tailOpts = {};
  let tailFn = null;
  let start = 0;
  if (tail.length > 0 && !tail[0].startsWith("--")) {
    tailFn = tail[0];
    start = 1;
  }
  for (let i = start; i < tail.length; i += 1) {
    if (tail[i].startsWith("--") && i + 1 < tail.length) {
      tailOpts[tail[i].slice(2)] = tail[i + 1];
      i += 1;
    }
  }
  return { opts, tailFn, tailOpts };
}

function toPrecondNoneUnsignedXdr(tx) {
  const env = tx.toEnvelope();
  env.value.tx.cond = xdr.Preconditions.precondNone();
  return env.toXdr("base64");
}

if (args[0] === "tx" && args[1] === "sign") {
  const rawXdr = fs.readFileSync(0, "utf8").trim();
  const npIdx = args.indexOf("--network-passphrase");
  const np = npIdx !== -1 ? args[npIdx + 1] : Networks.TESTNET;
  const tx = TransactionBuilder.fromXDR(rawXdr, np);
  if (FAULT.tamperSignedEnvelope) {
    const mutated = TransactionBuilder.cloneFrom(tx, { fee: String(BigInt(tx.fee) + 50n) }).build();
    mutated.sign(EPHEMERAL_KP);
    process.stdout.write(mutated.toXDR() + "\\n");
    process.exit(0);
  }
  tx.sign(EPHEMERAL_KP);
  process.stdout.write(tx.toXDR() + "\\n");
  process.exit(0);
}

if (args[0] === "contract" && args[1] === "deploy") {
  const { opts, tailOpts } = parseArgMap(args.slice(2));
  // Real Soroban CLI v30.1.0 parity: --build-only with --wasm-hash but no --wasm fails WasmNotProvided
  if (!opts.wasm) {
    process.stderr.write("error: Must provide either --wasm or --wasm-hash\\n");
    process.exit(1);
  }
  const wasmFileBytes = fs.readFileSync(opts.wasm);
  const wasmHashBuf = crypto.createHash("sha256").update(wasmFileBytes).digest();
  const sourceAddr = actorAddressForAlias(opts["source-account"]);
  const saltBuf = Buffer.from(opts.salt, "hex");
  const preimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({
      address: new Address(sourceAddr).toScAddress(),
      salt: saltBuf,
    }),
  );
  const func = xdr.HostFunction.hostFunctionTypeCreateContractV2(
    new xdr.CreateContractArgsV2({
      contractIdPreimage: preimage,
      executable: xdr.ContractExecutable.contractExecutableWasm(wasmHashBuf),
      constructorArgs: [
        new Address(tailOpts.owner).toScVal(),
        new Address(tailOpts.manager).toScVal(),
        new Address(tailOpts.asset).toScVal(),
        nativeToScVal(BigInt(tailOpts.mission_expiry), { type: "u64" }),
      ],
    }),
  );
  const tx = new TransactionBuilder(new Account(sourceAddr, "1"), {
    fee: opts["inclusion-fee"] || "10000",
    networkPassphrase: opts["network-passphrase"] || Networks.TESTNET,
  })
    .addOperation(Operation.invokeHostFunction({ func, auth: [] }))
    .setTimeout(30)
    .build();
  process.stdout.write(toPrecondNoneUnsignedXdr(tx) + "\\n");
  process.exit(0);
}

if (args[0] === "contract" && args[1] === "invoke") {
  const { opts, tailFn, tailOpts } = parseArgMap(args.slice(2));
  let sourceAddr = actorAddressForAlias(opts["source-account"]);
  let contractId = opts.id;
  let fn = tailFn;
  let fee = opts["inclusion-fee"] || "10000";

  if (opts["build-only"]) {
    let scArgs = [];
    if (fn === "approve_pair" || fn === "revoke_pair") {
      scArgs = [new Address(tailOpts.agent).toScVal(), new Address(tailOpts.vendor).toScVal()];
    } else if (fn === "fund") {
      scArgs = [nativeToScVal(BigInt(tailOpts.amount), { type: "i128" })];
    } else if (fn === "grant") {
      scArgs = [
        nativeToScVal(tailOpts.grant_id, { type: "string" }),
        new Address(tailOpts.agent).toScVal(),
        new Address(tailOpts.vendor).toScVal(),
        nativeToScVal(BigInt(tailOpts.cap), { type: "i128" }),
        nativeToScVal(BigInt(tailOpts.max_per_payment), { type: "i128" }),
        nativeToScVal(BigInt(tailOpts.expiry), { type: "u64" }),
      ];
    } else if (fn === "pay") {
      let amountVal = BigInt(tailOpts.amount);
      let invVal = tailOpts.invoice_id;
      let vendorVal = tailOpts.vendor;
      if (FAULT.tamperPayStep === tailOpts.grant_id) {
        if (FAULT.wrongAmount) amountVal = BigInt(FAULT.wrongAmount);
        if (FAULT.wrongInvoice) invVal = FAULT.wrongInvoice;
        if (FAULT.wrongVendor) vendorVal = FAULT.wrongVendor;
        if (FAULT.wrongSigner) sourceAddr = FAULT.wrongSigner;
      }
      scArgs = [
        nativeToScVal(tailOpts.grant_id, { type: "string" }),
        xdr.ScVal.scvBytes(Buffer.from(invVal, "hex")),
        new Address(vendorVal).toScVal(),
        nativeToScVal(amountVal, { type: "i128" }),
      ];
    } else if (fn === "revoke") {
      scArgs = [nativeToScVal(tailOpts.grant_id, { type: "string" })];
    } else if (fn === "close") {
      scArgs = [];
    }

    if (FAULT.tamperFn === fn) {
      if (FAULT.wrongSigner) sourceAddr = FAULT.wrongSigner;
      if (FAULT.wrongTargetContract) contractId = FAULT.wrongTargetContract;
      if (FAULT.replacementFn) {
        fn = FAULT.replacementFn;
        if (fn === "close") scArgs = [];
      }
    }

    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contractId).toScAddress(),
        functionName: fn,
        args: scArgs,
      }),
    );
    const tx = new TransactionBuilder(new Account(sourceAddr, "1"), {
      fee,
      networkPassphrase: opts["network-passphrase"] || Networks.TESTNET,
    })
      .addOperation(Operation.invokeHostFunction({ func, auth: [] }))
      .setTimeout(30)
      .build();
    process.stdout.write(toPrecondNoneUnsignedXdr(tx) + "\\n");
    process.exit(0);
  }

  // Unsigned --send=no probe mode: evaluate against mock RPC /probe
  const rpcUrl = opts["rpc-url"];
  const body = {
    contractId,
    fn,
    signer: sourceAddr,
    args: tailOpts,
  };
  const res = await fetch(rpcUrl.replace(/\\/$/, "") + "/mock-probe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await res.json();
  process.stderr.write(j.stderr + "\\n");
  process.exit(j.exitCode);
}

process.stderr.write("Unsupported mock stellar command: " + args.join(" ") + "\\n");
process.exit(1);
`;
}

async function startMockRpcServer(manifest, faultConfig = {}) {
  const sep11 = `${manifest.assetCode}:${manifest.assetIssuer}`;
  const state = {
    ledgerSeq: 6521000,
    sendCount: 0,
    sendCountsByFn: {},
    txs: new Map(),
    contractId: null,
    owner: null,
    manager: null,
    asset: null,
    missionExpiry: 0n,
    statusNum: 0,
    funded: 0n,
    spent: 0n,
    unlocked: 0n,
    activeAllocated: 0n,
    refunded: 0n,
    pairs: new Set(),
    grants: new Map(),
    paidInvoices: new Set(),
    sacBalances: new Map([
      [manifest.actors.owner.address, 44_000_000n],
      [manifest.actors.vendor_research.address, 0n],
      [manifest.actors.vendor_vision.address, 0n],
    ]),
  };

  function buildStatusScVal() {
    const vaultBal = state.sacBalances.get(state.contractId) ?? 0n;
    const tracked = state.unlocked + state.activeAllocated;
    const surplus = vaultBal > tracked ? vaultBal - tracked : 0n;
    return scMap([
      ["actual_token_balance", nativeToScVal(vaultBal, { type: "i128" })],
      ["active_allocated", nativeToScVal(state.activeAllocated, { type: "i128" })],
      ["asset", new Address(state.asset).toScVal()],
      ["expired", nativeToScVal(false, { type: "bool" })],
      ["funded", nativeToScVal(state.funded, { type: "i128" })],
      ["grant_count", nativeToScVal(state.grants.size, { type: "u32" })],
      ["manager", new Address(state.manager).toScVal()],
      ["mission_expiry", nativeToScVal(state.missionExpiry, { type: "u64" })],
      ["owner", new Address(state.owner).toScVal()],
      ["refunded", nativeToScVal(state.refunded, { type: "i128" })],
      ["spent", nativeToScVal(state.spent, { type: "i128" })],
      ["status", nativeToScVal(state.statusNum, { type: "u32" })],
      ["unlocked", nativeToScVal(state.unlocked, { type: "i128" })],
      ["untracked_surplus", nativeToScVal(surplus, { type: "i128" })],
    ]);
  }

  function buildGrantsScVal() {
    return xdr.ScVal.scvVec(
      Array.from(state.grants.values()).map((g) => {
        const pairApproved = state.pairs.has(`${g.agent}=>${g.vendor}`);
        const remaining = !g.revoked && state.statusNum !== 2 ? g.cap - g.spent : 0n;
        const computedStatus = g.revoked ? 2 : remaining === 0n ? 1 : 0;
        return scMap([
          ["agent", new Address(g.agent).toScVal()],
          ["cap", nativeToScVal(g.cap, { type: "i128" })],
          ["computed_status", nativeToScVal(computedStatus, { type: "u32" })],
          ["expiry", nativeToScVal(g.expiry, { type: "u64" })],
          ["grant_id", nativeToScVal(g.grantId, { type: "string" })],
          ["max_per_payment", nativeToScVal(g.maxPerPayment, { type: "i128" })],
          ["pair_approved", nativeToScVal(pairApproved, { type: "bool" })],
          ["remaining", nativeToScVal(remaining, { type: "i128" })],
          ["revoked", nativeToScVal(g.revoked, { type: "bool" })],
          ["spent", nativeToScVal(g.spent, { type: "i128" })],
          ["vendor", new Address(g.vendor).toScVal()],
        ]);
      }),
    );
  }

  function buildPairsScVal() {
    return xdr.ScVal.scvVec(
      Array.from(state.pairs.values()).map((key) => {
        const [agent, vendor] = key.split("=>");
        return scMap([
          ["agent", new Address(agent).toScVal()],
          ["vendor", new Address(vendor).toScVal()],
        ]);
      }),
    );
  }

  function evaluateReadOnlyCall(targetContract, fnName, args) {
    if (targetContract === manifest.assetContractId && fnName === "balance") {
      const holder = Address.fromScVal(args[0]).toString();
      const bal = state.sacBalances.get(holder) ?? 0n;
      return nativeToScVal(bal, { type: "i128" });
    }
    if (fnName === "status") return buildStatusScVal();
    if (fnName === "list_grants") return buildGrantsScVal();
    if (fnName === "list_approved_pairs") return buildPairsScVal();
    if (fnName === "is_invoice_paid") {
      const invHex = Buffer.from(scValToNative(args[0])).toString("hex");
      if (faultConfig.forceInvoiceBUnpaid && invHex === manifest.invoices.SECONDARY_B) {
        return nativeToScVal(false, { type: "bool" });
      }
      return nativeToScVal(state.paidInvoices.has(invHex), { type: "bool" });
    }
    return null;
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      try {
      const bodyStr = Buffer.concat(chunks).toString("utf8");
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            horizon_version: "mock-horizon-25",
            network_passphrase: faultConfig.horizonPassphrase || Networks.TESTNET,
          }),
        );
        return;
      }

      if (req.method === "POST" && req.url === "/mock-probe") {
        const probe = JSON.parse(bodyStr);
        let errCode = null;
        if (probe.fn === "pay") {
          const g = state.grants.get(probe.args.grant_id);
          const invHex = probe.args.invoice_id;
          if (state.statusNum !== 1) errCode = "#4";
          else if (!g) errCode = "#9";
          else if (g.revoked) errCode = "#10";
          else if (g.vendor !== probe.args.vendor) errCode = "#13";
          else if (!state.pairs.has(`${g.agent}=>${g.vendor}`)) errCode = "#21";
          else if (state.paidInvoices.has(invHex)) errCode = "#16";
          else errCode = "#99";
        } else if (probe.fn === "grant") {
          if (!state.pairs.has(`${probe.args.agent}=>${probe.args.vendor}`)) errCode = "#21";
          else errCode = "#99";
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            exitCode: 1,
            stderr: `error: transaction simulation failed: HostError: Error(Contract, ${errCode}) (unsigned mock probe)`,
          }),
        );
        return;
      }

      const rpcReq = JSON.parse(bodyStr || "{}");
      const sendRpc = (result) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcReq.id ?? 1, result }));
      };

      if (rpcReq.method === "getNetwork") {
        sendRpc({
          passphrase: faultConfig.rpcPassphrase || Networks.TESTNET,
          protocolVersion: "25",
        });
        return;
      }

      if (rpcReq.method === "getLatestLedger") {
        const ct = BigInt(Math.floor(Date.now() / 1000));
        const { headerXdr, metadataXdr } = makeMockLedgerXdrs(state.ledgerSeq, ct);
        sendRpc({
          id: `mock-ledger-${state.ledgerSeq}`,
          sequence: state.ledgerSeq,
          protocolVersion: "25",
          closeTime: ct.toString(10),
          headerXdr,
          metadataXdr,
        });
        return;
      }

      if (rpcReq.method === "getLedgerEntries") {
        const reqKeys = rpcReq.params?.keys || [];
        const entries = [];
        for (const keyB64 of reqKeys) {
          const lk = xdr.LedgerKey.fromXdr(keyB64, "base64");
          if (lk.type === "contractCode") {
            let codeBytes = MOCK_WASM_BYTES;
            if (faultConfig.wrongWasmLen) {
              codeBytes = Buffer.alloc(100, 0x42);
            } else if (faultConfig.corruptWasmBytes) {
              codeBytes = Buffer.alloc(19235, 0x99);
            }
            const entryData = xdr.LedgerEntryData.contractCode(
              new xdr.ContractCodeEntry({
                ext: xdr.ContractCodeEntryExt.v0(),
                hash: Buffer.from(MOCK_WASM_HASH, "hex"),
                code: codeBytes,
              }),
            );
            entries.push({
              lastModifiedLedgerSeq: state.ledgerSeq - 10,
              liveUntilLedgerSeq: state.ledgerSeq + 400000,
              key: keyB64,
              xdr: entryData.toXdr("base64"),
            });
          }
        }
        sendRpc({
          latestLedger: state.ledgerSeq,
          entries,
        });
        return;
      }

      if (rpcReq.method === "simulateTransaction") {
        const rawTx = TransactionBuilder.fromXDR(rpcReq.params.transaction, Networks.TESTNET);
        const fn = rawTx.operations[0].func;

        if (fn.type === "hostFunctionTypeInvokeContract") {
          const inv = fn.invokeContract;
          const target = Address.fromScAddress(inv.contractAddress).toString();
          const fnName = inv.functionName.toString();
          if (["status", "list_grants", "list_approved_pairs", "is_invoice_paid", "balance"].includes(fnName)) {
            const retScVal =
              target === manifest.assetContractId && fnName === "balance"
                ? nativeToScVal(
                    state.sacBalances.get(Address.fromScVal(inv.args[0]).toString()) ?? 0n,
                    { type: "i128" },
                  )
                : evaluateReadOnlyCall(target, fnName, inv.args);
            const txDataB64 = new SorobanDataBuilder()
              .setFootprint([makeContractFootprintKey(target)], [])
              .setResourceFee("50000")
              .build()
              .toXdr("base64");
            sendRpc({
              latestLedger: state.ledgerSeq,
              minResourceFee: "50000",
              transactionData: txDataB64,
              results: [{ xdr: retScVal.toXdr("base64"), auth: [] }],
            });
            return;
          }
        }

        const simKey =
          fn.type === "hostFunctionTypeCreateContractV2"
            ? "deploy_and_init"
            : fn.invokeContract.functionName.toString();

        if (faultConfig.dropMinResourceFeeOnFn === simKey) {
          const txDataB64 = new SorobanDataBuilder()
            .setFootprint([makeContractFootprintKey(manifest.assetContractId)], [])
            .setResourceFee("250000")
            .build()
            .toXdr("base64");
          sendRpc({
            latestLedger: state.ledgerSeq,
            transactionData: txDataB64,
            results: [{ xdr: xdr.ScVal.scvVoid().toXdr("base64"), auth: [] }],
          });
          return;
        }

        let minFeeStr = "250000";
        if (faultConfig.overrideMinResourceFeeOnFn?.fn === simKey) {
          minFeeStr = faultConfig.overrideMinResourceFeeOnFn.fee;
        }

        const resourceFeeForData = /^\d+$/.test(String(minFeeStr)) && BigInt(minFeeStr) > 0n ? String(minFeeStr) : "250000";
        const txDataB64 = new SorobanDataBuilder()
          .setFootprint([makeContractFootprintKey(state.contractId || manifest.assetContractId)], [])
          .setResourceFee(resourceFeeForData)
          .build()
          .toXdr("base64");

        sendRpc({
          latestLedger: state.ledgerSeq,
          ...(minFeeStr !== undefined ? { minResourceFee: minFeeStr } : {}),
          transactionData: txDataB64,
          results: [{ xdr: xdr.ScVal.scvVoid().toXdr("base64"), auth: [] }],
        });
        return;
      }

      if (rpcReq.method === "sendTransaction") {
        if (faultConfig.sendDelayMs) {
          await new Promise((r) => setTimeout(r, faultConfig.sendDelayMs));
        }
        const signedTx = TransactionBuilder.fromXDR(rpcReq.params.transaction, Networks.TESTNET);
        const fn = signedTx.operations[0].func;
        const opKey =
          fn.type === "hostFunctionTypeCreateContractV2"
            ? "deploy_and_init"
            : fn.invokeContract.functionName.toString();

        state.sendCount += 1;
        state.sendCountsByFn[opKey] = (state.sendCountsByFn[opKey] || 0) + 1;

        if (faultConfig.dropResponseOnFn === opKey) {
          req.socket.destroy();
          return;
        }

        const txHash = Buffer.from(signedTx.hash()).toString("hex");
        state.ledgerSeq += 1;
        let events = [];

        if (fn.type === "hostFunctionTypeCreateContractV2") {
          const createArgs = fn.createContractV2;
          state.contractId = deriveContractIdFromPreimage(
            createArgs.contractIdPreimage,
            Networks.TESTNET,
          );
          const ctor = createArgs.constructorArgs.map((a) => scValToNative(a));
          state.owner = ctor[0];
          state.manager = ctor[1];
          state.asset = ctor[2];
          state.missionExpiry = ctor[3];
          state.statusNum = 0;
          state.sacBalances.set(state.contractId, 0n);
          events = [
            makeContractEvent(
              state.contractId,
              [nativeToScVal("mission_initialized", { type: "symbol" })],
              nativeToScVal(true),
            ),
          ];
        } else {
          const inv = fn.invokeContract;
          const fnName = inv.functionName.toString();
          const args = inv.args.map((a) => scValToNative(a));
          if (fnName === "approve_pair") {
            state.pairs.add(`${args[0]}=>${args[1]}`);
          } else if (fnName === "revoke_pair") {
            state.pairs.delete(`${args[0]}=>${args[1]}`);
          } else if (fnName === "fund") {
            const amt = BigInt(args[0]);
            state.funded += amt;
            state.unlocked += amt;
            state.statusNum = 1;
            state.sacBalances.set(state.owner, state.sacBalances.get(state.owner) - amt);
            state.sacBalances.set(state.contractId, state.sacBalances.get(state.contractId) + amt);
            events = [makeSacTransferEvent(state.asset, state.owner, state.contractId, sep11, amt)];
          } else if (fnName === "grant") {
            const [grantId, agent, vendor, cap, maxPerPayment, expiry] = args;
            const capBig = BigInt(cap);
            state.unlocked -= capBig;
            state.activeAllocated += capBig;
            state.grants.set(grantId, {
              grantId,
              agent,
              vendor,
              cap: capBig,
              spent: 0n,
              maxPerPayment: BigInt(maxPerPayment),
              expiry: BigInt(expiry),
              revoked: false,
            });
          } else if (fnName === "pay") {
            const [grantId, invoiceBytes, vendor, amtRaw] = args;
            const amt = BigInt(amtRaw);
            const g = state.grants.get(grantId);
            const invHex = Buffer.from(invoiceBytes).toString("hex");
            g.spent += amt;
            state.activeAllocated -= amt;
            state.spent += amt;
            state.paidInvoices.add(invHex);
            state.sacBalances.set(state.contractId, state.sacBalances.get(state.contractId) - amt);
            state.sacBalances.set(vendor, (state.sacBalances.get(vendor) ?? 0n) + amt);
            const eventAmt =
              faultConfig.tamperPayASacEventAmount && invHex === manifest.invoices.PRIMARY_A
                ? BigInt(faultConfig.tamperPayASacEventAmount)
                : amt;
            events = [makeSacTransferEvent(state.asset, state.contractId, vendor, sep11, eventAmt)];
          } else if (fnName === "revoke") {
            const [grantId] = args;
            const g = state.grants.get(grantId);
            const rem = g.cap - g.spent;
            g.revoked = true;
            state.activeAllocated -= rem;
            state.unlocked += rem;
          } else if (fnName === "close") {
            const remTotal = state.unlocked + state.activeAllocated;
            state.refunded += remTotal;
            state.unlocked = 0n;
            state.activeAllocated = 0n;
            state.statusNum = 2;
            state.sacBalances.set(state.contractId, state.sacBalances.get(state.contractId) - remTotal);
            state.sacBalances.set(state.owner, state.sacBalances.get(state.owner) + remTotal);
            events = [makeSacTransferEvent(state.asset, state.contractId, state.owner, sep11, remTotal)];
          }
        }

        state.txs.set(txHash, {
          status: "SUCCESS",
          txHash,
          ledger: state.ledgerSeq,
          createdAt: Math.floor(Date.now() / 1000),
          envelopeXdr: rpcReq.params.transaction,
          resultXdr: makeSuccessResultXdr(),
          resultMetaXdr: wrapEventsV3(events),
        });

        sendRpc({ status: "PENDING", hash: txHash });
        return;
      }

      if (rpcReq.method === "getTransaction") {
        const tx = state.txs.get(rpcReq.params.hash);
        if (!tx) {
          sendRpc({ status: "NOT_FOUND", latestLedger: state.ledgerSeq });
          return;
        }
        sendRpc(tx);
        return;
      }

      res.writeHead(400);
      res.end("Unknown method");
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
        }
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
          }),
        );
      }
    });
  });

  server.keepAliveTimeout = 60000;
  server.headersTimeout = 65000;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl, state };
}

describe("R10 pure Node runner E2E & fail-closed RED tests (mock CLI + mock Soroban HTTP RPC)", () => {
  let tmpDir;
  let mockStellarPath;
  const manifest = readCanonicalManifest();

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "f402-r10-runner-test-"));
    mockStellarPath = path.join(tmpDir, "mock-stellar.mjs");
    fs.writeFileSync(mockStellarPath, buildMockStellarCliSource(), "utf8");
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  function spawnRunner(envOverrides, args = ["--confirm-owner-approved-testnet-write"]) {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [RUNNER_MJS, ...args], {
        env: {
          ...process.env,
          R10_ALLOW_MOCK_LOCAL_RPC: "1",
          R10_TEST_EXPECTED_WASM_HASH: MOCK_WASM_HASH,
          R10_STELLAR_BIN: mockStellarPath,
          R10_POLL_MS: "10",
          ...envOverrides,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            child.kill();
          } catch {
            // ignore
          }
          resolve({ status: -1, stdout, stderr: `${stderr}\nTest spawnRunner timed out` });
        }
      }, 90000);
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ status: code, stdout, stderr });
        }
      });
    });
  }

  it("GREEN: executes full 20-step lifecycle (14 unique 64-hex hashes, 6 captured unsigned probes, Stage 6 A/B gate, local SVG labels, 1.00 = 0.32 + 0.68)", async () => {
    const mockRpc = await startMockRpcServer(manifest);
    const runDir = fs.mkdtempSync(path.join(tmpDir, "green-"));
    const outPath = path.join(runDir, "run-out.json");
    const ckptPath = path.join(runDir, "checkpoint.json");

    try {
      const res = await spawnRunner({
        R10_RPC_URL: mockRpc.baseUrl,
        R10_HORIZON_URL: mockRpc.baseUrl,
        R10_OUTPUT_JSON: outPath,
        R10_CHECKPOINT_FILE: ckptPath,
        R10_DEPLOY_SALT: "11".repeat(32),
      });

      assert.equal(res.status, 0, `Expected exit 0, stderr=${res.stderr}`);
      const stdoutParsed = JSON.parse(res.stdout);
      assert.equal(stdoutParsed.ok, true);
      assert.equal(stdoutParsed.signedWriteCount, 14);
      assert.equal(stdoutParsed.unsignedProbeCount, 6);
      assert.equal(mockRpc.state.sendCount, 14);

      const fullOut = JSON.parse(fs.readFileSync(outPath, "utf8"));
      assert.notEqual(fullOut.contractId, HISTORICAL_CLOSED_CONTRACT_ID);
      assert.equal(fullOut.signedWrites.length, 14);

      const txHashValues = Object.values(fullOut.txHashes);
      assert.equal(txHashValues.length, 14);
      assert.equal(new Set(txHashValues).size, 14);
      for (const h of txHashValues) {
        assert.match(h, /^[0-9a-f]{64}$/);
      }

      assert.equal(fullOut.unsignedSimulationProbes.length, 6);
      const expectedCodes = [
        "Error(Contract, #16)",
        "Error(Contract, #13)",
        "Error(Contract, #21)",
        "Error(Contract, #10)",
        "Error(Contract, #21)",
        "Error(Contract, #4)",
      ];
      for (let i = 0; i < 6; i += 1) {
        const p = fullOut.unsignedSimulationProbes[i];
        assert.equal(p.txHash, null);
        assert.equal(p.cliFlag, "--send=no");
        assert.equal(p.submittedOnChain, false);
        assert.equal(p.notARejectedOnChainTransaction, true);
        assert.ok(p.capturedStderr.includes(expectedCodes[i]));
      }

      assert.equal(fullOut.stage6BoundaryVerification.ok, true);
      assert.equal(fullOut.stage6BoundaryVerification.atomicLedgerRead, true);
      assert.equal(fullOut.stage6BoundaryVerification.paymentAVerified.amountStroops, "1200000");
      assert.equal(fullOut.stage6BoundaryVerification.paymentBVerified.amountStroops, "1000000");

      assert.equal(fullOut.deliverables.B.deliveryEvidenceScope, "local_svg_artifact_only");
      assert.equal(fullOut.deliverables.C.deliveryEvidenceScope, "local_svg_artifact_only");
      assert.equal(fullOut.deliverables.B.externalApiDeliveryClaimed, false);
      assert.equal(fullOut.deliverables.C.x402ProtocolClaimed, false);
      assert.match(fullOut.deliverables.B.sha256Hex, /^[0-9a-f]{64}$/);

      assert.equal(fullOut.unlockedIsRefund, false);
      assert.equal(fullOut.realizedRefundOnlyAfterVerifiedClose, true);
      assert.equal(fullOut.snapshots.afterPause.unlockedStroops, "0");
      assert.equal(fullOut.snapshots.afterRevoke.unlockedStroops, "5800000");
      assert.equal(fullOut.snapshots.afterRevoke.refundedStroops, "0");
      assert.equal(fullOut.snapshots.final.fundedStroops, "10000000");
      assert.equal(fullOut.snapshots.final.spentStroops, "3200000");
      assert.equal(fullOut.snapshots.final.refundedStroops, "6800000");
      assert.equal(fullOut.balances.post.vault, "0");
    } finally {
      mockRpc.server.close();
    }
  });

  it("RED: refuses missing approval flag and refuses non-testnet STELLAR_NETWORK", async () => {
    const runDir = fs.mkdtempSync(path.join(tmpDir, "authgate-"));
    const resNoFlag = await spawnRunner(
      { R10_CHECKPOINT_FILE: path.join(runDir, "c1.json") },
      [],
    );
    assert.equal(resNoFlag.status, 2);

    const resMainnet = await spawnRunner({
      STELLAR_NETWORK: "mainnet",
      R10_CHECKPOINT_FILE: path.join(runDir, "c2.json"),
    });
    assert.equal(resMainnet.status, 1);
    assert.match(resMainnet.stderr, /Mainnet NO-GO/);
  });

  it("RED: rejects missing, zero, negative, and malformed minResourceFee without defaulting to 0", async () => {
    const badFees = [
      { label: "missing", dropMinResourceFeeOnFn: "deploy_and_init" },
      { label: "negative", overrideMinResourceFeeOnFn: { fn: "deploy_and_init", fee: "-100" } },
      { label: "zero", overrideMinResourceFeeOnFn: { fn: "deploy_and_init", fee: "0" } },
      { label: "malformed", overrideMinResourceFeeOnFn: { fn: "deploy_and_init", fee: "not-a-number" } },
    ];
    for (let i = 0; i < badFees.length; i += 1) {
      const mockRpc = await startMockRpcServer(manifest, badFees[i]);
      const runDir = fs.mkdtempSync(path.join(tmpDir, `badfee-${i}-`));
      try {
        const res = await spawnRunner({
          R10_RPC_URL: mockRpc.baseUrl,
          R10_HORIZON_URL: mockRpc.baseUrl,
          R10_OUTPUT_JSON: path.join(runDir, "out.json"),
          R10_CHECKPOINT_FILE: path.join(runDir, "ckpt.json"),
        });
        assert.notEqual(res.status, 0, `Expected failure for ${badFees[i].label} minResourceFee`);
        assert.equal(mockRpc.state.sendCount, 0);
        assert.match(res.stderr, /minResourceFee/);
      } finally {
        mockRpc.server.close();
      }
    }
  });

  it("RED: rejects excessive resource fee on deploy AND on invoke before signing or broadcasting", async () => {
    const mockDeployHigh = await startMockRpcServer(manifest, {
      overrideMinResourceFeeOnFn: { fn: "deploy_and_init", fee: "5000001" },
    });
    const dir1 = fs.mkdtempSync(path.join(tmpDir, "high-deploy-"));
    try {
      const res = await spawnRunner({
        R10_RPC_URL: mockDeployHigh.baseUrl,
        R10_HORIZON_URL: mockDeployHigh.baseUrl,
        R10_OUTPUT_JSON: path.join(dir1, "out.json"),
        R10_CHECKPOINT_FILE: path.join(dir1, "ckpt.json"),
      });
      assert.notEqual(res.status, 0);
      assert.equal(mockDeployHigh.state.sendCount, 0);
      assert.match(res.stderr, /exceeds maxResourceFeeStroops/);
    } finally {
      mockDeployHigh.server.close();
    }

    const mockFundHigh = await startMockRpcServer(manifest, {
      overrideMinResourceFeeOnFn: { fn: "fund", fee: "5000001" },
    });
    const dir2 = fs.mkdtempSync(path.join(tmpDir, "high-fund-"));
    try {
      const res = await spawnRunner({
        R10_RPC_URL: mockFundHigh.baseUrl,
        R10_HORIZON_URL: mockFundHigh.baseUrl,
        R10_OUTPUT_JSON: path.join(dir2, "out.json"),
        R10_CHECKPOINT_FILE: path.join(dir2, "ckpt.json"),
      });
      assert.notEqual(res.status, 0);
      // deploy + 2 approve_pair = 3 confirmed before fund; fund MUST NOT send
      assert.equal(mockFundHigh.state.sendCount, 3);
      assert.equal(mockFundHigh.state.sendCountsByFn.fund || 0, 0);
      assert.match(res.stderr, /exceeds maxResourceFeeStroops/);
    } finally {
      mockFundHigh.server.close();
    }
  });

  it("RED: rejects tampered CLI XDR (wrong signer, wrong amount, wrong invoice, wrong function, closed historical target, post-sign alteration)", async () => {
    const cases = [
      {
        name: "wrong_signer_on_fund",
        fault: { tamperFn: "fund", wrongSigner: manifest.actors.manager.address },
        expectedSends: 3,
      },
      {
        name: "wrong_fn_on_fund",
        fault: { tamperFn: "fund", replacementFn: "close" },
        expectedSends: 3,
      },
      {
        name: "closed_contract_target",
        fault: { tamperFn: "approve_pair", wrongTargetContract: HISTORICAL_CLOSED_CONTRACT_ID },
        expectedSends: 1,
      },
      {
        name: "wrong_amount_on_pay_a",
        fault: { tamperPayStep: "primary_research", wrongAmount: "2000000" },
        expectedSends: 6,
      },
      {
        name: "wrong_invoice_on_pay_a",
        fault: { tamperPayStep: "primary_research", wrongInvoice: "f".repeat(64) },
        expectedSends: 6,
      },
      {
        name: "post_verify_sign_tamper",
        fault: { tamperSignedEnvelope: true },
        expectedSends: 0,
      },
    ];

    for (const tc of cases) {
      const mockRpc = await startMockRpcServer(manifest);
      const runDir = fs.mkdtempSync(path.join(tmpDir, `tamper-${tc.name}-`));
      try {
        const res = await spawnRunner({
          R10_RPC_URL: mockRpc.baseUrl,
          R10_HORIZON_URL: mockRpc.baseUrl,
          R10_OUTPUT_JSON: path.join(runDir, "out.json"),
          R10_CHECKPOINT_FILE: path.join(runDir, "ckpt.json"),
          MOCK_STELLAR_FAULT: JSON.stringify(tc.fault),
        });
        assert.notEqual(res.status, 0, `Expected failure for ${tc.name}`);
        assert.equal(mockRpc.state.sendCount, tc.expectedSends, `Send count mismatch on ${tc.name}`);
      } finally {
        mockRpc.server.close();
      }
    }
  });

  it("RED: dropped RPC response persists PENDING_SUBMISSION txHash + expectedContractId before send, never auto-retries, and blocks blind resume", async () => {
    const mockRpc = await startMockRpcServer(manifest, {
      dropResponseOnFn: "fund",
    });
    const runDir = fs.mkdtempSync(path.join(tmpDir, "drop-"));
    const ckptPath = path.join(runDir, "ckpt.json");

    try {
      const res1 = await spawnRunner({
        R10_RPC_URL: mockRpc.baseUrl,
        R10_HORIZON_URL: mockRpc.baseUrl,
        R10_OUTPUT_JSON: path.join(runDir, "out.json"),
        R10_CHECKPOINT_FILE: ckptPath,
      });
      assert.notEqual(res1.status, 0);
      assert.equal(mockRpc.state.sendCountsByFn.fund, 1, "Must NEVER auto-retry fund after dropped response");

      const ckpt = JSON.parse(fs.readFileSync(ckptPath, "utf8"));
      assert.equal(ckpt.lastPending.stepId, "04_fund_vault_1_00_usdc");
      assert.equal(ckpt.lastPending.status, "PENDING_SUBMISSION");
      assert.match(ckpt.lastPending.txHash, /^[0-9a-f]{64}$/);
      assert.equal(ckpt.lastPending.expectedContractId, mockRpc.state.contractId);

      // Immediate second run must fail closed at checkpoint guard without sending again
      const res2 = await spawnRunner({
        R10_RPC_URL: mockRpc.baseUrl,
        R10_HORIZON_URL: mockRpc.baseUrl,
        R10_OUTPUT_JSON: path.join(runDir, "out.json"),
        R10_CHECKPOINT_FILE: ckptPath,
      });
      assert.equal(res2.status, 3);
      assert.equal(mockRpc.state.sendCountsByFn.fund, 1);
    } finally {
      mockRpc.server.close();
    }
  });

  it("RED: checkpoint write failure aborts BEFORE calling sendTransaction (sendCount === 0)", async () => {
    const mockRpc = await startMockRpcServer(manifest);
    const runDir = fs.mkdtempSync(path.join(tmpDir, "ckpt-fail-"));
    const existingDirAsCheckpoint = path.join(runDir, "dir-blocking-checkpoint");
    fs.mkdirSync(existingDirAsCheckpoint);
    const lockPath = path.join(runDir, "valid.lock");

    try {
      const res = await spawnRunner({
        R10_RPC_URL: mockRpc.baseUrl,
        R10_HORIZON_URL: mockRpc.baseUrl,
        R10_OUTPUT_JSON: path.join(runDir, "out.json"),
        R10_CHECKPOINT_FILE: existingDirAsCheckpoint,
        R10_LOCK_FILE: lockPath,
      });
      // Wait: if checkpoint dir already exists before O_EXCL check, fs.existsSync fails exit 3 BEFORE sendCount === 0.
      // Also test pointing checkpoint inside a regular file so fs.existsSync is false AND writeCheckpointAtomic fails mid-step!
      assert.notEqual(res.status, 0);
      assert.equal(mockRpc.state.sendCount, 0);

      const regularFileBlocker = path.join(runDir, "blocker-file");
      fs.writeFileSync(regularFileBlocker, "not-a-directory", "utf8");
      const impossibleNestedCkpt = path.join(regularFileBlocker, "nested-checkpoint.json");
      const resNested = await spawnRunner({
        R10_RPC_URL: mockRpc.baseUrl,
        R10_HORIZON_URL: mockRpc.baseUrl,
        R10_OUTPUT_JSON: path.join(runDir, "out2.json"),
        R10_CHECKPOINT_FILE: impossibleNestedCkpt,
        R10_LOCK_FILE: path.join(runDir, "valid2.lock"),
      });
      assert.notEqual(resNested.status, 0);
      assert.equal(mockRpc.state.sendCount, 0, "Checkpoint write failure must prevent ANY sendTransaction");
    } finally {
      mockRpc.server.close();
    }
  });

  it("RED: concurrent double invocation is blocked by O_EXCL process lock with zero duplicate sends", async () => {
    const mockRpc = await startMockRpcServer(manifest, { sendDelayMs: 60 });
    const runDir = fs.mkdtempSync(path.join(tmpDir, "concurrent-"));
    const ckptPath = path.join(runDir, "ckpt.json");
    const lockPath = path.join(runDir, "ckpt.json.lock");
    const outPath = path.join(runDir, "out.json");

    try {
      const spawnAsync = (tag) =>
        new Promise((resolve) => {
          const child = spawn(process.execPath, [RUNNER_MJS, "--confirm-owner-approved-testnet-write"], {
            env: {
              ...process.env,
              R10_ALLOW_MOCK_LOCAL_RPC: "1",
              R10_TEST_EXPECTED_WASM_HASH: MOCK_WASM_HASH,
              R10_STELLAR_BIN: mockStellarPath,
              R10_RPC_URL: mockRpc.baseUrl,
              R10_HORIZON_URL: mockRpc.baseUrl,
              R10_OUTPUT_JSON: path.join(runDir, `out-${tag}.json`),
              R10_CHECKPOINT_FILE: ckptPath,
              R10_LOCK_FILE: lockPath,
              R10_POLL_MS: "10",
            },
            stdio: ["ignore", "pipe", "pipe"],
          });
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (d) => (stdout += d));
          child.stderr.on("data", (d) => (stderr += d));
          child.on("close", (code) => resolve({ code, stdout, stderr }));
        });

      const [r1, r2] = await Promise.all([spawnAsync("p1"), spawnAsync("p2")]);
      const exitCodes = [r1.code, r2.code].sort((a, b) => a - b);
      assert.deepEqual(
        exitCodes,
        [0, 4],
        `Expected [0, 4], got ${exitCodes}\n--- p1 stderr ---\n${r1.stderr}\n--- p2 stderr ---\n${r2.stderr}`,
      );
      assert.equal(mockRpc.state.sendCount, 14, "Must never exceed 14 sends across concurrent launch");
      const loser = r1.code === 4 ? r1 : r2;
      assert.match(loser.stderr, /Concurrent R10 runner process lock already exists/);
      assert.ok(!fs.existsSync(outPath));
    } finally {
      mockRpc.server.close();
    }
  });

  it("RED: Stage 6 Phase 1 -> Phase 2 boundary gate blocks backup approval if Payment A SAC event or B invoice state fails verification", async () => {
    const mockBadSac = await startMockRpcServer(manifest, {
      tamperPayASacEventAmount: "999999",
    });
    const dirA = fs.mkdtempSync(path.join(tmpDir, "gate-sac-"));
    try {
      const res = await spawnRunner({
        R10_RPC_URL: mockBadSac.baseUrl,
        R10_HORIZON_URL: mockBadSac.baseUrl,
        R10_OUTPUT_JSON: path.join(dirA, "out.json"),
        R10_CHECKPOINT_FILE: path.join(dirA, "ckpt.json"),
      });
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /Phase2 Gate Payment A SAC transfer event mismatch/);
      // Phase 1 has 10 signed writes; Phase 2 approve_pair/grant/pay/close MUST stay at 0
      assert.equal(mockBadSac.state.sendCount, 10);
    } finally {
      mockBadSac.server.close();
    }

    const mockBadInvB = await startMockRpcServer(manifest, {
      forceInvoiceBUnpaid: true,
    });
    const dirB = fs.mkdtempSync(path.join(tmpDir, "gate-invb-"));
    try {
      const res = await spawnRunner({
        R10_RPC_URL: mockBadInvB.baseUrl,
        R10_HORIZON_URL: mockBadInvB.baseUrl,
        R10_OUTPUT_JSON: path.join(dirB, "out.json"),
        R10_CHECKPOINT_FILE: path.join(dirB, "ckpt.json"),
      });
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /Phase2 Gate requires both PRIMARY_A and SECONDARY_B paid/);
      assert.equal(mockBadInvB.state.sendCount, 10);
    } finally {
      mockBadInvB.server.close();
    }
  });

  it("GREEN: --verify-unsigned-deploy-only validates CLI v30.1.0 --wasm --build-only without signing, upload, or send", async () => {
    // Also prove mock CLI matches real v30.1.0 WasmNotProvided rejection when --wasm is omitted
    const cliFailRes = await new Promise((resolve) => {
      const ch = spawn(
        process.execPath,
        [
          mockStellarPath,
          "contract",
          "deploy",
          "--wasm-hash",
          MOCK_WASM_HASH,
          "--salt",
          "11".repeat(32),
          "--source-account",
          "f402-owner",
          "--build-only",
          "--",
          "--owner",
          manifest.actors.owner.address,
          "--manager",
          manifest.actors.manager.address,
          "--asset",
          manifest.assetContractId,
          "--mission_expiry",
          "1804000000",
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let stderr = "";
      ch.stderr.on("data", (d) => (stderr += d));
      ch.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(cliFailRes.status, 1);
    assert.match(cliFailRes.stderr, /Must provide either --wasm or --wasm-hash/);

    const mockRpc = await startMockRpcServer(manifest);
    try {
      const res = await spawnRunner(
        {
          R10_RPC_URL: mockRpc.baseUrl,
          R10_HORIZON_URL: mockRpc.baseUrl,
          R10_DEPLOY_SALT: "22".repeat(32),
        },
        ["--verify-unsigned-deploy-only"],
      );
      assert.equal(res.status, 0, `stderr=${res.stderr}`);
      assert.equal(mockRpc.state.sendCount, 0);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.mode, "verify_unsigned_deploy_only");
      assert.equal(parsed.signed, false);
      assert.equal(parsed.submitted, false);
      assert.equal(parsed.uploadPerformed, false);
      assert.equal(parsed.hostFunctionType, "hostFunctionTypeCreateContractV2");
      assert.equal(parsed.wasmBytes, 19235);
      assert.equal(parsed.wasmHash, MOCK_WASM_HASH);
      assert.equal(parsed.tempWasmCleanedUp, true);
      assert.notEqual(parsed.derivedContractId, HISTORICAL_CLOSED_CONTRACT_ID);
    } finally {
      mockRpc.server.close();
    }
  });

  it("RED: rejects corrupted or wrong-length WASM bytes before CLI deploy or broadcast", async () => {
    for (const fault of [{ wrongWasmLen: true }, { corruptWasmBytes: true }]) {
      const mockRpc = await startMockRpcServer(manifest, fault);
      const dir = fs.mkdtempSync(path.join(tmpDir, "bad-wasm-"));
      try {
        const res = await spawnRunner({
          R10_RPC_URL: mockRpc.baseUrl,
          R10_HORIZON_URL: mockRpc.baseUrl,
          R10_OUTPUT_JSON: path.join(dir, "out.json"),
          R10_CHECKPOINT_FILE: path.join(dir, "ckpt.json"),
        });
        assert.notEqual(res.status, 0);
        assert.equal(mockRpc.state.sendCount, 0);
        assert.match(res.stderr, /Frozen WASM (byte length|SHA-256) mismatch/);
      } finally {
        mockRpc.server.close();
      }
    }
  });
});
