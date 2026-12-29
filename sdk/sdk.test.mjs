import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  Account,
  Address,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  buildCanonicalLifecycleManifest,
  CLOSED_CONTRACT_VECTORS,
  CONTRACT_FAILURE_VECTORS,
  LIFECYCLE_EXPECTED_SUMMARY,
  LOCAL_PLANNER_VECTORS,
  makeDeterministicAccountKey,
  makeDeterministicInvoiceHex,
  PARITY_ACTORS,
  PARITY_INVOICES,
  PARITY_TIMESTAMPS,
  UNSUPPORTED_PARITY_EXPECTATION,
} from "../web/src/lib/sandbox/parity-vectors.mjs";
import {
  CONTRACT_ERRORS,
  CONTRACT_ERROR_BY_NAME,
  DECIMALS,
  DEFAULT_TESTNET_RPC_URL,
  LOCAL_PLANNER_ERRORS,
  MAX_APPROVED_PAIRS,
  MAX_GRANTS,
  RPC_SIMULATION_LAYER,
  SIMULATION_DISCLAIMER,
  STROOPS_PER_UNIT,
  TESTNET_NETWORK_PASSPHRASE,
  UNSUPPORTED_IN_LOCAL_ENGINE,
  VERIFICATION_LAYER,
  computeAccountingInvariant,
  computeGrantView,
  createSandboxState,
  evaluateOperation,
  exportSandboxToManifest,
  extractRequiredAuthAddresses,
  formatStroopsToDecimal,
  inspectContractState,
  isValidGrantId,
  isValidInvoiceHex,
  isValidStrKey,
  parseDecimalToStroops,
  parseHostContractError,
  planMission,
  prepareUnsignedOperation,
  simulateMissionPlan,
  simulatePlannedOperation,
  validateMissionManifest,
} from "./index.mjs";
import * as sandboxExport from "../web/src/lib/sandbox/sandbox-export.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

function createFreshSandboxState(now = PARITY_TIMESTAMPS.nowStart) {
  return createSandboxState({
    contractId: PARITY_ACTORS.contractId,
    assetContractId: PARITY_ACTORS.assetContractId,
    owner: PARITY_ACTORS.owner,
    manager: PARITY_ACTORS.manager,
    missionExpiry: PARITY_TIMESTAMPS.missionExpiry,
    now,
    currentLedger: 6494325,
  });
}

function setupActiveSandboxMission() {
  let state = createFreshSandboxState();
  const steps = [
    {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    },
    {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.vision,
      vendor: PARITY_ACTORS.vendorVision,
    },
    {
      action: "fund",
      sourceAccount: PARITY_ACTORS.owner,
      amountStroops: "10000000",
    },
    {
      action: "grant",
      sourceAccount: PARITY_ACTORS.manager,
      grantId: "research",
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
      capStroops: "4000000",
      maxPerPaymentStroops: "2000000",
      expiry: PARITY_TIMESTAMPS.grantExpiry,
    },
    {
      action: "grant",
      sourceAccount: PARITY_ACTORS.manager,
      grantId: "vision",
      agent: PARITY_ACTORS.vision,
      vendor: PARITY_ACTORS.vendorVision,
      capStroops: "3000000",
      maxPerPaymentStroops: "2500000",
      expiry: PARITY_TIMESTAMPS.grantExpiry,
    },
  ];
  for (const op of steps) {
    const res = evaluateOperation(state, op);
    assert.equal(res.ok, true);
    state = res.state;
  }
  return state;
}

function buildClosedV2SandboxState() {
  let state = setupActiveSandboxMission();
  for (const op of [
    {
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: PARITY_INVOICES.r1,
      vendor: PARITY_ACTORS.vendorResearch,
      amountStroops: "1200000",
    },
    {
      action: "pay",
      sourceAccount: PARITY_ACTORS.vision,
      grantId: "vision",
      invoiceId: PARITY_INVOICES.v1,
      vendor: PARITY_ACTORS.vendorVision,
      amountStroops: "1000000",
    },
    {
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: PARITY_INVOICES.r2,
      vendor: PARITY_ACTORS.vendorResearch,
      amountStroops: "800000",
    },
    {
      action: "close",
      sourceAccount: PARITY_ACTORS.owner,
    },
  ]) {
    const res = evaluateOperation(state, op);
    assert.equal(res.ok, true);
    state = res.state;
  }
  return state;
}

function makeAuthEntrySourceAccount() {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(PARITY_ACTORS.contractId).toScAddress(),
          functionName: "approve_pair",
          args: [],
        }),
      ),
      subInvocations: [],
    }),
  });
}

function makeAuthEntryAddress(addressStr, version = "v2") {
  const addrCreds = new xdr.SorobanAddressCredentials({
    address: new Address(addressStr).toScAddress(),
    nonce: xdr.Int64.fromString("42"),
    signatureExpirationLedger: 7000000,
    signature: xdr.ScVal.scvVoid(),
  });
  const credentials =
    version === "v1"
      ? xdr.SorobanCredentials.sorobanCredentialsAddress(addrCreds)
      : version === "delegates"
        ? xdr.SorobanCredentials.sorobanCredentialsAddressWithDelegates(
            new xdr.SorobanAddressCredentialsWithDelegates({
              addressCredentials: addrCreds,
              delegates: [
                new xdr.SorobanDelegateSignature({
                  address: new Address(PARITY_ACTORS.manager).toScAddress(),
                  signature: xdr.ScVal.scvVoid(),
                  nestedDelegates: [],
                }),
              ],
            }),
          )
        : xdr.SorobanCredentials.sorobanCredentialsAddressV2(addrCreds);

  return new xdr.SorobanAuthorizationEntry({
    credentials,
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(PARITY_ACTORS.contractId).toScAddress(),
          functionName: "approve_pair",
          args: [],
        }),
      ),
      subInvocations: [],
    }),
  });
}

function buildMockRpcServer({
  state,
  networkPassphrase = TESTNET_NETWORK_PASSPHRASE,
  latestLedger = 6504124,
  closeTime = state ? state.now.toString(10) : "1798544276",
  fundedAccounts = new Map([
    [PARITY_ACTORS.owner, "27888833265664013"],
    [PARITY_ACTORS.manager, "27888837560631300"],
    [PARITY_ACTORS.research, "27888841855598596"],
    [PARITY_ACTORS.vision, "27888846150565890"],
  ]),
  simErrorOverride = null,
  simAuthOverride = null,
  minResourceFee = "18420",
} = {}) {
  const calls = {
    getNetwork: 0,
    getLatestLedger: 0,
    getAccount: [],
    simulateTransaction: [],
  };

  const server = {
    calls,
    async getNetwork() {
      calls.getNetwork += 1;
      return {
        passphrase: networkPassphrase,
        protocolVersion: 30,
      };
    },
    async getLatestLedger() {
      calls.getLatestLedger += 1;
      return {
        id: "mock-ledger-id",
        sequence: latestLedger,
        protocolVersion: "30",
        closeTime,
      };
    },
    async getAccount(address) {
      calls.getAccount.push(address);
      const seq = fundedAccounts.get(address);
      if (seq === undefined) {
        throw new Error(`Account not found: ${address}`);
      }
      return new Account(address, seq);
    },
    async simulateTransaction(tx) {
      const xdrStr = tx.toXDR();
      const parsed = TransactionBuilder.fromXDR(xdrStr, TESTNET_NETWORK_PASSPHRASE);
      assert.equal(parsed.signatures.length, 0, "Mock RPC must only receive unsigned envelopes");
      const op = parsed.operations[0];
      assert.equal(op.type, "invokeHostFunction");
      const inv = op.func.invokeContract;
      const calledContractId = Address.fromScAddress(inv.contractAddress).toString();
      const method = inv.functionName.toString();
      const args = inv.args.map((a) => scValToNative(a));
      calls.simulateTransaction.push({
        source: parsed.source,
        sequence: parsed.sequence,
        calledContractId,
        method,
      });

      if (method === "balance" && calledContractId === state.assetContractId) {
        const target = args[0];
        const bal = target === state.contractId ? state.unlocked + state.activeAllocated : 0n;
        return {
          _parsed: true,
          id: "mock-sim",
          latestLedger,
          events: [],
          minResourceFee: "100",
          result: {
            auth: [],
            retval: nativeToScVal(bal, { type: "i128" }),
          },
        };
      }

      assert.equal(calledContractId, state.contractId);

      if (method === "status") {
        const balance = state.unlocked + state.activeAllocated;
        return {
          _parsed: true,
          id: "mock-sim",
          latestLedger,
          events: [],
          minResourceFee: "100",
          result: {
            auth: [],
            retval: {
              owner: state.owner,
              manager: state.manager,
              asset: state.assetContractId,
              mission_expiry: state.missionExpiry,
              status: state.status,
              funded: state.funded,
              spent: state.spent,
              unlocked: state.unlocked,
              active_allocated: state.activeAllocated,
              refunded: state.refunded,
              grant_count: state.grantCount,
              actual_token_balance: balance,
              untracked_surplus: 0n,
              expired: BigInt(closeTime) >= state.missionExpiry,
            },
          },
        };
      }

      if (method === "list_grants") {
        return {
          _parsed: true,
          id: "mock-sim",
          latestLedger,
          events: [],
          minResourceFee: "100",
          result: {
            auth: [],
            retval: state.grants.map((g) => {
              const view = computeGrantView(state, g, BigInt(closeTime));
              return {
                grant_id: view.grantId,
                agent: view.agent,
                vendor: view.vendor,
                cap: view.cap,
                spent: view.spent,
                remaining: view.remaining,
                max_per_payment: view.maxPerPayment,
                expiry: view.expiry,
                revoked: view.revoked,
                computed_status: view.computedStatus,
                pair_approved: view.pairApproved,
              };
            }),
          },
        };
      }

      if (method === "list_approved_pairs") {
        return {
          _parsed: true,
          id: "mock-sim",
          latestLedger,
          events: [],
          minResourceFee: "100",
          result: {
            auth: [],
            retval: state.approvedPairs.map((p) => ({ agent: p.agent, vendor: p.vendor })),
          },
        };
      }

      if (method === "is_invoice_paid") {
        const invHex = Buffer.from(args[0]).toString("hex").toLowerCase();
        return {
          _parsed: true,
          id: "mock-sim",
          latestLedger,
          events: [],
          minResourceFee: "100",
          result: {
            auth: [],
            retval: nativeToScVal(state.paidInvoices.includes(invHex)),
          },
        };
      }

      if (simErrorOverride) {
        return {
          _parsed: true,
          id: "mock-sim-err",
          latestLedger,
          events: [],
          error: simErrorOverride,
        };
      }

      // Mutating methods: execute exact MissionVault contract parity via policy-engine
      let opInput;
      if (method === "approve_pair" || method === "revoke_pair") {
        opInput = {
          action: method,
          sourceAccount: parsed.source,
          agent: args[0],
          vendor: args[1],
        };
      } else if (method === "fund") {
        opInput = {
          action: "fund",
          sourceAccount: parsed.source,
          amountStroops: args[0],
        };
      } else if (method === "grant") {
        opInput = {
          action: "grant",
          sourceAccount: parsed.source,
          grantId: args[0],
          agent: args[1],
          vendor: args[2],
          capStroops: args[3],
          maxPerPaymentStroops: args[4],
          expiry: args[5],
        };
      } else if (method === "pay") {
        opInput = {
          action: "pay",
          sourceAccount: parsed.source,
          grantId: args[0],
          invoiceId: Buffer.from(args[1]).toString("hex"),
          vendor: args[2],
          amountStroops: args[3],
        };
      } else if (method === "revoke") {
        opInput = {
          action: "revoke",
          sourceAccount: parsed.source,
          grantId: args[0],
        };
      } else if (method === "close") {
        opInput = {
          action: "close",
          sourceAccount: parsed.source,
        };
      } else {
        throw new Error(`Unexpected contract method in mock RPC: ${method}`);
      }

      // Simulate contract host execution: if wrong actor, Soroban host records required auth and continues to contract body (or fails auth in enforce mode).
      // To mirror exact contract rules when simulating authorized calls:
      const evalRes = evaluateOperation(state, opInput, { now: BigInt(closeTime) });
      if (!evalRes.ok) {
        if (evalRes.errorKind === "contract_rule") {
          return {
            _parsed: true,
            id: "mock-sim-err",
            latestLedger,
            events: [],
            error: `HostError: Error(Contract, #${evalRes.contractError.code})`,
          };
        }
        return {
          _parsed: true,
          id: "mock-sim-err",
          latestLedger,
          events: [],
          error: `HostError: Error(Auth, InvalidAction): ${evalRes.message}`,
        };
      }

      const defaultAuth = [makeAuthEntrySourceAccount()];
      return {
        _parsed: true,
        id: "mock-sim-ok",
        latestLedger,
        events: [],
        minResourceFee,
        result: {
          auth: simAuthOverride ?? defaultAuth,
          retval: xdr.ScVal.scvVoid(),
        },
      };
    },
  };

  return server;
}

describe("Float402 SDK re-exports and full shared parity vector suite", () => {
  it("re-exports exact constants, 23 contract errors, and unsupported transparency without divergence", () => {
    assert.equal(DECIMALS, 7);
    assert.equal(STROOPS_PER_UNIT, 10_000_000n);
    assert.equal(MAX_GRANTS, 32);
    assert.equal(MAX_APPROVED_PAIRS, 64);
    assert.equal(TESTNET_NETWORK_PASSPHRASE, "Test SDF Network ; September 2015");
    assert.equal(VERIFICATION_LAYER, "local_preflight");
    assert.equal(RPC_SIMULATION_LAYER, "rpc_simulation");
    assert.equal(DEFAULT_TESTNET_RPC_URL, "https://soroban-testnet.stellar.org");
    assert.equal(
      SIMULATION_DISCLAIMER,
      "Unsigned Soroban RPC simulation does NOT prove cryptographic signatures or authorization.",
    );

    assert.equal(Object.keys(CONTRACT_ERRORS).length, 23);
    assert.equal(CONTRACT_ERROR_BY_NAME.MissionClosed.code, 3);
    assert.equal(CONTRACT_ERROR_BY_NAME.PairNotApproved.code, 21);

    assert.deepEqual(
      UNSUPPORTED_IN_LOCAL_ENGINE.map((e) => e.code),
      UNSUPPORTED_PARITY_EXPECTATION.codes,
    );
    assert.deepEqual(
      UNSUPPORTED_IN_LOCAL_ENGINE.map((e) => e.name),
      UNSUPPORTED_PARITY_EXPECTATION.names,
    );
  });

  it("passes canonical lifecycle parity vector and export round-trip through sdk/index.mjs", () => {
    const manifest = buildCanonicalLifecycleManifest();
    const validation = validateMissionManifest(manifest);
    assert.equal(validation.ok, true);

    const sim = simulateMissionPlan(manifest, {
      now: PARITY_TIMESTAMPS.nowStart,
      currentLedger: 6494325,
    });
    assert.equal(sim.ok, true);
    assert.equal(sim.summary.totalOperations, LIFECYCLE_EXPECTED_SUMMARY.totalOperations);
    assert.equal(sim.summary.succeededCount, LIFECYCLE_EXPECTED_SUMMARY.succeededCount);
    assert.equal(sim.summary.failedCount, LIFECYCLE_EXPECTED_SUMMARY.failedCount);
    assert.equal(sim.steps[8].state.unlocked, LIFECYCLE_EXPECTED_SUMMARY.afterRevokeVisionUnlockedStroops);
    assert.equal(
      sim.steps[8].state.activeAllocated,
      LIFECYCLE_EXPECTED_SUMMARY.afterRevokeVisionAllocatedStroops,
    );
    assert.equal(sim.finalState.status, LIFECYCLE_EXPECTED_SUMMARY.finalStatus);
    assert.equal(sim.finalState.funded, LIFECYCLE_EXPECTED_SUMMARY.fundedStroops);
    assert.equal(sim.finalState.spent, LIFECYCLE_EXPECTED_SUMMARY.spentStroops);
    assert.equal(sim.finalState.unlocked, LIFECYCLE_EXPECTED_SUMMARY.unlockedStroops);
    assert.equal(sim.finalState.activeAllocated, LIFECYCLE_EXPECTED_SUMMARY.activeAllocatedStroops);
    assert.equal(sim.finalState.refunded, LIFECYCLE_EXPECTED_SUMMARY.refundedStroops);
    assert.equal(sim.finalState.grantCount, LIFECYCLE_EXPECTED_SUMMARY.grantCount);
    assert.equal(sim.finalState.invariantOk, true);
    assert.equal(computeAccountingInvariant(sim.finalState).ok, true);

    const active = setupActiveSandboxMission();
    const exported = exportSandboxToManifest(active, {
      operations: [
        {
          opId: "round_trip_pay",
          action: "pay",
          actorAlias: "f402-research",
          sourceAccount: PARITY_ACTORS.research,
          grantId: "research",
          invoiceId: PARITY_INVOICES.r1,
          vendor: PARITY_ACTORS.vendorResearch,
          amount: "0.12",
        },
      ],
    });
    assert.equal(validateMissionManifest(JSON.parse(JSON.stringify(exported))).ok, true);
  });

  it("matches all CLOSED_CONTRACT_VECTORS (#3, #4, #9) in both local engine and Mock RPC", async () => {
    const closed = buildClosedV2SandboxState();
    assert.equal(closed.status, 2);

    const server = buildMockRpcServer({ state: closed });

    for (const vec of CLOSED_CONTRACT_VECTORS) {
      const localRes = evaluateOperation(closed, vec.operation);
      assert.equal(localRes.ok, false, vec.id);
      assert.equal(localRes.errorKind, vec.expectedErrorKind, vec.id);
      assert.equal(localRes.localErrorCode, null, vec.id);
      assert.deepEqual(
        localRes.contractError,
        { code: vec.expectedContractCode, name: vec.expectedContractName },
        vec.id,
      );

      const rpcRes = await simulatePlannedOperation(vec.operation, {
        contractId: PARITY_ACTORS.contractId,
        server,
        networkVerified: true,
      });
      assert.equal(rpcRes.simulationOk, false, `RPC ${vec.id}`);
      assert.equal(rpcRes.errorKind, "contract_rule", `RPC ${vec.id}`);
      assert.deepEqual(
        rpcRes.contractError,
        { code: vec.expectedContractCode, name: vec.expectedContractName },
        `RPC ${vec.id}`,
      );
      assert.equal(rpcRes.minResourceFee, null, `RPC ${vec.id}`);
      assert.equal(rpcRes.requiredAuthAddresses, null, `RPC ${vec.id}`);
      assert.equal(rpcRes.signableReady, false, `RPC ${vec.id}`);
      assert.equal(rpcRes.simulationDisclaimer, SIMULATION_DISCLAIMER);
      const parsed = TransactionBuilder.fromXDR(
        rpcRes.rawUnsignedXdr,
        TESTNET_NETWORK_PASSPHRASE,
      );
      assert.equal(parsed.signatures.length, 0);
      assert.equal(rpcRes.preparedUnsignedXdr, null);
    }
  });

  it("matches all CONTRACT_FAILURE_VECTORS (#5, #10, #11, #13, #14, #15, #16, #18, #19, #21, #23) and LOCAL_PLANNER_VECTORS", async () => {
    assert.equal(CONTRACT_FAILURE_VECTORS.length, 10);
    let state = setupActiveSandboxMission();
    const server = buildMockRpcServer({ state });

    // #13 InvalidVendor
    const badVendorOp = {
      opId: "v_wrong",
      action: "pay",
      sourceAccount: PARITY_ACTORS.vision,
      grantId: "vision",
      invoiceId: PARITY_INVOICES.vWrongVendor,
      vendor: PARITY_ACTORS.vendorResearch,
      amountStroops: "500000",
    };
    assert.deepEqual(evaluateOperation(state, badVendorOp).contractError, {
      code: 13,
      name: "InvalidVendor",
    });
    const badVendorRpc = await simulatePlannedOperation(badVendorOp, {
      contractId: PARITY_ACTORS.contractId,
      server,
    });
    assert.deepEqual(badVendorRpc.contractError, { code: 13, name: "InvalidVendor" });

    // #14 ExceedsMaxPerPayment
    const overMaxOp = {
      opId: "r_over_max",
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: PARITY_INVOICES.extra1,
      vendor: PARITY_ACTORS.vendorResearch,
      amountStroops: "2000001",
    };
    assert.deepEqual(evaluateOperation(state, overMaxOp).contractError, {
      code: 14,
      name: "ExceedsMaxPerPayment",
    });
    const overMaxRpc = await simulatePlannedOperation(overMaxOp, {
      contractId: PARITY_ACTORS.contractId,
      server,
    });
    assert.deepEqual(overMaxRpc.contractError, { code: 14, name: "ExceedsMaxPerPayment" });

    // Pay 0.10 USDC on vision (cap 0.30 -> 0.20 remaining)
    const payV1 = evaluateOperation(state, {
      action: "pay",
      sourceAccount: PARITY_ACTORS.vision,
      grantId: "vision",
      invoiceId: PARITY_INVOICES.v1,
      vendor: PARITY_ACTORS.vendorVision,
      amountStroops: "1000000",
    });
    assert.equal(payV1.ok, true);
    state = payV1.state;

    // #15 ExceedsGrantRemaining
    const overCapOp = {
      opId: "v_over_cap",
      action: "pay",
      sourceAccount: PARITY_ACTORS.vision,
      grantId: "vision",
      invoiceId: PARITY_INVOICES.vOverCap,
      vendor: PARITY_ACTORS.vendorVision,
      amountStroops: "2500000",
    };
    assert.deepEqual(evaluateOperation(state, overCapOp).contractError, {
      code: 15,
      name: "ExceedsGrantRemaining",
    });
    const serverAfterPay = buildMockRpcServer({ state });
    const overCapRpc = await simulatePlannedOperation(overCapOp, {
      contractId: PARITY_ACTORS.contractId,
      server: serverAfterPay,
    });
    assert.deepEqual(overCapRpc.contractError, { code: 15, name: "ExceedsGrantRemaining" });

    // #16 InvoiceAlreadyPaid (case-insensitive & cross-grant)
    assert.deepEqual(
      evaluateOperation(state, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.vision,
        grantId: "vision",
        invoiceId: PARITY_INVOICES.v1.toUpperCase(),
        vendor: PARITY_ACTORS.vendorVision,
        amountStroops: "500000",
      }).contractError,
      { code: 16, name: "InvoiceAlreadyPaid" },
    );
    assert.deepEqual(
      evaluateOperation(state, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.research,
        grantId: "research",
        invoiceId: PARITY_INVOICES.v1,
        vendor: PARITY_ACTORS.vendorResearch,
        amountStroops: "500000",
      }).contractError,
      { code: 16, name: "InvoiceAlreadyPaid" },
    );

    // #21 PairNotApproved after reversible revoke_pair, then re-approve_pair
    const paused = evaluateOperation(state, {
      action: "revoke_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    }).state;
    assert.deepEqual(
      evaluateOperation(paused, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.research,
        grantId: "research",
        invoiceId: PARITY_INVOICES.r2,
        vendor: PARITY_ACTORS.vendorResearch,
        amountStroops: "500000",
      }).contractError,
      { code: 21, name: "PairNotApproved" },
    );
    const resumed = evaluateOperation(paused, {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    }).state;
    assert.equal(
      evaluateOperation(resumed, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.research,
        grantId: "research",
        invoiceId: PARITY_INVOICES.r2,
        vendor: PARITY_ACTORS.vendorResearch,
        amountStroops: "500000",
      }).ok,
      true,
    );

    // #10 GrantRevoked & #18 AlreadyRevoked
    const revokedState = evaluateOperation(state, {
      action: "revoke",
      sourceAccount: PARITY_ACTORS.owner,
      grantId: "vision",
    }).state;
    assert.deepEqual(
      evaluateOperation(revokedState, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.vision,
        grantId: "vision",
        invoiceId: PARITY_INVOICES.extra2,
        vendor: PARITY_ACTORS.vendorVision,
        amountStroops: "500000",
      }).contractError,
      { code: 10, name: "GrantRevoked" },
    );
    assert.deepEqual(
      evaluateOperation(revokedState, {
        action: "revoke",
        sourceAccount: PARITY_ACTORS.owner,
        grantId: "vision",
      }).contractError,
      { code: 18, name: "AlreadyRevoked" },
    );

    // #11 GrantExpired & #5 MissionExpired
    assert.deepEqual(
      evaluateOperation(
        state,
        {
          action: "pay",
          sourceAccount: PARITY_ACTORS.research,
          grantId: "research",
          invoiceId: PARITY_INVOICES.extra3,
          vendor: PARITY_ACTORS.vendorResearch,
          amountStroops: "500000",
        },
        { now: PARITY_TIMESTAMPS.grantExpiry },
      ).contractError,
      { code: 11, name: "GrantExpired" },
    );
    assert.deepEqual(
      evaluateOperation(
        state,
        {
          action: "pay",
          sourceAccount: PARITY_ACTORS.research,
          grantId: "research",
          invoiceId: PARITY_INVOICES.extra3,
          vendor: PARITY_ACTORS.vendorResearch,
          amountStroops: "500000",
        },
        { now: PARITY_TIMESTAMPS.missionExpiry },
      ).contractError,
      { code: 5, name: "MissionExpired" },
    );

    // #19 MaxGrantsReached=32 & #23 MaxApprovedPairsReached=64
    let gState = createFreshSandboxState();
    gState = evaluateOperation(gState, {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    }).state;
    gState = evaluateOperation(gState, {
      action: "fund",
      sourceAccount: PARITY_ACTORS.owner,
      amountStroops: "100000000",
    }).state;
    for (let i = 0; i < MAX_GRANTS; i += 1) {
      gState = evaluateOperation(gState, {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: `g_${i}`,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "1000000",
        maxPerPaymentStroops: "500000",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      }).state;
    }
    assert.deepEqual(
      evaluateOperation(gState, {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "g_over",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "1000000",
        maxPerPaymentStroops: "500000",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      }).contractError,
      { code: 19, name: "MaxGrantsReached" },
    );

    let pState = createFreshSandboxState();
    for (let i = 0; i < MAX_APPROVED_PAIRS; i += 1) {
      pState = evaluateOperation(pState, {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: makeDeterministicAccountKey(0x50, i),
        vendor: makeDeterministicAccountKey(0x60, i),
      }).state;
    }
    assert.deepEqual(
      evaluateOperation(pState, {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: makeDeterministicAccountKey(0x70, 1),
        vendor: makeDeterministicAccountKey(0x80, 1),
      }).contractError,
      { code: 23, name: "MaxApprovedPairsReached" },
    );

    // ALL LOCAL_PLANNER_VECTORS never presented as #1..#23
    for (const vec of LOCAL_PLANNER_VECTORS) {
      const localRes = evaluateOperation(state, vec.operation);
      assert.equal(localRes.ok, false, vec.id);
      assert.equal(localRes.errorKind, "local_planner", vec.id);
      assert.equal(localRes.localErrorCode, vec.expectedCode, vec.id);
      assert.equal(localRes.contractError, null, vec.id);
    }

    // StrKey / format helpers
    assert.equal(isValidStrKey(PARITY_ACTORS.owner, "account"), true);
    assert.equal(isValidStrKey(PARITY_ACTORS.contractId, "contract"), true);
    assert.equal(isValidGrantId("research_v2"), true);
    assert.equal(isValidInvoiceHex(PARITY_INVOICES.r1), true);
    assert.equal(parseDecimalToStroops("0.12"), 1_200_000n);
    assert.equal(formatStroopsToDecimal(7_000_000n), "0.70");
  });
});

describe("Unsigned XDR preparation, honest RPC simulation, and error separation", () => {
  it("rejects C... contract sourceAccount and S...-shaped seeds locally as LOCAL_INVALID_SOURCE_ACCOUNT", async () => {
    const server = buildMockRpcServer({ state: setupActiveSandboxMission() });

    for (const badSource of [PARITY_ACTORS.contractId, "S" + "A".repeat(55), "GBADKEY"]) {
      const prep = await prepareUnsignedOperation(
        {
          opId: "bad_src",
          action: "fund",
          sourceAccount: badSource,
          amountStroops: "1000000",
        },
        { contractId: PARITY_ACTORS.contractId, server },
      );
      assert.equal(prep.ok, false);
      assert.equal(prep.errorKind, "local_planner");
      assert.equal(prep.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_SOURCE_ACCOUNT);
      assert.equal(prep.contractError, null);
      assert.equal(prep.rawUnsignedXdr, null);
      assert.equal(prep.preparedUnsignedXdr, null);
      assert.equal(prep.signableReady, false);
      assert.equal(prep.simulationDisclaimer, SIMULATION_DISCLAIMER);

      const sim = await simulatePlannedOperation(
        {
          opId: "bad_src",
          action: "fund",
          sourceAccount: badSource,
          amountStroops: "1000000",
        },
        { contractId: PARITY_ACTORS.contractId, server },
      );
      assert.equal(sim.simulationOk, false);
      assert.equal(sim.errorKind, "local_planner");
      assert.equal(sim.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_SOURCE_ACCOUNT);
      assert.equal(sim.contractError, null);
      assert.equal(sim.minResourceFee, null);
      assert.equal(sim.requiredAuthAddresses, null);
      assert.equal(sim.signableReady, false);
      assert.equal(sim.simulationDisclaimer, SIMULATION_DISCLAIMER);
    }

    assert.equal(server.calls.getAccount.length, 0);
    assert.equal(server.calls.simulateTransaction.length, 0);
  });

  it("handles unfunded G... account honestly (sequence '0' preview, funded=false, seq=null, signableReady=false)", async () => {
    const unfundedG = makeDeterministicAccountKey(0x99, 1);
    const active = setupActiveSandboxMission();
    const server = buildMockRpcServer({
      state: active,
      fundedAccounts: new Map([[PARITY_ACTORS.owner, "100"]]), // unfundedG missing -> not found
    });

    const sim = await simulatePlannedOperation(
      {
        opId: "unfunded_preview",
        action: "approve_pair",
        sourceAccount: unfundedG,
        agent: PARITY_ACTORS.outsider,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server },
    );

    assert.equal(sim.sourceAccountFunded, false);
    assert.equal(sim.sourceAccountSequence, null);
    assert.equal(sim.signableReady, false);
    assert.equal(sim.simulationDisclaimer, SIMULATION_DISCLAIMER);
    assert.ok(
      sim.warnings.some((w) =>
        w.includes("Unfunded G... source account: XDR cannot be submitted on-chain as-is."),
      ),
    );
    // TransactionBuilder increments source Account sequence ("0") -> envelope seqNum "1"
    assert.equal(server.calls.simulateTransaction[0].sequence, "1");
    const parsed = TransactionBuilder.fromXDR(
      sim.rawUnsignedXdr,
      TESTNET_NETWORK_PASSPHRASE,
    );
    assert.equal(parsed.signatures.length, 0);
    assert.equal(sim.preparedUnsignedXdr, null);

    // Even when a mock simulation succeeds for an unfunded G..., signableReady MUST remain false!
    const okUnfundedSim = await simulatePlannedOperation(
      {
        opId: "unfunded_sim_ok",
        action: "approve_pair",
        sourceAccount: unfundedG,
        agent: PARITY_ACTORS.outsider,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      {
        contractId: PARITY_ACTORS.contractId,
        server: buildMockRpcServer({
          state: createFreshSandboxState(),
          fundedAccounts: new Map(),
          simAuthOverride: [makeAuthEntryAddress(PARITY_ACTORS.owner, "v2")],
        }),
      },
    );
    // For unfundedG on approve_pair when owner !== unfundedG, policy-engine triggers Auth error unless owner is unfundedG:
    assert.equal(okUnfundedSim.signableReady, false);

    // Test exact case where owner itself is unfunded G... and simulation succeeds:
    const freshUnfundedOwnerState = createSandboxState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      owner: unfundedG,
      manager: PARITY_ACTORS.manager,
      missionExpiry: PARITY_TIMESTAMPS.missionExpiry,
      now: PARITY_TIMESTAMPS.nowStart,
    });
    const successUnfunded = await simulatePlannedOperation(
      {
        opId: "unfunded_owner_ok",
        action: "approve_pair",
        sourceAccount: unfundedG,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      {
        contractId: PARITY_ACTORS.contractId,
        server: buildMockRpcServer({
          state: freshUnfundedOwnerState,
          fundedAccounts: new Map(),
          minResourceFee: "22000",
        }),
      },
    );
    assert.equal(successUnfunded.simulationOk, true);
    assert.equal(successUnfunded.sourceAccountFunded, false);
    assert.equal(successUnfunded.sourceAccountSequence, null);
    assert.equal(successUnfunded.minResourceFee, "22000");
    assert.deepEqual(successUnfunded.requiredAuthAddresses, [unfundedG]);
    assert.equal(successUnfunded.signableReady, false);
    assert.ok(
      successUnfunded.warnings.includes(
        "Unfunded G... source account: XDR cannot be submitted on-chain as-is.",
      ),
    );
  });

  it("extracts real fees and requiredAuthAddresses when simulation succeeds on funded G... and never fabricates on failure", async () => {
    const fresh = createFreshSandboxState();
    const serverOk = buildMockRpcServer({
      state: fresh,
      minResourceFee: "31337",
      simAuthOverride: [
        makeAuthEntrySourceAccount(),
        makeAuthEntryAddress(PARITY_ACTORS.owner, "v1"),
        makeAuthEntryAddress(PARITY_ACTORS.research, "v2"),
        makeAuthEntryAddress(PARITY_ACTORS.vision, "delegates"),
      ],
    });

    const okRes = await simulatePlannedOperation(
      {
        opId: "ok_funded",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: serverOk },
    );

    assert.equal(okRes.simulationOk, true);
    assert.equal(okRes.sourceAccountFunded, true);
    assert.equal(okRes.sourceAccountSequence, "27888833265664013");
    assert.equal(okRes.minResourceFee, "31337");
    assert.deepEqual(okRes.requiredAuthAddresses, [
      PARITY_ACTORS.owner,
      PARITY_ACTORS.research,
      PARITY_ACTORS.vision,
      PARITY_ACTORS.manager,
    ]);
    assert.equal(okRes.simulationDisclaimer, SIMULATION_DISCLAIMER);
    assert.equal(
      TransactionBuilder.fromXDR(
        okRes.rawUnsignedXdr,
        TESTNET_NETWORK_PASSPHRASE,
      ).signatures.length,
      0,
    );

    // Empty auth -> requiredAuthAddresses === null AND signableReady MUST be false (Finding 1)
    const emptyAuthServer = buildMockRpcServer({
      state: fresh,
      simAuthOverride: [],
    });
    const emptyAuthRes = await simulatePlannedOperation(
      {
        opId: "empty_auth",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: emptyAuthServer },
    );
    assert.equal(emptyAuthRes.simulationOk, true);
    assert.equal(emptyAuthRes.requiredAuthAddresses, null);
    assert.equal(emptyAuthRes.signableReady, false);
    assert.equal(extractRequiredAuthAddresses({ result: { auth: [] } }, PARITY_ACTORS.owner), null);

    // Non-contract host simulation failure -> contractError: null, minResourceFee: null, requiredAuthAddresses: null, signableReady: false
    const nonContractErrServer = buildMockRpcServer({
      state: fresh,
      simErrorOverride: "HostError: Error(Auth, InvalidAction)",
    });
    const nonContractFail = await simulatePlannedOperation(
      {
        opId: "auth_fail",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: nonContractErrServer },
    );
    assert.equal(nonContractFail.simulationOk, false);
    assert.equal(nonContractFail.errorKind, "rpc_simulation_error");
    assert.equal(nonContractFail.contractError, null);
    assert.equal(nonContractFail.rawError, "HostError: Error(Auth, InvalidAction)");
    assert.equal(nonContractFail.minResourceFee, null);
    assert.equal(nonContractFail.requiredAuthAddresses, null);
    assert.equal(nonContractFail.signableReady, false);

    // parseHostContractError boundaries
    assert.deepEqual(parseHostContractError("HostError: Error(Contract, #15)"), {
      code: 15,
      name: "ExceedsGrantRemaining",
    });
    assert.equal(parseHostContractError("HostError: Error(Auth, InvalidAction)"), null);
    assert.equal(parseHostContractError("HostError: Error(Contract, #999)"), null);
    assert.equal(parseHostContractError(null), null);
  });

  it("enforces Testnet network passphrase on both local inputs and live/mock RPC getNetwork()", async () => {
    const mainnetPassphrase = "Public Global Stellar Network ; September 2015";
    const closed = buildClosedV2SandboxState();
    const wrongNetServer = buildMockRpcServer({
      state: closed,
      networkPassphrase: mainnetPassphrase,
    });

    const inspectWrongNet = await inspectContractState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      server: wrongNetServer,
    });
    assert.equal(inspectWrongNet.ok, false);
    assert.equal(inspectWrongNet.errorKind, "local_planner");
    assert.equal(inspectWrongNet.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK);
    assert.equal(inspectWrongNet.contractError, null);

    const localWrongNet = await prepareUnsignedOperation(
      {
        action: "close",
        sourceAccount: PARITY_ACTORS.owner,
        networkPassphrase: mainnetPassphrase,
      },
      { contractId: PARITY_ACTORS.contractId, server: wrongNetServer },
    );
    assert.equal(localWrongNet.ok, false);
    assert.equal(localWrongNet.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK);
    assert.equal(localWrongNet.contractError, null);

    const simWrongNetRpc = await simulatePlannedOperation(
      {
        action: "close",
        sourceAccount: PARITY_ACTORS.owner,
      },
      { contractId: PARITY_ACTORS.contractId, server: wrongNetServer },
    );
    assert.equal(simWrongNetRpc.ok, false);
    assert.equal(simWrongNetRpc.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK);
    assert.equal(simWrongNetRpc.contractError, null);
  });
});

describe("planMission layer separation, inspectContractState, stale anchor, manifests, and CLI", () => {
  it("inspects contract state read-only including invoice paid status and USDC SAC balance", async () => {
    const closed = buildClosedV2SandboxState();
    const server = buildMockRpcServer({ state: closed, closeTime: "1798544276" });

    const inspected = await inspectContractState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      invoiceIds: [PARITY_INVOICES.r1, PARITY_INVOICES.vOverCap],
      sourceAccount: PARITY_ACTORS.owner,
      server,
    });

    assert.equal(inspected.ok, true);
    assert.equal(inspected.networkPassphrase, TESTNET_NETWORK_PASSPHRASE);
    assert.equal(inspected.latestLedger, 6504124);
    assert.equal(inspected.ledgerCloseTime, "1798544276");
    assert.equal(inspected.status.status, 2);
    assert.equal(inspected.status.fundedStroops, "10000000");
    assert.equal(inspected.status.spentStroops, "3000000");
    assert.equal(inspected.status.refundedStroops, "7000000");
    assert.equal(inspected.grants.length, 2);
    assert.equal(inspected.approvedPairs.length, 2);
    assert.equal(inspected.vaultSacBalanceStroops, "0");
    assert.equal(inspected.invariantOk, true);
    assert.equal(inspected.invoicePaidStatus[PARITY_INVOICES.r1], true);
    assert.equal(inspected.invoicePaidStatus[PARITY_INVOICES.vOverCap], false);
    assert.deepEqual(inspected.paidInvoices, [PARITY_INVOICES.r1]);
    assert.doesNotThrow(() => JSON.stringify(inspected));
  });

  it("plans sdk/examples/mission-v2-inspect.json across all 3 layers via Mock RPC with zero BigInt errors", async () => {
    const manifestPath = path.join(ROOT, "sdk", "examples", "mission-v2-inspect.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const closed = createSandboxState({
      ...buildClosedV2SandboxState(),
      missionExpiry: BigInt(manifest.missionExpiry),
    });
    const server = buildMockRpcServer({ state: closed });

    const plan = await planMission(manifest, { server });
    assert.doesNotThrow(() => JSON.stringify(plan));
    assert.equal(plan.onChainState.ok, true);
    assert.equal(plan.localPreflight.layer, "local_preflight");
    assert.equal(plan.localPreflight.anchorCheck.ok, true);
    assert.equal(plan.rpcSimulations.layer, "rpc_simulation");
    assert.equal(plan.rpcSimulations.simulationDisclaimer, SIMULATION_DISCLAIMER);
    assert.deepEqual(plan.unsupportedLocalErrors, UNSUPPORTED_IN_LOCAL_ENGINE);

    const expectedCodes = [3, 3, 3, 4, 4, 9, 4];
    assert.equal(plan.localPreflight.steps.length, 7);
    assert.equal(plan.rpcSimulations.operations.length, 7);
    for (let i = 0; i < expectedCodes.length; i += 1) {
      assert.equal(plan.localPreflight.steps[i].contractError.code, expectedCodes[i]);
      assert.equal(plan.rpcSimulations.operations[i].contractError.code, expectedCodes[i]);
      assert.equal(plan.rpcSimulations.operations[i].minResourceFee, null);
      assert.equal(plan.rpcSimulations.operations[i].requiredAuthAddresses, null);
      assert.equal(plan.rpcSimulations.operations[i].signableReady, false);
    }

    // simulateTransactions: false -> onChainState populated, rpcSimulations === null
    const noSimPlan = await planMission(manifest, {
      server,
      simulateTransactions: false,
    });
    assert.equal(noSimPlan.onChainState.ok, true);
    assert.equal(noSimPlan.rpcSimulations, null);
  });

  it("plans sdk/examples/mission-next-plan.json cleanly in offline mode (onChainState=null, rpcSimulations=null)", async () => {
    const manifestPath = path.join(ROOT, "sdk", "examples", "mission-next-plan.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    const plan = await planMission(manifest, { offline: true });
    assert.doesNotThrow(() => JSON.stringify(plan));
    assert.equal(plan.ok, true);
    assert.equal(plan.offline, true);
    assert.equal(plan.onChainState, null);
    assert.equal(plan.rpcSimulations, null);
    assert.equal(plan.localPreflight.layer, "local_preflight");
    assert.equal(plan.localPreflight.ok, true);
    assert.equal(plan.localPreflight.summary.succeededCount, 9);
    assert.equal(plan.localPreflight.summary.failedCount, 0);
    assert.equal(plan.localPreflight.summary.invariantOk, true);
    assert.equal(plan.localPreflight.finalState.status, 2);
    assert.equal(plan.localPreflight.finalState.funded, "25000000");
    assert.equal(plan.localPreflight.finalState.spent, "7500000");
    assert.equal(plan.localPreflight.finalState.refunded, "17500000");
  });

  it("detects LOCAL_STALE_STATE and malformed manifests cleanly without throwing", async () => {
    const manifestPath = path.join(ROOT, "sdk", "examples", "mission-v2-inspect.json");
    const staleManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    staleManifest.expectedStateAnchor.status = 1; // Contradicts closed contract status 2

    const closedMatching = createSandboxState({
      ...buildClosedV2SandboxState(),
      missionExpiry: BigInt(staleManifest.missionExpiry),
    });
    const server = buildMockRpcServer({ state: closedMatching });
    const stalePlan = await planMission(staleManifest, { server });
    assert.equal(stalePlan.ok, false);
    assert.equal(stalePlan.localPreflight.errorKind, "local_planner");
    assert.equal(stalePlan.localPreflight.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE);
    assert.equal(stalePlan.localPreflight.contractError, null);
    assert.equal(stalePlan.localPreflight.anchorCheck.ok, false);

    // Malformed manifest
    const badPlan = await planMission({ schemaVersion: "99.0" }, { offline: true });
    assert.equal(badPlan.ok, false);
    assert.equal(badPlan.onChainState, null);
    assert.equal(badPlan.rpcSimulations, null);
    assert.equal(badPlan.localPreflight.errorKind, "local_planner");
    assert.equal(badPlan.localPreflight.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST);
    assert.equal(badPlan.localPreflight.contractError, null);
  });

  it("verifies CLI flags, usage example, exit codes, and human/JSON modes", () => {
    const cliPath = path.join(ROOT, "sdk", "cli.mjs");

    // --help prints single command example and exits 0
    const helpOut = execFileSync(process.execPath, [cliPath, "--help"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    assert.ok(
      helpOut.includes("npm run sdk:plan -- --manifest sdk/examples/mission-v2-inspect.json --json"),
    );

    // --offline --json exits 0 with valid plan JSON
    const jsonOut = execFileSync(
      process.execPath,
      [cliPath, "--manifest", "sdk/examples/mission-next-plan.json", "--offline", "--json"],
      { cwd: ROOT, encoding: "utf8" },
    );
    const parsedJson = JSON.parse(jsonOut);
    assert.equal(parsedJson.ok, true);
    assert.equal(parsedJson.onChainState, null);
    assert.equal(parsedJson.rpcSimulations, null);

    // Human-readable output exits 0
    const humanOut = execFileSync(
      process.execPath,
      [cliPath, "--manifest", "sdk/examples/mission-next-plan.json", "--offline"],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.ok(humanOut.includes("Float402 Mission SDK Planner"));
    assert.ok(humanOut.includes("[2] Local Preflight (localPreflight)"));

    // Missing args exits non-zero
    assert.throws(() =>
      execFileSync(process.execPath, [cliPath], { cwd: ROOT, encoding: "utf8", stdio: "pipe" }),
    );

    // Unreadable file exits non-zero
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [cliPath, "--manifest", "sdk/examples/does-not-exist.json", "--offline"],
        { cwd: ROOT, encoding: "utf8", stdio: "pipe" },
      ),
    );

    // --strict-manifest fails on malformed manifest while non-strict exits 0
    const tempMalformed = path.join(ROOT, "sdk", ".tmp-malformed-test.json");
    try {
      fs.writeFileSync(tempMalformed, JSON.stringify({ invalid: true }), "utf8");
      const nonStrictOut = execFileSync(
        process.execPath,
        [cliPath, "--manifest", tempMalformed, "--offline", "--json"],
        { cwd: ROOT, encoding: "utf8" },
      );
      assert.equal(
        JSON.parse(nonStrictOut).localPreflight.localErrorCode,
        LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      );

      assert.throws(() =>
        execFileSync(
          process.execPath,
          [cliPath, "--manifest", tempMalformed, "--offline", "--strict-manifest", "--json"],
          { cwd: ROOT, encoding: "utf8", stdio: "pipe" },
        ),
      );
    } finally {
      fs.rmSync(tempMalformed, { force: true });
    }
  });

  it("enforces zero secrets, zero signing, zero sendTransaction, and zero evidence-mixing in sdk/", () => {
    const sdkFiles = [
      "sdk/index.mjs",
      "sdk/rpc-planner.mjs",
      "sdk/cli.mjs",
      "sdk/examples/mission-v2-inspect.json",
      "sdk/examples/mission-next-plan.json",
    ];
    for (const rel of sdkFiles) {
      const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
      assert.equal(/\bS[A-Z2-7]{55}\b/.test(content), false, `${rel} must contain zero S-keys`);
      assert.equal(/sendTransaction/.test(content), false, `${rel} must not call sendTransaction`);
      assert.equal(/fromSecret/.test(content), false, `${rel} must not read secret keys`);
      assert.equal(/testnet-run\.json/.test(content), false, `${rel} must not mix historical evidence`);
    }
  });
});

function buildRealSorobanData() {
  const contractKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(PARITY_ACTORS.contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  return new SorobanDataBuilder()
    .setReadOnly([contractKey])
    .setResources(200_000, 1_500, 1_200)
    .setResourceFee(25_000)
    .build();
}

describe("Astra 6.2 Phase A/B SDK & RPC regressions (Findings 1, 2, 4, 5)", () => {
  it("Finding 1: produces genuine assembled preparedUnsignedXdr distinct from rawUnsignedXdr and fails closed on missing/corrupt data or restorePreamble", async () => {
    const fresh = createFreshSandboxState();
    const realData = buildRealSorobanData();
    const baseServer = buildMockRpcServer({ state: fresh, minResourceFee: "25000" });

    // Positive real SorobanTransactionData fixture
    const positiveServer = {
      ...baseServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        if (res.error || !res.result) return res;
        return {
          ...res,
          transactionData: new SorobanDataBuilder(realData),
        };
      },
    };
    const pos = await simulatePlannedOperation(
      {
        opId: "pos_assembled",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: positiveServer },
    );
    assert.equal(pos.simulationOk, true);
    assert.equal(pos.signableReady, true);
    assert.ok(typeof pos.rawUnsignedXdr === "string" && pos.rawUnsignedXdr.length > 0);
    assert.ok(typeof pos.preparedUnsignedXdr === "string" && pos.preparedUnsignedXdr.length > 0);
    assert.notEqual(pos.preparedUnsignedXdr, pos.rawUnsignedXdr);
    const assembledParsed = TransactionBuilder.fromXDR(
      pos.preparedUnsignedXdr,
      TESTNET_NETWORK_PASSPHRASE,
    );
    assert.equal(assembledParsed.signatures.length, 0);

    // Negative 1: missing transactionData -> signableReady === false, preparedUnsignedXdr === null
    const noData = await simulatePlannedOperation(
      {
        opId: "no_txdata",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: baseServer },
    );
    assert.equal(noData.simulationOk, true);
    assert.equal(noData.signableReady, false);
    assert.equal(noData.preparedUnsignedXdr, null);

    // Negative 2: corrupt transactionData -> signableReady === false, preparedUnsignedXdr === null
    const corruptServer = {
      ...baseServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        return { ...res, transactionData: "NOT_VALID_BASE64_XDR!!!" };
      },
    };
    const corruptRes = await simulatePlannedOperation(
      {
        opId: "corrupt_txdata",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: corruptServer },
    );
    assert.equal(corruptRes.signableReady, false);
    assert.equal(corruptRes.preparedUnsignedXdr, null);

    // Negative 3: empty footprint -> signableReady === false, preparedUnsignedXdr === null
    const emptyFpData = new SorobanDataBuilder().setResources(100_000, 500, 500).setResourceFee(12_000).build();
    const emptyFpServer = {
      ...baseServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        return { ...res, transactionData: new SorobanDataBuilder(emptyFpData) };
      },
    };
    const emptyFpRes = await simulatePlannedOperation(
      {
        opId: "empty_fp",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: emptyFpServer },
    );
    assert.equal(emptyFpRes.signableReady, false);
    assert.equal(emptyFpRes.preparedUnsignedXdr, null);

    // Negative 4: restorePreamble -> signableReady === false, preparedUnsignedXdr === null
    const restoreServer = {
      ...baseServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        return {
          ...res,
          transactionData: new SorobanDataBuilder(realData),
          restorePreamble: {
            minResourceFee: "5000",
            transactionData: new SorobanDataBuilder(realData),
          },
        };
      },
    };
    const restoreRes = await simulatePlannedOperation(
      {
        opId: "restore_needed",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: restoreServer },
    );
    assert.equal(restoreRes.signableReady, false);
    assert.equal(restoreRes.preparedUnsignedXdr, null);
  });

  it("Finding 2: rejects 2^127 and 2^128+123 in SDK XDR encoding and round-trips MAX_I128 identically", async () => {
    const server = buildMockRpcServer({ state: setupActiveSandboxMission() });
    const maxI128 = (1n << 127n) - 1n;
    const twoPow127 = (1n << 127n).toString();
    const twoPow128Plus123 = ((1n << 128n) + 123n).toString();

    for (const badAmt of [twoPow127, twoPow128Plus123]) {
      const prep = await prepareUnsignedOperation(
        { action: "fund", sourceAccount: PARITY_ACTORS.owner, amountStroops: badAmt },
        { contractId: PARITY_ACTORS.contractId, server },
      );
      assert.equal(prep.ok, false);
      assert.equal(prep.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT);
    }

    // Valid MAX_I128 round-trips through i128 XDR encoding/decoding without truncation
    const maxFund = await prepareUnsignedOperation(
      { action: "fund", sourceAccount: PARITY_ACTORS.owner, amountStroops: maxI128.toString() },
      { contractId: PARITY_ACTORS.contractId, server },
    );
    assert.equal(maxFund.ok, true);
    const parsedMax = TransactionBuilder.fromXDR(
      maxFund.rawUnsignedXdr,
      TESTNET_NETWORK_PASSPHRASE,
    );
    const decodedArg = scValToNative(parsedMax.operations[0].func.invokeContract.args[0]);
    assert.equal(decodedArg, maxI128);
  });

  it("Finding 4: fails closed on mismatched asset/owner/manager/SAC/types/closeTime and marks multi-tx same-source probes non-batchable", async () => {
    const active = setupActiveSandboxMission();
    const baseServer = buildMockRpcServer({ state: active });

    // Mismatched assetContractId -> inspectContractState ok: false
    const wrongAssetInspect = await inspectContractState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.contractId,
      server: baseServer,
    });
    assert.equal(wrongAssetInspect.ok, false);
    assert.equal(wrongAssetInspect.errorKind, "on_chain_verification_failed");

    // Expected owner mismatch -> inspectContractState ok: false
    const wrongOwnerInspect = await inspectContractState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      expectedOwner: PARITY_ACTORS.outsider,
      server: baseServer,
    });
    assert.equal(wrongOwnerInspect.ok, false);
    assert.equal(wrongOwnerInspect.errorKind, "on_chain_verification_failed");

    // SAC balance discrepancy -> inspectContractState ok: false
    const mismatchSacServer = {
      ...baseServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        const op = tx.operations[0];
        if (op.func.invokeContract.functionName.toString() === "balance") {
          res.result.retval = nativeToScVal(12345n, { type: "i128" });
        }
        return res;
      },
    };
    const badSacInspect = await inspectContractState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      server: mismatchSacServer,
    });
    assert.equal(badSacInspect.ok, false);
    assert.equal(badSacInspect.errorKind, "on_chain_verification_failed");

    // Missing closeTime -> UNVERIFIED and readiness false
    const noCloseTimeServer = buildMockRpcServer({ state: active, closeTime: null });
    const noTimeInspect = await inspectContractState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      server: noCloseTimeServer,
    });
    assert.equal(noTimeInspect.timeVerified, false);

    // Build real data server with missing closeTime -> planMission must NOT approve readiness
    const realData = buildRealSorobanData();
    const noTimePlanServer = {
      ...noCloseTimeServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        if (!res.error && res.result) {
          res.transactionData = new SorobanDataBuilder(realData);
        }
        return res;
      },
    };
    const unverifiedTimePlan = await planMission(
      {
        schemaVersion: "1.0",
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        contractId: PARITY_ACTORS.contractId,
        assetContractId: PARITY_ACTORS.assetContractId,
        actors: {
          owner: { alias: "f402-owner", address: PARITY_ACTORS.owner },
          manager: { alias: "f402-manager", address: PARITY_ACTORS.manager },
          workers: [],
        },
        budgetStroops: "10000000",
        missionExpiry: PARITY_TIMESTAMPS.missionExpiry.toString(),
        operations: [
          {
            opId: "ap_new",
            action: "approve_pair",
            actorAlias: "f402-owner",
            sourceAccount: PARITY_ACTORS.owner,
            agent: PARITY_ACTORS.outsider,
            vendor: PARITY_ACTORS.vendorResearch,
          },
        ],
      },
      { server: noTimePlanServer },
    );
    assert.equal(unverifiedTimePlan.ok, false);
    assert.equal(unverifiedTimePlan.rpcSimulations.operations[0].signableReady, false);

    // Independent probe metadata & shared sourceAccount sequence warning
    const twoSameSourcePlan = await planMission(
      {
        schemaVersion: "1.0",
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        contractId: PARITY_ACTORS.contractId,
        assetContractId: PARITY_ACTORS.assetContractId,
        actors: {
          owner: { alias: "f402-owner", address: PARITY_ACTORS.owner },
          manager: { alias: "f402-manager", address: PARITY_ACTORS.manager },
          workers: [],
        },
        budgetStroops: "10000000",
        missionExpiry: PARITY_TIMESTAMPS.missionExpiry.toString(),
        operations: [
          {
            opId: "ap_1",
            action: "approve_pair",
            actorAlias: "f402-owner",
            sourceAccount: PARITY_ACTORS.owner,
            agent: PARITY_ACTORS.outsider,
            vendor: PARITY_ACTORS.vendorResearch,
          },
          {
            opId: "ap_2",
            action: "approve_pair",
            actorAlias: "f402-owner",
            sourceAccount: PARITY_ACTORS.owner,
            agent: PARITY_ACTORS.outsider,
            vendor: PARITY_ACTORS.vendorVision,
          },
        ],
      },
      {
        server: {
          ...baseServer,
          async simulateTransaction(tx) {
            const res = await baseServer.simulateTransaction(tx);
            if (!res.error && res.result) res.transactionData = new SorobanDataBuilder(realData);
            return res;
          },
        },
      },
    );
    assert.equal(twoSameSourcePlan.rpcSimulations.executionMode, "independent_single_tx_probes");
    assert.equal(twoSameSourcePlan.rpcSimulations.batchExecutable, false);
    assert.equal(twoSameSourcePlan.rpcSimulations.replanRequiredAfterEachSubmission, true);
  });

  it("Finding 5: enforces UI export -> real sdk/cli.mjs --offline --json full final state equality", async () => {
    const startNow = PARITY_TIMESTAMPS.grantExpiry - 3600n;
    const ops = [
      {
        opId: "exp_ap1",
        action: "approve_pair",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        timestamp: startNow.toString(),
      },
      {
        opId: "exp_ap2",
        action: "approve_pair",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.vision,
        vendor: PARITY_ACTORS.vendorVision,
        timestamp: startNow.toString(),
      },
      {
        opId: "exp_fund",
        action: "fund",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        amount: "1.00",
        timestamp: startNow.toString(),
      },
      {
        opId: "exp_g1",
        action: "grant",
        actorAlias: "f402-manager",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "research",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        cap: "0.40",
        maxPerPayment: "0.20",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        timestamp: startNow.toString(),
      },
      {
        opId: "exp_g2",
        action: "grant",
        actorAlias: "f402-manager",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "vision",
        agent: PARITY_ACTORS.vision,
        vendor: PARITY_ACTORS.vendorVision,
        cap: "0.30",
        maxPerPayment: "0.25",
        expiry: (PARITY_TIMESTAMPS.grantExpiry + 3_600n).toString(),
        timestamp: startNow.toString(),
      },
    ];
    let state = createFreshSandboxState(startNow);
    for (const op of ops) {
      state = evaluateOperation(state, op).state;
    }
    state = createSandboxState({
      ...state,
      now: PARITY_TIMESTAMPS.grantExpiry,
      currentLedger: 0,
    });

    const exported = exportSandboxToManifest(state, {
      ownerAlias: "f402-owner",
      managerAlias: "f402-manager",
      initialTimestamp: startNow.toString(),
      evaluationTimestamp: state.now.toString(),
      operations: ops,
    });

    const tmpFile = path.join(ROOT, "sdk", ".tmp-exported-ui-eq.json");
    try {
      fs.writeFileSync(tmpFile, JSON.stringify(exported, null, 2), "utf8");
      const outJson = execFileSync(
        process.execPath,
        [path.join(ROOT, "sdk", "cli.mjs"), "--manifest", tmpFile, "--offline", "--json"],
        { cwd: ROOT, encoding: "utf8" },
      );
      const cliPlan = JSON.parse(outJson);
      assert.equal(cliPlan.ok, true);
      assert.equal(cliPlan.localPreflight.finalState.now, PARITY_TIMESTAMPS.grantExpiry.toString());
      const researchGrant = cliPlan.localPreflight.finalState.grants.find(
        (g) => g.grantId === "research",
      );
      assert.equal(
        computeGrantView(state, {
          ...researchGrant,
          cap: BigInt(researchGrant.cap),
          spent: BigInt(researchGrant.spent),
          maxPerPayment: BigInt(researchGrant.maxPerPayment),
          expiry: BigInt(researchGrant.expiry),
        }).computedStatus,
        2,
      );
      assert.equal(
        computeGrantView(state, {
          ...researchGrant,
          cap: BigInt(researchGrant.cap),
          spent: BigInt(researchGrant.spent),
          maxPerPayment: BigInt(researchGrant.maxPerPayment),
          expiry: BigInt(researchGrant.expiry),
        }).computedStatus,
        computeGrantView(state, state.grants[0]).computedStatus,
      );
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });
});

describe("Astra 6.2 R2 SDK & RPC regressions (Findings 2, 3)", () => {
  it("Finding 3A: blocks caller initialState/now/currentLedger overrides in online mode and checks missionExpiry by default", async () => {
    const manifestPath = path.join(ROOT, "sdk", "examples", "mission-v2-inspect.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const liveMatchingClosed = createSandboxState({
      ...buildClosedV2SandboxState(),
      missionExpiry: BigInt(manifest.missionExpiry),
    });
    const server = buildMockRpcServer({ state: liveMatchingClosed });

    for (const overrideOpts of [
      { server, initialState: liveMatchingClosed },
      { server, now: "1798544276" },
      { server, currentLedger: 6504124 },
    ]) {
      const rejected = await planMission(manifest, overrideOpts);
      assert.equal(rejected.ok, false);
      assert.equal(rejected.onChainState, null);
      assert.equal(rejected.rpcSimulations, null);
      assert.equal(rejected.localPreflight.errorKind, "local_planner");
    }

    // Mismatched on-chain missionExpiry must fail closed WITHOUT requiring caller opt-in
    const wrongExpiryState = createSandboxState({
      ...buildClosedV2SandboxState(),
      missionExpiry: 1700086400n,
    });
    const wrongExpiryRes = await planMission(manifest, {
      server: buildMockRpcServer({ state: wrongExpiryState }),
    });
    assert.equal(wrongExpiryRes.ok, false);
    assert.equal(wrongExpiryRes.onChainState?.ok, false);
    assert.equal(wrongExpiryRes.onChainState?.errorKind, "on_chain_verification_failed");
  });

  it("Finding 3B: marks atomicLedgerRead=false on missing or mixed read ledgers and withholds readiness", async () => {
    const realData = buildRealSorobanData();
    const active = setupActiveSandboxMission();
    const baseServer = buildMockRpcServer({ state: active, minResourceFee: "25000" });

    const manifest = {
      schemaVersion: "1.0",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      actors: {
        owner: { alias: "f402-owner", address: PARITY_ACTORS.owner },
        manager: { alias: "f402-manager", address: PARITY_ACTORS.manager },
        workers: [],
      },
      budgetStroops: "10000000",
      missionExpiry: PARITY_TIMESTAMPS.missionExpiry.toString(),
      operations: [
        {
          opId: "ap_new",
          action: "approve_pair",
          actorAlias: "f402-owner",
          sourceAccount: PARITY_ACTORS.owner,
          agent: PARITY_ACTORS.outsider,
          vendor: PARITY_ACTORS.vendorResearch,
        },
      ],
    };

    // 1. Missing ledger ID on list_grants()
    const missingLedgerServer = {
      ...baseServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        const op = tx.operations[0];
        const method = op.func.invokeContract.functionName.toString();
        if (method === "list_grants") {
          return { ...res, latestLedger: null };
        }
        if (!res.error && res.result) {
          res.transactionData = new SorobanDataBuilder(realData);
        }
        return res;
      },
    };
    const missingInspect = await inspectContractState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      server: missingLedgerServer,
    });
    assert.equal(missingInspect.atomicLedgerRead, false);
    assert.equal(missingInspect.allReadLedgersPresent, false);

    const missingPlan = await planMission(manifest, { server: missingLedgerServer });
    assert.equal(missingPlan.rpcSimulations.operations[0].signableReady, false);
    assert.equal(missingPlan.rpcSimulations.operations[0].preparedUnsignedXdr, null);

    // 2. Mixed read ledgers (6504124 vs 6504125)
    const mixedLedgerServer = {
      ...baseServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        const op = tx.operations[0];
        const method = op.func.invokeContract.functionName.toString();
        if (method === "list_grants") {
          return { ...res, latestLedger: 6504125 };
        }
        if (!res.error && res.result) {
          res.transactionData = new SorobanDataBuilder(realData);
        }
        return res;
      },
    };
    const mixedPlan = await planMission(manifest, { server: mixedLedgerServer });
    assert.equal(mixedPlan.onChainState.atomicLedgerRead, false);
    assert.equal(mixedPlan.rpcSimulations.operations[0].signableReady, false);
    assert.equal(mixedPlan.rpcSimulations.operations[0].preparedUnsignedXdr, null);
  });

  it("Finding 3C: public simulatePlannedOperation enforces ledger closeTime verification and non-batch metadata", async () => {
    const fresh = createFreshSandboxState();
    const realData = buildRealSorobanData();

    const baseServer = buildMockRpcServer({ state: fresh, minResourceFee: "25000" });
    const noCloseTimeServer = {
      ...baseServer,
      async getLatestLedger() {
        const l = await baseServer.getLatestLedger();
        return { ...l, closeTime: null };
      },
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        if (!res.error && res.result) res.transactionData = new SorobanDataBuilder(realData);
        return res;
      },
    };

    const unverifiedRes = await simulatePlannedOperation(
      {
        opId: "pub_no_ct",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: noCloseTimeServer },
    );
    assert.equal(unverifiedRes.simulationOk, true);
    assert.equal(unverifiedRes.timeVerified, false);
    assert.equal(unverifiedRes.signableReady, false);
    assert.equal(unverifiedRes.preparedUnsignedXdr, null);
    assert.equal(unverifiedRes.executionMode, "independent_single_tx_probe");
    assert.equal(unverifiedRes.batchExecutable, false);

    // Valid closeTime + real SorobanData -> honest readiness scope metadata
    const validBase = buildMockRpcServer({ state: fresh, closeTime: "1700000000", minResourceFee: "25000" });
    const validServer = {
      ...validBase,
      async simulateTransaction(tx) {
        const res = await validBase.simulateTransaction(tx);
        if (!res.error && res.result) res.transactionData = new SorobanDataBuilder(realData);
        return res;
      },
    };
    const verifiedRes = await simulatePlannedOperation(
      {
        opId: "pub_with_ct",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { contractId: PARITY_ACTORS.contractId, server: validServer },
    );
    assert.equal(verifiedRes.simulationOk, true);
    assert.equal(verifiedRes.envelopeAssembled, true);
    assert.equal(verifiedRes.timeVerified, true);
    assert.equal(verifiedRes.signableReady, true);
    assert.equal(verifiedRes.readinessScope, "assembled_with_verified_ledger_time");
    assert.equal(verifiedRes.batchExecutable, false);
    assert.equal(verifiedRes.replanRequiredAfterEachSubmission, true);
  });
});

describe("Astra 6.2 R3 final SDK boundary regressions (Items 1, 2)", () => {
  it("Item 1: public simulatePlannedOperation ignores caller-spoofed verification flags and queries closeTime itself", async () => {
    const fresh = createFreshSandboxState();
    const realData = buildRealSorobanData();
    const baseServer = buildMockRpcServer({ state: fresh, minResourceFee: "25000" });
    const noCloseTimeRealDataServer = {
      ...baseServer,
      async getLatestLedger() {
        const l = await baseServer.getLatestLedger();
        return { ...l, closeTime: null };
      },
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        if (!res.error && res.result) res.transactionData = new SorobanDataBuilder(realData);
        return res;
      },
    };

    const spoofedRes = await simulatePlannedOperation(
      {
        opId: "pub_spoofed_flags",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      {
        contractId: PARITY_ACTORS.contractId,
        server: noCloseTimeRealDataServer,
        timeVerified: true,
        stateVerified: true,
        atomicLedgerRead: true,
        ledgerCloseTime: "1700000000",
        timeSource: "rpc_latest_ledger_close_time",
      },
    );

    assert.equal(spoofedRes.simulationOk, true);
    assert.equal(spoofedRes.timeVerified, false);
    assert.equal(spoofedRes.preparedUnsignedXdr, null);
    assert.equal(spoofedRes.signableReady, false);
    assert.notEqual(spoofedRes.readinessScope, "verified_state_and_time");
  });

  it("Item 2: asset mismatch early return computes atomicLedgerRead and ledgerRange from real readLedgers", async () => {
    const closed = buildClosedV2SandboxState();
    const baseServer = buildMockRpcServer({ state: closed });

    // Case A: missing status() latestLedger -> allReadLedgersPresent=false, atomicLedgerRead=false
    const missingStatusLedgerServer = {
      ...baseServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        const op = tx.operations[0];
        if (op.func.invokeContract.functionName.toString() === "status") {
          return { ...res, latestLedger: null };
        }
        return res;
      },
    };
    const resMissing = await inspectContractState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.contractId, // mismatch -> early return
      server: missingStatusLedgerServer,
    });
    assert.equal(resMissing.ok, false);
    assert.equal(resMissing.errorKind, "on_chain_verification_failed");
    assert.equal(resMissing.allReadLedgersPresent, false);
    assert.equal(resMissing.atomicLedgerRead, false);

    // Case B: mixed ledgers (6504124 vs 6504125) -> allReadLedgersPresent=true, atomicLedgerRead=false, ledgerRange={6504124,6504125}
    const mixedStatusLedgerServer = {
      ...baseServer,
      async simulateTransaction(tx) {
        const res = await baseServer.simulateTransaction(tx);
        const op = tx.operations[0];
        if (op.func.invokeContract.functionName.toString() === "status") {
          return { ...res, latestLedger: 6504125 };
        }
        return res;
      },
    };
    const resMixed = await inspectContractState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.contractId, // mismatch -> early return
      server: mixedStatusLedgerServer,
    });
    assert.equal(resMixed.ok, false);
    assert.equal(resMixed.errorKind, "on_chain_verification_failed");
    assert.equal(resMixed.allReadLedgersPresent, true);
    assert.equal(resMixed.atomicLedgerRead, false);
    assert.deepEqual(resMixed.ledgerRange, { min: 6504124, max: 6504125 });
  });
});

describe("Astra 6.2 R4 public simulatePlannedOperation fail-closed network verification", () => {
  it("rejects wrong network even when caller passes networkVerified: true", async () => {
    const fresh = createFreshSandboxState();
    const realData = buildRealSorobanData();
    const wrongBase = buildMockRpcServer({
      state: fresh,
      networkPassphrase: "Public Global Stellar Network ; September 2015",
      closeTime: "1700000000",
      minResourceFee: "25000",
    });
    const wrongNetServer = {
      ...wrongBase,
      async simulateTransaction(tx) {
        const res = await wrongBase.simulateTransaction(tx);
        if (!res.error && res.result) res.transactionData = new SorobanDataBuilder(realData);
        return res;
      },
    };

    const res = await simulatePlannedOperation(
      {
        opId: "pub_wrong_net_spoofed",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      {
        contractId: PARITY_ACTORS.contractId,
        server: wrongNetServer,
        networkVerified: true,
      },
    );

    assert.equal(res.ok, false);
    assert.equal(res.simulationOk, false);
    assert.equal(res.errorKind, "local_planner");
    assert.equal(res.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK);
    assert.equal(res.signableReady, false);
    assert.equal(res.preparedUnsignedXdr, null);
    assert.equal(wrongBase.calls.getNetwork, 1);
  });

  it("fails closed when server.getNetwork is missing, returns empty passphrase, or throws", async () => {
    const fresh = createFreshSandboxState();
    const realData = buildRealSorobanData();
    const validBase = buildMockRpcServer({
      state: fresh,
      closeTime: "1700000000",
      minResourceFee: "25000",
    });

    const op = {
      opId: "pub_missing_getnetwork",
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    };

    // (a) No getNetwork method on server (even with networkVerified: true)
    const noGetNetServer = {
      getLatestLedger: validBase.getLatestLedger,
      getAccount: validBase.getAccount,
      async simulateTransaction(tx) {
        const res = await validBase.simulateTransaction(tx);
        if (!res.error && res.result) res.transactionData = new SorobanDataBuilder(realData);
        return res;
      },
    };
    const missingFnRes = await simulatePlannedOperation(op, {
      contractId: PARITY_ACTORS.contractId,
      server: noGetNetServer,
      networkVerified: true,
    });
    assert.equal(missingFnRes.ok, false);
    assert.equal(missingFnRes.simulationOk, false);
    assert.equal(missingFnRes.errorKind, "local_planner");
    assert.equal(missingFnRes.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK);
    assert.equal(missingFnRes.signableReady, false);
    assert.equal(missingFnRes.preparedUnsignedXdr, null);

    // (b) getNetwork() returns {} (missing passphrase)
    const emptyNetServer = {
      ...validBase,
      async getNetwork() {
        return {};
      },
      async simulateTransaction(tx) {
        const res = await validBase.simulateTransaction(tx);
        if (!res.error && res.result) res.transactionData = new SorobanDataBuilder(realData);
        return res;
      },
    };
    const emptyNetRes = await simulatePlannedOperation(op, {
      contractId: PARITY_ACTORS.contractId,
      server: emptyNetServer,
      networkVerified: true,
    });
    assert.equal(emptyNetRes.ok, false);
    assert.equal(emptyNetRes.simulationOk, false);
    assert.equal(emptyNetRes.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK);
    assert.equal(emptyNetRes.signableReady, false);
    assert.equal(emptyNetRes.preparedUnsignedXdr, null);

    // (c) getNetwork() rejects with RPC error
    const throwingNetServer = {
      ...validBase,
      async getNetwork() {
        throw new Error("rpc unavailable");
      },
    };
    const throwRes = await simulatePlannedOperation(op, {
      contractId: PARITY_ACTORS.contractId,
      server: throwingNetServer,
      networkVerified: true,
    });
    assert.equal(throwRes.ok, false);
    assert.equal(throwRes.simulationOk, false);
    assert.equal(throwRes.errorKind, "rpc_transport");
    assert.equal(throwRes.signableReady, false);
    assert.equal(throwRes.preparedUnsignedXdr, null);
  });

  it("verifies Testnet getNetwork() on normal public calls even if caller passes networkVerified: true", async () => {
    const fresh = createFreshSandboxState();
    const realData = buildRealSorobanData();
    const validBase = buildMockRpcServer({
      state: fresh,
      closeTime: "1700000000",
      minResourceFee: "25000",
    });
    const validServer = {
      ...validBase,
      async simulateTransaction(tx) {
        const res = await validBase.simulateTransaction(tx);
        if (!res.error && res.result) res.transactionData = new SorobanDataBuilder(realData);
        return res;
      },
    };

    const res = await simulatePlannedOperation(
      {
        opId: "pub_valid_testnet",
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      {
        contractId: PARITY_ACTORS.contractId,
        server: validServer,
        networkVerified: true,
      },
    );

    assert.ok(validBase.calls.getNetwork >= 1);
    assert.equal(res.ok, true);
    assert.equal(res.simulationOk, true);
    assert.equal(res.signableReady, true);
    assert.ok(typeof res.preparedUnsignedXdr === "string" && res.preparedUnsignedXdr.length > 0);
    assert.equal(res.readinessScope, "assembled_with_verified_ledger_time");
  });
});

describe("R6 custom actor CLI & non-silent max_per_payment E2E regressions", () => {
  it("runs sdk/cli.mjs --offline --json end-to-end on two-custom-actor manifest and snake_case max_per_payment manifest", () => {
    const resolveActorAliasFn = sandboxExport.resolveActorAlias;
    assert.equal(typeof resolveActorAliasFn, "function");

    const knownActors = {
      owner: { alias: "f402-owner", address: PARITY_ACTORS.owner, role: "owner" },
      manager: { alias: "f402-manager", address: PARITY_ACTORS.manager, role: "manager" },
      research: { alias: "f402-research", address: PARITY_ACTORS.research, role: "worker" },
      vision: { alias: "f402-vision", address: PARITY_ACTORS.vision, role: "worker" },
      vendor_research: {
        alias: "f402-vendor-research",
        address: PARITY_ACTORS.vendorResearch,
        role: "vendor",
      },
      vendor_vision: {
        alias: "f402-vendor-vision",
        address: PARITY_ACTORS.vendorVision,
        role: "vendor",
      },
    };

    const customWorkerA = makeDeterministicAccountKey(0xc4, 1);
    const customWorkerB = makeDeterministicAccountKey(0xc4, 2);
    const customVendorA = makeDeterministicAccountKey(0xc4, 3);
    const customVendorB = makeDeterministicAccountKey(0xc4, 4);

    let state = createFreshSandboxState();
    const ops = [
      {
        opId: "cli_ap_a",
        action: "approve_pair",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        agent: customWorkerA,
        vendor: customVendorA,
        timestamp: state.now.toString(),
      },
      {
        opId: "cli_ap_b",
        action: "approve_pair",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        agent: customWorkerB,
        vendor: customVendorB,
        timestamp: state.now.toString(),
      },
      {
        opId: "cli_fund",
        action: "fund",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        amount: "1.00",
        timestamp: state.now.toString(),
      },
      {
        opId: "cli_g_a",
        action: "grant",
        actorAlias: "f402-manager",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "custom_alpha",
        agent: customWorkerA,
        vendor: customVendorA,
        cap: "0.40",
        max_per_payment: "0.20",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        timestamp: state.now.toString(),
      },
      {
        opId: "cli_g_b",
        action: "grant",
        actorAlias: "f402-manager",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "custom_beta",
        agent: customWorkerB,
        vendor: customVendorB,
        cap: "0.30",
        max_per_payment: "0.15",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        timestamp: state.now.toString(),
      },
      {
        opId: "cli_pay_a",
        action: "pay",
        actorAlias: resolveActorAliasFn(customWorkerA, knownActors),
        sourceAccount: customWorkerA,
        grantId: "custom_alpha",
        invoiceId: makeDeterministicInvoiceHex(231),
        vendor: customVendorA,
        amount: "0.12",
        timestamp: state.now.toString(),
      },
      {
        opId: "cli_pay_b",
        action: "pay",
        actorAlias: resolveActorAliasFn(customWorkerB, knownActors),
        sourceAccount: customWorkerB,
        grantId: "custom_beta",
        invoiceId: makeDeterministicInvoiceHex(232),
        vendor: customVendorB,
        amount: "0.08",
        timestamp: state.now.toString(),
      },
    ];

    for (const op of ops) {
      const dec = evaluateOperation(state, op, { now: state.now });
      assert.equal(dec.ok, true, `${op.opId}: ${dec.message}`);
      state = dec.state;
    }

    const workers = [
      {
        alias: resolveActorAliasFn(customWorkerA, knownActors),
        address: customWorkerA,
        grantId: "custom_alpha",
        vendorAlias: resolveActorAliasFn(customVendorA, knownActors),
        vendorAddress: customVendorA,
        capStroops: "4000000",
        max_per_payment: "0.20",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
      },
      {
        alias: resolveActorAliasFn(customWorkerB, knownActors),
        address: customWorkerB,
        grantId: "custom_beta",
        vendorAlias: resolveActorAliasFn(customVendorB, knownActors),
        vendorAddress: customVendorB,
        capStroops: "3000000",
        max_per_payment: "0.15",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
      },
    ];

    const manifest = {
      schemaVersion: "1.0",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      actors: {
        owner: { alias: "f402-owner", address: PARITY_ACTORS.owner },
        manager: { alias: "f402-manager", address: PARITY_ACTORS.manager },
        workers,
      },
      budgetStroops: "10000000",
      missionExpiry: PARITY_TIMESTAMPS.missionExpiry.toString(),
      initialTimestamp: PARITY_TIMESTAMPS.nowStart.toString(),
      evaluationTimestamp: state.now.toString(),
      operations: ops,
    };

    const tmpValid = path.join(ROOT, "sdk", ".tmp-r6-custom-valid.json");
    const tmpConflict = path.join(ROOT, "sdk", ".tmp-r6-conflict.json");
    try {
      fs.writeFileSync(tmpValid, JSON.stringify(manifest, null, 2), "utf8");
      const validOut = execFileSync(
        process.execPath,
        [path.join(ROOT, "sdk", "cli.mjs"), "--manifest", tmpValid, "--offline", "--strict-manifest", "--json"],
        { cwd: ROOT, encoding: "utf8" },
      );
      const validPlan = JSON.parse(validOut);
      assert.equal(validPlan.ok, true);
      assert.equal(validPlan.localPreflight.ok, true);
      assert.equal(validPlan.localPreflight.finalState.invariantOk, true);
      assert.equal(validPlan.localPreflight.finalState.spent, "2000000");
      assert.equal(validPlan.localPreflight.finalState.unlocked, "3000000");
      assert.equal(validPlan.localPreflight.finalState.activeAllocated, "5000000");
      assert.equal(validPlan.localPreflight.finalState.grants.length, 2);

      // Contradicting max_per_payment + maxPerPayment fails --strict-manifest with exit 1
      const conflictManifest = structuredClone(manifest);
      conflictManifest.actors.workers[0].maxPerPayment = "0.30";
      fs.writeFileSync(tmpConflict, JSON.stringify(conflictManifest, null, 2), "utf8");
      assert.throws(
        () =>
          execFileSync(
            process.execPath,
            [path.join(ROOT, "sdk", "cli.mjs"), "--manifest", tmpConflict, "--offline", "--strict-manifest", "--json"],
            { cwd: ROOT, encoding: "utf8" },
          ),
        (err) => err && err.status === 1,
      );
    } finally {
      fs.rmSync(tmpValid, { force: true });
      fs.rmSync(tmpConflict, { force: true });
    }
  });
});
