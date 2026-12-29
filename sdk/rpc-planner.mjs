import {
  Account,
  Address,
  Contract,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  CONTRACT_ERRORS,
  LOCAL_PLANNER_ERRORS,
  MAX_I128,
  TESTNET_NETWORK_PASSPHRASE,
  UNSUPPORTED_IN_LOCAL_ENGINE,
  computeAccountingInvariant,
  createSandboxState,
  isValidGrantId,
  isValidInvoiceHex,
  isValidStrKey,
  parseDecimalToStroops,
  simulateMissionPlan,
  validateMissionManifest,
} from "../web/src/lib/sandbox/policy-engine.mjs";

export const DEFAULT_TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const RPC_SIMULATION_LAYER = "rpc_simulation";
export const ON_CHAIN_INSPECT_LAYER = "on_chain_inspect";
export const SIMULATION_DISCLAIMER =
  "Unsigned Soroban RPC simulation does NOT prove cryptographic signatures or authorization.";
export const AUTH_DISCLAIMER =
  "Unsigned RPC simulation checks contract logic and footprint only; it is NOT cryptographic authorization proof.";

// Stellar all-zero Ed25519 public key used only as a simulation envelope source when no G... is supplied for read-only views.
const DEFAULT_READONLY_SOURCE_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const MAX_U64 = 18_446_744_073_709_551_615n;
const HOST_CONTRACT_ERROR_RE = /Error\(\s*Contract\s*,\s*#(\d+)\s*\)/;

/**
 * Recursively converts bigint values to base-10 strings for strict JSON serialization.
 * @param {unknown} value
 * @returns {unknown}
 */
export function jsonSafe(value) {
  return JSON.parse(
    JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString(10) : item)),
  );
}

function localPlannerFailure(layer, code, message, extra = {}) {
  return {
    ok: false,
    layer,
    errorKind: "local_planner",
    localErrorCode: code,
    contractError: null,
    message,
    ...extra,
  };
}

function toBigIntStrict(val, label) {
  if (typeof val === "bigint") return val;
  if (typeof val === "number") {
    if (!Number.isSafeInteger(val)) {
      throw new Error(`Unsafe integer value for ${label}: ${val}`);
    }
    return BigInt(val);
  }
  if (typeof val === "string" && /^-?\d+$/.test(val)) {
    return BigInt(val);
  }
  throw new Error(`Expected integer-compatible field for ${label}, got ${typeof val}`);
}

function toSafeNumberStrict(val, label) {
  const big = toBigIntStrict(val, label);
  if (big < 0n || big > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`Out-of-range integer for ${label}: ${big.toString()}`);
  }
  return Number(big);
}

function isEntityAddress(addr) {
  return isValidStrKey(addr, "account") || isValidStrKey(addr, "contract");
}

function parseOperationStroopsField(rawStroops, rawDecimal, fieldName) {
  const hasStroops = rawStroops !== undefined;
  const hasDecimal = rawDecimal !== undefined;
  if (!hasStroops && !hasDecimal) {
    return {
      ok: false,
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      value: null,
      message: `Missing ${fieldName}Stroops or ${fieldName}.`,
    };
  }

  let parsedStroops = null;
  let parsedDecimal = null;

  if (hasStroops) {
    if (typeof rawStroops === "bigint") {
      if (rawStroops < 0n || rawStroops > MAX_I128) {
        return {
          ok: false,
          code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
          value: null,
          message: `Stroops out of bounded i128 range for ${fieldName}Stroops.`,
        };
      }
      parsedStroops = rawStroops;
    } else if (typeof rawStroops === "number") {
      if (!Number.isSafeInteger(rawStroops) || rawStroops < 0) {
        return {
          ok: false,
          code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
          value: null,
          message: `Invalid integer stroops for ${fieldName}Stroops.`,
        };
      }
      parsedStroops = BigInt(rawStroops);
    } else if (typeof rawStroops === "string" && /^\d+$/.test(rawStroops)) {
      parsedStroops = BigInt(rawStroops);
      if (parsedStroops > MAX_I128) {
        return {
          ok: false,
          code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
          value: null,
          message: `Stroops exceeds MAX_I128 for ${fieldName}Stroops.`,
        };
      }
    } else {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        value: null,
        message: `Invalid integer stroops string for ${fieldName}Stroops.`,
      };
    }
  }

  if (hasDecimal) {
    try {
      parsedDecimal = parseDecimalToStroops(rawDecimal);
    } catch (err) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        value: null,
        message: err instanceof Error ? err.message : `Invalid ${fieldName}.`,
      };
    }
  }

  if (parsedStroops !== null && parsedDecimal !== null && parsedStroops !== parsedDecimal) {
    return {
      ok: false,
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
      value: null,
      message: `${fieldName}Stroops (${parsedStroops}) contradicts ${fieldName} (${parsedDecimal}).`,
    };
  }

  return { ok: true, code: null, value: parsedStroops ?? parsedDecimal, message: "" };
}

function parseU64Field(val, fieldName) {
  let out;
  if (typeof val === "bigint") {
    out = val;
  } else if (typeof val === "number") {
    if (!Number.isSafeInteger(val) || val < 0) {
      return { ok: false, value: null, message: `Invalid u64 value for ${fieldName}.` };
    }
    out = BigInt(val);
  } else if (typeof val === "string" && /^\d+$/.test(val)) {
    out = BigInt(val);
  } else {
    return { ok: false, value: null, message: `Invalid u64 value for ${fieldName}.` };
  }
  if (out < 0n || out > MAX_U64) {
    return { ok: false, value: null, message: `Out-of-range u64 value for ${fieldName}.` };
  }
  return { ok: true, value: out, message: "" };
}

function encodeContractInvocation(operation) {
  if (typeof operation !== "object" || operation === null || Array.isArray(operation)) {
    return {
      ok: false,
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      message: "Operation must be a plain object.",
    };
  }

  const action = operation.action;
  if (typeof action !== "string") {
    return {
      ok: false,
      code: LOCAL_PLANNER_ERRORS.LOCAL_UNKNOWN_ACTION,
      message: `Unknown operation action: ${String(action)}.`,
    };
  }

  if (action === "approve_pair" || action === "revoke_pair") {
    const agent = operation.agent ?? operation.agentAddress;
    const vendor = operation.vendor ?? operation.vendorAddress;
    if (agent === undefined || vendor === undefined) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        message: `${action} requires agent and vendor addresses.`,
      };
    }
    if (!isValidStrKey(agent, "account")) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        message: `${action} requires a signable Stellar G... account key for worker agent.`,
      };
    }
    if (!isEntityAddress(vendor)) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        message: `${action} requires a valid Stellar StrKey address for vendor.`,
      };
    }
    return {
      ok: true,
      method: action,
      args: [new Address(agent).toScVal(), new Address(vendor).toScVal()],
    };
  }

  if (action === "fund") {
    const amt = parseOperationStroopsField(operation.amountStroops, operation.amount, "amount");
    if (!amt.ok) {
      return { ok: false, code: amt.code, message: amt.message };
    }
    return {
      ok: true,
      method: "fund",
      args: [xdr.ScVal.scvI128(i128ToXdrParts(amt.value))],
    };
  }

  if (action === "grant") {
    const grantId = operation.grantId ?? operation.grant_id;
    const agent = operation.agent ?? operation.agentAddress;
    const vendor = operation.vendor ?? operation.vendorAddress;
    if (grantId === undefined) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        message: "grant requires grantId.",
      };
    }
    if (!isValidGrantId(grantId)) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        message: "grantId must match ^[A-Za-z0-9_]{1,32}$.",
      };
    }
    if (agent === undefined || vendor === undefined) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        message: "grant requires agent and vendor addresses.",
      };
    }
    if (!isValidStrKey(agent, "account")) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        message: "grant requires a signable Stellar G... account key for worker agent.",
      };
    }
    if (!isEntityAddress(vendor)) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        message: "grant requires a valid Stellar StrKey address for vendor.",
      };
    }
    const cap = parseOperationStroopsField(operation.capStroops, operation.cap, "cap");
    if (!cap.ok) {
      return { ok: false, code: cap.code, message: cap.message };
    }
    const maxPer = parseOperationStroopsField(
      operation.maxPerPaymentStroops ?? operation.max_per_payment_stroops,
      operation.maxPerPayment ?? operation.max_per_payment,
      "maxPerPayment",
    );
    if (!maxPer.ok) {
      return { ok: false, code: maxPer.code, message: maxPer.message };
    }
    const exp = parseU64Field(operation.expiry, "expiry");
    if (!exp.ok) {
      return { ok: false, code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, message: exp.message };
    }
    return {
      ok: true,
      method: "grant",
      args: [
        xdr.ScVal.scvSymbol(grantId),
        new Address(agent).toScVal(),
        new Address(vendor).toScVal(),
        xdr.ScVal.scvI128(i128ToXdrParts(cap.value)),
        xdr.ScVal.scvI128(i128ToXdrParts(maxPer.value)),
        xdr.ScVal.scvU64(xdr.Uint64.fromString(exp.value.toString(10))),
      ],
    };
  }

  if (action === "pay") {
    const grantId = operation.grantId ?? operation.grant_id;
    const invoiceId = operation.invoiceId ?? operation.invoice_id;
    const vendor = operation.vendor ?? operation.vendorAddress;
    if (grantId === undefined) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        message: "pay requires grantId.",
      };
    }
    if (!isValidGrantId(grantId)) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        message: "grantId must match ^[A-Za-z0-9_]{1,32}$.",
      };
    }
    if (invoiceId === undefined) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        message: "pay requires invoiceId.",
      };
    }
    if (!isValidInvoiceHex(invoiceId)) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_INVOICE_ID,
        message: "invoiceId must be 64 hex chars (no 0x prefix).",
      };
    }
    if (vendor === undefined) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        message: "pay requires vendor.",
      };
    }
    if (!isEntityAddress(vendor)) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        message: "pay requires a valid Stellar StrKey address for vendor.",
      };
    }
    const amt = parseOperationStroopsField(operation.amountStroops, operation.amount, "amount");
    if (!amt.ok) {
      return { ok: false, code: amt.code, message: amt.message };
    }
    return {
      ok: true,
      method: "pay",
      args: [
        xdr.ScVal.scvSymbol(grantId),
        xdr.ScVal.scvBytes(Buffer.from(invoiceId.toLowerCase(), "hex")),
        new Address(vendor).toScVal(),
        xdr.ScVal.scvI128(i128ToXdrParts(amt.value)),
      ],
    };
  }

  if (action === "revoke") {
    const grantId = operation.grantId ?? operation.grant_id;
    if (grantId === undefined) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        message: "revoke requires grantId.",
      };
    }
    if (!isValidGrantId(grantId)) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        message: "grantId must match ^[A-Za-z0-9_]{1,32}$.",
      };
    }
    return {
      ok: true,
      method: "revoke",
      args: [xdr.ScVal.scvSymbol(grantId)],
    };
  }

  if (action === "close") {
    return { ok: true, method: "close", args: [] };
  }

  return {
    ok: false,
    code: LOCAL_PLANNER_ERRORS.LOCAL_UNKNOWN_ACTION,
    message: `Unknown operation action: ${action}.`,
  };
}

function i128ToXdrParts(value) {
  if (typeof value !== "bigint" || value < 0n || value > MAX_I128) {
    throw new RangeError(
      `LOCAL_INVALID_AMOUNT: i128 XDR encoding value must be within [0, MAX_I128], got ${String(value)}.`,
    );
  }
  const mask64 = (1n << 64n) - 1n;
  const lo = BigInt.asUintN(64, value & mask64);
  const hi = BigInt.asIntN(64, value >> 64n);
  const parts = new xdr.Int128Parts({
    hi: xdr.Int64.fromString(hi.toString(10)),
    lo: xdr.Uint64.fromString(lo.toString(10)),
  });
  const roundTrip = scValToNative(xdr.ScVal.scvI128(parts));
  if (roundTrip !== value) {
    throw new Error(
      `i128 XDR round-trip mismatch: expected ${value.toString()}, decoded ${String(roundTrip)}.`,
    );
  }
  return parts;
}

function resolveRpcServer(options = {}) {
  if (options.server) {
    return options.server;
  }
  const rpcUrl = options.rpcUrl ?? DEFAULT_TESTNET_RPC_URL;
  const timeout = options.timeoutMs ?? 12_000;
  return new rpc.Server(rpcUrl, {
    timeout,
    allowHttp: typeof rpcUrl === "string" && rpcUrl.startsWith("http://127.0.0.1"),
  });
}

function isAccountNotFoundError(err) {
  if (!err || typeof err !== "object") {
    return typeof err === "string" && /(?:not\s*found|404)/i.test(err);
  }
  const code = err.code ?? err.status ?? err.statusCode;
  if (code === 404) return true;
  const msg = typeof err.message === "string" ? err.message : "";
  return /(?:account\s+not\s+found|not\s*found|\b404\b)/i.test(msg);
}

function decodeSimulationRetval(retval) {
  if (retval === undefined || retval === null) {
    throw new Error("Missing simulation return value.");
  }
  if (typeof retval === "object" && typeof retval.toXdr === "function") {
    return scValToNative(retval);
  }
  return retval;
}

function isSimulationFailure(sim) {
  if (!sim || typeof sim !== "object") return true;
  if (typeof sim.error === "string" && sim.error.length > 0) return true;
  try {
    return rpc.Api.isSimulationError(sim);
  } catch {
    return Boolean(sim.error);
  }
}

/**
 * Extracts contract error metadata ONLY when Soroban host error matches `Error(Contract, #N)`.
 * Never guesses or maps non-contract errors (auth, budget, local planner) to `#1..#23`.
 * @param {unknown} errorText
 * @returns {{ code: number, name: string } | null}
 */
export function parseHostContractError(errorText) {
  if (typeof errorText !== "string") return null;
  const match = HOST_CONTRACT_ERROR_RE.exec(errorText);
  if (!match) return null;
  const code = Number(match[1]);
  if (!Number.isSafeInteger(code)) return null;
  const meta = CONTRACT_ERRORS[code];
  if (!meta) return null;
  return { code: meta.code, name: meta.name };
}

function collectDelegateAddresses(delegates, outSet) {
  if (!Array.isArray(delegates)) return;
  for (const delegate of delegates) {
    if (delegate?.address) {
      outSet.add(Address.fromScAddress(delegate.address).toString());
    }
    if (Array.isArray(delegate?.nestedDelegates)) {
      collectDelegateAddresses(delegate.nestedDelegates, outSet);
    }
  }
}

/**
 * Extracts deduplicated Stellar addresses required by Soroban authorization entries.
 * Returns `null` when `sim.result?.auth` is absent, empty, or yields no addresses.
 * @param {unknown} sim
 * @param {string | null} [sourceAccount]
 * @returns {string[] | null}
 */
export function extractRequiredAuthAddresses(sim, sourceAccount = null) {
  const authList = sim?.result?.auth;
  if (!Array.isArray(authList) || authList.length === 0) {
    return null;
  }

  const addresses = new Set();
  for (const rawEntry of authList) {
    let entry = rawEntry;
    if (typeof rawEntry === "string") {
      try {
        entry = xdr.SorobanAuthorizationEntry.fromXdr(rawEntry, "base64");
      } catch {
        continue;
      }
    }
    if (!entry || typeof entry !== "object") continue;

    if (typeof entry.address === "string") {
      addresses.add(entry.address);
      continue;
    }

    const creds = entry.credentials;
    if (!creds || typeof creds !== "object") continue;

    switch (creds.type) {
      case "sorobanCredentialsSourceAccount":
        if (typeof sourceAccount === "string" && isValidStrKey(sourceAccount, "account")) {
          addresses.add(sourceAccount);
        }
        break;
      case "sorobanCredentialsAddress":
        if (creds.address?.address) {
          addresses.add(Address.fromScAddress(creds.address.address).toString());
        }
        break;
      case "sorobanCredentialsAddressV2":
        if (creds.addressV2?.address) {
          addresses.add(Address.fromScAddress(creds.addressV2.address).toString());
        }
        break;
      case "sorobanCredentialsAddressWithDelegates":
        if (creds.addressWithDelegates?.addressCredentials?.address) {
          addresses.add(
            Address.fromScAddress(creds.addressWithDelegates.addressCredentials.address).toString(),
          );
        }
        collectDelegateAddresses(creds.addressWithDelegates?.delegates, addresses);
        break;
      default:
        break;
    }
  }

  return addresses.size > 0 ? Array.from(addresses) : null;
}

async function simulateReadOnlyContractCall(server, sourceAccount, contractId, method, args = []) {
  const account = new Account(sourceAccount, "0");
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (isSimulationFailure(sim)) {
    const rawError = typeof sim?.error === "string" ? sim.error : `Simulation failed on ${method}.`;
    const contractError = parseHostContractError(rawError);
    const err = new Error(rawError);
    err.simulationFailed = true;
    err.contractError = contractError;
    throw err;
  }
  return {
    latestLedger: sim.latestLedger ?? null,
    value: decodeSimulationRetval(sim.result?.retval),
  };
}

function onChainVerificationError(message) {
  const err = new Error(message);
  err.verificationFailed = true;
  return err;
}

function toBoundedNonNegBigInt(val, label) {
  let out;
  try {
    out = toBigIntStrict(val, label);
  } catch (e) {
    throw onChainVerificationError(e instanceof Error ? e.message : String(e));
  }
  if (out < 0n || out > MAX_I128) {
    throw onChainVerificationError(`${label} out of bounded i128 range: ${out.toString(10)}.`);
  }
  return out;
}

function normalizeOnChainStatus(rawStatus) {
  if (!rawStatus || typeof rawStatus !== "object") {
    throw onChainVerificationError("Invalid status() payload returned from RPC simulation.");
  }
  const owner = rawStatus.owner;
  const manager = rawStatus.manager;
  const asset = rawStatus.asset;
  if (!isValidStrKey(owner, "account")) {
    throw onChainVerificationError(`Invalid status.owner StrKey: ${String(owner)}.`);
  }
  if (!isValidStrKey(manager, "account")) {
    throw onChainVerificationError(`Invalid status.manager StrKey: ${String(manager)}.`);
  }
  if (!isValidStrKey(asset, "contract")) {
    throw onChainVerificationError(`Invalid status.asset C... StrKey: ${String(asset)}.`);
  }
  if (typeof rawStatus.expired !== "boolean") {
    throw onChainVerificationError(`status.expired must be a boolean, got ${typeof rawStatus.expired}.`);
  }
  const statusNum = toSafeNumberStrict(rawStatus.status, "status.status");
  if (statusNum !== 0 && statusNum !== 1 && statusNum !== 2) {
    throw onChainVerificationError(`Invalid status.status enum value: ${statusNum}.`);
  }
  const grantCount = toSafeNumberStrict(rawStatus.grant_count, "status.grant_count");
  if (grantCount > 32) {
    throw onChainVerificationError(`status.grant_count exceeds MAX_GRANTS (32): ${grantCount}.`);
  }

  return {
    owner,
    manager,
    asset,
    missionExpiry: toBigIntStrict(rawStatus.mission_expiry, "status.mission_expiry").toString(10),
    status: statusNum,
    fundedStroops: toBoundedNonNegBigInt(rawStatus.funded, "status.funded").toString(10),
    spentStroops: toBoundedNonNegBigInt(rawStatus.spent, "status.spent").toString(10),
    unlockedStroops: toBoundedNonNegBigInt(rawStatus.unlocked, "status.unlocked").toString(10),
    activeAllocatedStroops: toBoundedNonNegBigInt(
      rawStatus.active_allocated,
      "status.active_allocated",
    ).toString(10),
    refundedStroops: toBoundedNonNegBigInt(rawStatus.refunded, "status.refunded").toString(10),
    grantCount,
    actualTokenBalanceStroops: toBoundedNonNegBigInt(
      rawStatus.actual_token_balance,
      "status.actual_token_balance",
    ).toString(10),
    untrackedSurplusStroops: toBoundedNonNegBigInt(
      rawStatus.untracked_surplus,
      "status.untracked_surplus",
    ).toString(10),
    expired: rawStatus.expired,
  };
}

function normalizeOnChainGrants(rawGrants) {
  if (!Array.isArray(rawGrants)) {
    throw onChainVerificationError("Invalid list_grants() payload returned from RPC simulation.");
  }
  return rawGrants.map((g) => {
    if (!g || typeof g !== "object") {
      throw onChainVerificationError("Grant entry in list_grants() must be an object.");
    }
    const grantId = String(g.grant_id);
    if (!isValidGrantId(grantId)) {
      throw onChainVerificationError(`Invalid grant_id in list_grants(): ${grantId}.`);
    }
    if (!isEntityAddress(g.agent) || !isEntityAddress(g.vendor)) {
      throw onChainVerificationError(`Invalid agent/vendor StrKey on grant '${grantId}'.`);
    }
    if (typeof g.revoked !== "boolean") {
      throw onChainVerificationError(`grant.${grantId}.revoked must be boolean.`);
    }
    if (typeof g.pair_approved !== "boolean") {
      throw onChainVerificationError(`grant.${grantId}.pair_approved must be boolean.`);
    }
    const computedStatus = toSafeNumberStrict(
      g.computed_status,
      `grant.${grantId}.computed_status`,
    );
    if (![0, 1, 2, 3].includes(computedStatus)) {
      throw onChainVerificationError(
        `Invalid grant.${grantId}.computed_status enum value: ${computedStatus}.`,
      );
    }
    return {
      grantId,
      agent: g.agent,
      vendor: g.vendor,
      capStroops: toBoundedNonNegBigInt(g.cap, `grant.${grantId}.cap`).toString(10),
      spentStroops: toBoundedNonNegBigInt(g.spent, `grant.${grantId}.spent`).toString(10),
      remainingStroops: toBoundedNonNegBigInt(
        g.remaining,
        `grant.${grantId}.remaining`,
      ).toString(10),
      maxPerPaymentStroops: toBoundedNonNegBigInt(
        g.max_per_payment,
        `grant.${grantId}.max_per_payment`,
      ).toString(10),
      expiry: toBigIntStrict(g.expiry, `grant.${grantId}.expiry`).toString(10),
      revoked: g.revoked,
      computedStatus,
      pairApproved: g.pair_approved,
    };
  });
}

function normalizeOnChainPairs(rawPairs) {
  if (!Array.isArray(rawPairs)) {
    throw onChainVerificationError(
      "Invalid list_approved_pairs() payload returned from RPC simulation.",
    );
  }
  return rawPairs.map((p, idx) => {
    if (!p || typeof p !== "object" || !isEntityAddress(p.agent) || !isEntityAddress(p.vendor)) {
      throw onChainVerificationError(`Invalid agent/vendor StrKey in approved pair[${idx}].`);
    }
    return {
      agent: p.agent,
      vendor: p.vendor,
    };
  });
}

function summarizeReadLedgers(readLedgers) {
  const missingLedgerReads = readLedgers.filter(
    (r) =>
      typeof r.latestLedger !== "number" ||
      !Number.isSafeInteger(r.latestLedger) ||
      r.latestLedger <= 0,
  );
  const allReadLedgersPresent = readLedgers.length > 0 && missingLedgerReads.length === 0;
  const ledgerNumbers = readLedgers
    .map((r) => r.latestLedger)
    .filter((n) => typeof n === "number" && Number.isSafeInteger(n) && n > 0);
  const minLedger = ledgerNumbers.length > 0 ? Math.min(...ledgerNumbers) : null;
  const maxLedger = ledgerNumbers.length > 0 ? Math.max(...ledgerNumbers) : null;
  const ledgerRange = { min: minLedger, max: maxLedger };
  const atomicLedgerRead =
    allReadLedgersPresent && minLedger !== null && maxLedger !== null && minLedger === maxLedger;
  return {
    missingLedgerReads,
    allReadLedgersPresent,
    minLedger,
    maxLedger,
    ledgerRange,
    atomicLedgerRead,
  };
}

/**
 * Read-only Soroban Testnet RPC inspection for a MissionVault contract.
 * Fails closed on asset/owner/manager/expiry/SAC/boolean/invariant discrepancies and
 * explicitly marks missing ledger closeTime as UNVERIFIED (`timeVerified: false`).
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function inspectContractState(options = {}) {
  const {
    contractId,
    assetContractId,
    expectedOwner,
    expectedManager,
    expectedMissionExpiry,
    invoiceIds = [],
    sourceAccount,
    networkPassphrase = TESTNET_NETWORK_PASSPHRASE,
    rpcUrl = DEFAULT_TESTNET_RPC_URL,
  } = options;

  if (networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
    return localPlannerFailure(
      ON_CHAIN_INSPECT_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
      `Wrong networkPassphrase: expected ${TESTNET_NETWORK_PASSPHRASE}, got ${String(networkPassphrase)}.`,
    );
  }

  if (!isValidStrKey(contractId, "contract")) {
    return localPlannerFailure(
      ON_CHAIN_INSPECT_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
      "contractId must be a valid Soroban C... contract address.",
    );
  }

  if (assetContractId !== undefined && !isValidStrKey(assetContractId, "contract")) {
    return localPlannerFailure(
      ON_CHAIN_INSPECT_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
      "assetContractId must be a valid Soroban C... contract address.",
    );
  }

  const readSourceAccount = sourceAccount ?? DEFAULT_READONLY_SOURCE_ACCOUNT;
  if (!isValidStrKey(readSourceAccount, "account")) {
    return localPlannerFailure(
      ON_CHAIN_INSPECT_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_INVALID_SOURCE_ACCOUNT,
      "sourceAccount for RPC readback must be a valid Stellar G... account key.",
    );
  }

  if (!Array.isArray(invoiceIds)) {
    return localPlannerFailure(
      ON_CHAIN_INSPECT_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      "invoiceIds must be an array of 64-char hex strings.",
    );
  }

  const normalizedInvoiceIds = [];
  const seenInvoices = new Set();
  for (const inv of invoiceIds) {
    if (!isValidInvoiceHex(inv)) {
      return localPlannerFailure(
        ON_CHAIN_INSPECT_LAYER,
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_INVOICE_ID,
        `Invalid invoiceId ${String(inv)}: must be 64 hex chars without 0x prefix.`,
      );
    }
    const lower = inv.toLowerCase();
    if (!seenInvoices.has(lower)) {
      seenInvoices.add(lower);
      normalizedInvoiceIds.push(lower);
    }
  }

  const server = resolveRpcServer(options);
  const observedAtUtc = new Date().toISOString();

  let net;
  try {
    net = await server.getNetwork();
  } catch (err) {
    return {
      ok: false,
      layer: ON_CHAIN_INSPECT_LAYER,
      errorKind: "rpc_transport",
      localErrorCode: null,
      contractError: null,
      observedAtUtc,
      timeVerified: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }

  if (net?.passphrase !== TESTNET_NETWORK_PASSPHRASE) {
    return localPlannerFailure(
      ON_CHAIN_INSPECT_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
      `Connected RPC network passphrase mismatch: expected ${TESTNET_NETWORK_PASSPHRASE}, got ${String(net?.passphrase)}.`,
    );
  }

  try {
    const readLedgers = [];
    const latestLedgerInfo = await server.getLatestLedger();
    const latestLedger = toSafeNumberStrict(latestLedgerInfo?.sequence, "getLatestLedger.sequence");
    readLedgers.push({ call: "getLatestLedger", latestLedger });

    let ledgerCloseTime = null;
    let timeVerified = false;
    let timeSource = "unverified_missing_close_time";
    if (latestLedgerInfo?.closeTime !== undefined && latestLedgerInfo?.closeTime !== null) {
      const parsedCt = toBigIntStrict(latestLedgerInfo.closeTime, "getLatestLedger.closeTime");
      if (parsedCt > 0n && parsedCt <= MAX_U64) {
        ledgerCloseTime = parsedCt.toString(10);
        timeVerified = true;
        timeSource = "rpc_latest_ledger_close_time";
      }
    }

    const statusSim = await simulateReadOnlyContractCall(
      server,
      readSourceAccount,
      contractId,
      "status",
    );
    readLedgers.push({ call: "status", latestLedger: statusSim.latestLedger ?? null });
    const status = normalizeOnChainStatus(statusSim.value);

    if (assetContractId && assetContractId !== status.asset) {
      const ledgerSummary = summarizeReadLedgers(readLedgers);
      return jsonSafe({
        ok: false,
        layer: ON_CHAIN_INSPECT_LAYER,
        errorKind: "on_chain_verification_failed",
        localErrorCode: null,
        contractError: null,
        message: `Manifest assetContractId (${assetContractId}) differs from on-chain status.asset (${status.asset}).`,
        errors: [
          `Manifest assetContractId (${assetContractId}) differs from on-chain status.asset (${status.asset}).`,
        ],
        rpcUrl: options.server ? "(injected)" : rpcUrl,
        networkPassphrase: net.passphrase,
        protocolVersion: net.protocolVersion ?? null,
        latestLedger,
        readLedgers,
        ledgerRange: ledgerSummary.ledgerRange,
        allReadLedgersPresent: ledgerSummary.allReadLedgersPresent,
        atomicLedgerRead: ledgerSummary.atomicLedgerRead,
        observedAtUtc,
        timeSource,
        timeVerified,
        ledgerCloseTime,
        contractId,
        assetContractId: status.asset,
        status,
      });
    }

    const effectiveAssetContractId = assetContractId ?? status.asset;
    if (!isValidStrKey(effectiveAssetContractId, "contract")) {
      const ledgerSummary = summarizeReadLedgers(readLedgers);
      return {
        ok: false,
        layer: ON_CHAIN_INSPECT_LAYER,
        errorKind: "on_chain_verification_failed",
        localErrorCode: null,
        contractError: null,
        latestLedger,
        readLedgers,
        ledgerRange: ledgerSummary.ledgerRange,
        allReadLedgersPresent: ledgerSummary.allReadLedgersPresent,
        atomicLedgerRead: ledgerSummary.atomicLedgerRead,
        observedAtUtc,
        timeSource,
        timeVerified,
        ledgerCloseTime,
        message: `On-chain status.asset is not a valid C... contract address: ${effectiveAssetContractId}.`,
        errors: [`Invalid on-chain status.asset: ${String(effectiveAssetContractId)}`],
      };
    }

    const grantsSim = await simulateReadOnlyContractCall(
      server,
      readSourceAccount,
      contractId,
      "list_grants",
    );
    readLedgers.push({ call: "list_grants", latestLedger: grantsSim.latestLedger ?? null });
    const grants = normalizeOnChainGrants(grantsSim.value);

    const pairsSim = await simulateReadOnlyContractCall(
      server,
      readSourceAccount,
      contractId,
      "list_approved_pairs",
    );
    readLedgers.push({ call: "list_approved_pairs", latestLedger: pairsSim.latestLedger ?? null });
    const approvedPairs = normalizeOnChainPairs(pairsSim.value);

    const invoicePaidStatus = {};
    const paidInvoices = [];
    for (const invHex of normalizedInvoiceIds) {
      const invSim = await simulateReadOnlyContractCall(
        server,
        readSourceAccount,
        contractId,
        "is_invoice_paid",
        [xdr.ScVal.scvBytes(Buffer.from(invHex, "hex"))],
      );
      readLedgers.push({ call: `is_invoice_paid(${invHex.slice(0, 8)})`, latestLedger: invSim.latestLedger ?? null });
      if (typeof invSim.value !== "boolean") {
        throw onChainVerificationError(
          `is_invoice_paid(${invHex}) returned non-boolean value (${typeof invSim.value}).`,
        );
      }
      const isPaid = invSim.value;
      invoicePaidStatus[invHex] = isPaid;
      if (isPaid) {
        paidInvoices.push(invHex);
      }
    }

    const sacBalSim = await simulateReadOnlyContractCall(
      server,
      readSourceAccount,
      effectiveAssetContractId,
      "balance",
      [new Address(contractId).toScVal()],
    );
    readLedgers.push({ call: "sac.balance", latestLedger: sacBalSim.latestLedger ?? null });
    const vaultSacBalanceStroops = toBoundedNonNegBigInt(sacBalSim.value, "sac.balance").toString(10);

    const {
      missingLedgerReads,
      allReadLedgersPresent,
      minLedger,
      maxLedger,
      ledgerRange,
      atomicLedgerRead,
    } = summarizeReadLedgers(readLedgers);

    const accountingInvariant = computeAccountingInvariant({
      funded: BigInt(status.fundedStroops),
      spent: BigInt(status.spentStroops),
      unlocked: BigInt(status.unlockedStroops),
      activeAllocated: BigInt(status.activeAllocatedStroops),
      refunded: BigInt(status.refundedStroops),
    });

    const verificationErrors = [];
    if (assetContractId && assetContractId !== status.asset) {
      verificationErrors.push(
        `Manifest assetContractId (${assetContractId}) differs from on-chain status.asset (${status.asset}).`,
      );
    }
    if (expectedOwner && status.owner !== expectedOwner) {
      verificationErrors.push(
        `Expected owner (${expectedOwner}) differs from on-chain status.owner (${status.owner}).`,
      );
    }
    if (expectedManager && status.manager !== expectedManager) {
      verificationErrors.push(
        `Expected manager (${expectedManager}) differs from on-chain status.manager (${status.manager}).`,
      );
    }
    if (expectedMissionExpiry !== undefined && status.missionExpiry !== String(expectedMissionExpiry)) {
      verificationErrors.push(
        `Expected missionExpiry (${expectedMissionExpiry}) differs from on-chain status.mission_expiry (${status.missionExpiry}).`,
      );
    }
    if (status.owner === status.manager) {
      verificationErrors.push("On-chain status.owner equals status.manager.");
    }
    if (vaultSacBalanceStroops !== status.actualTokenBalanceStroops) {
      verificationErrors.push(
        `SAC balance(${contractId})=${vaultSacBalanceStroops} differs from status.actual_token_balance=${status.actualTokenBalanceStroops}.`,
      );
    }
    const trackedLiability = BigInt(status.unlockedStroops) + BigInt(status.activeAllocatedStroops);
    if (BigInt(vaultSacBalanceStroops) < trackedLiability) {
      verificationErrors.push(
        `SAC balance (${vaultSacBalanceStroops}) is below tracked liability (${trackedLiability.toString()}).`,
      );
    }
    if (
      BigInt(status.actualTokenBalanceStroops) - trackedLiability !==
      BigInt(status.untrackedSurplusStroops)
    ) {
      verificationErrors.push("status.untracked_surplus contradicts actual_token_balance - liability.");
    }
    if (!accountingInvariant.ok) {
      verificationErrors.push(accountingInvariant.reason ?? "On-chain accounting invariant failed.");
    }
    if (grants.length !== status.grantCount) {
      verificationErrors.push(
        `list_grants().length (${grants.length}) differs from status.grant_count (${status.grantCount}).`,
      );
    }
    const approvedPairKeys = new Set(approvedPairs.map((p) => `${p.agent}=>${p.vendor}`));
    let unrevokedGrantRemainingSum = 0n;
    for (const g of grants) {
      if (g.pairApproved !== approvedPairKeys.has(`${g.agent}=>${g.vendor}`)) {
        verificationErrors.push(
          `Grant '${g.grantId}' pair_approved (${String(g.pairApproved)}) contradicts list_approved_pairs().`,
        );
      }
      const gCap = BigInt(g.capStroops);
      const gSpent = BigInt(g.spentStroops);
      const gRem = BigInt(g.remainingStroops);
      if (gSpent > gCap) {
        verificationErrors.push(`Grant '${g.grantId}' spent exceeds cap.`);
      }
      if (!g.revoked && status.status !== 2) {
        unrevokedGrantRemainingSum += gCap - gSpent;
        if (gRem !== gCap - gSpent) {
          verificationErrors.push(`Active grant '${g.grantId}' remaining != cap - spent.`);
        }
      } else if (gRem !== 0n) {
        verificationErrors.push(`Closed/revoked grant '${g.grantId}' must have 0 remaining.`);
      }
    }
    if (status.status !== 2 && unrevokedGrantRemainingSum !== BigInt(status.activeAllocatedStroops)) {
      verificationErrors.push(
        `Sum of grant remaining (${unrevokedGrantRemainingSum}) != status.active_allocated (${status.activeAllocatedStroops}).`,
      );
    }
    if (
      status.status === 2 &&
      (BigInt(status.unlockedStroops) !== 0n || BigInt(status.activeAllocatedStroops) !== 0n)
    ) {
      verificationErrors.push("Closed mission must have unlocked == 0 and active_allocated == 0.");
    }
    if (timeVerified && status.expired !== (BigInt(ledgerCloseTime) >= BigInt(status.missionExpiry))) {
      verificationErrors.push(
        `status.expired (${String(status.expired)}) contradicts ledgerCloseTime (${ledgerCloseTime}) vs missionExpiry (${status.missionExpiry}).`,
      );
    }

    const warnings = [];
    if (!timeVerified) {
      warnings.push("RPC getLatestLedger did not provide closeTime (timeVerified: false; UNVERIFIED for time-dependent plans).");
    }
    if (!allReadLedgersPresent) {
      warnings.push(
        `One or more RPC read calls returned missing/invalid latestLedger (${missingLedgerReads.map((r) => r.call).join(", ")}); readback is non-atomic.`,
      );
    } else if (!atomicLedgerRead) {
      warnings.push(
        `Read calls spanned multiple ledgers (${String(minLedger)}..${String(maxLedger)}); snapshot is not atomic.`,
      );
    }

    if (verificationErrors.length > 0) {
      return jsonSafe({
        ok: false,
        layer: ON_CHAIN_INSPECT_LAYER,
        errorKind: "on_chain_verification_failed",
        localErrorCode: null,
        contractError: null,
        message: `On-chain verification failed: ${verificationErrors.join("; ")}`,
        errors: verificationErrors,
        rpcUrl: options.server ? "(injected)" : rpcUrl,
        networkPassphrase: net.passphrase,
        protocolVersion: net.protocolVersion ?? null,
        latestLedger,
        readLedgers,
        ledgerRange,
        allReadLedgersPresent,
        atomicLedgerRead,
        observedAtUtc,
        timeSource,
        timeVerified,
        ledgerCloseTime,
        contractId,
        assetContractId: effectiveAssetContractId,
        status,
        grants,
        approvedPairs,
        invoicePaidStatus,
        paidInvoices,
        vaultSacBalanceStroops,
        invariantOk: accountingInvariant.ok,
        warnings,
      });
    }

    return jsonSafe({
      ok: true,
      layer: ON_CHAIN_INSPECT_LAYER,
      rpcUrl: options.server ? "(injected)" : rpcUrl,
      networkPassphrase: net.passphrase,
      protocolVersion: net.protocolVersion ?? null,
      latestLedger,
      readLedgers,
      ledgerRange,
      allReadLedgersPresent,
      atomicLedgerRead,
      observedAtUtc,
      timeSource,
      timeVerified,
      ledgerCloseTime,
      contractId,
      assetContractId: effectiveAssetContractId,
      status,
      grants,
      approvedPairs,
      invoicePaidStatus,
      paidInvoices,
      vaultSacBalanceStroops,
      invariantOk: accountingInvariant.ok,
      warnings,
    });
  } catch (err) {
    if (err && typeof err === "object" && err.simulationFailed) {
      return {
        ok: false,
        layer: ON_CHAIN_INSPECT_LAYER,
        errorKind: err.contractError ? "contract_rule" : "rpc_simulation_error",
        localErrorCode: null,
        contractError: err.contractError ?? null,
        observedAtUtc,
        timeVerified: false,
        message: err.message,
      };
    }
    if (err && typeof err === "object" && err.verificationFailed) {
      return {
        ok: false,
        layer: ON_CHAIN_INSPECT_LAYER,
        errorKind: "on_chain_verification_failed",
        localErrorCode: null,
        contractError: null,
        observedAtUtc,
        timeVerified: false,
        errors: [err.message],
        message: err.message,
      };
    }
    return {
      ok: false,
      layer: ON_CHAIN_INSPECT_LAYER,
      errorKind: "rpc_transport",
      localErrorCode: null,
      contractError: null,
      observedAtUtc,
      timeVerified: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Builds a raw unsigned Stellar Testnet TransactionEnvelope (`tx.signatures.length === 0`)
 * for a single planned MissionVault operation after looking up `sourceAccount` on RPC.
 * Never marks raw un-simulated XDR as `preparedUnsignedXdr` or `signableReady: true`.
 * @param {object} operation
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function prepareUnsignedOperation(operation, options = {}) {
  const opId = typeof operation?.opId === "string" ? operation.opId : null;
  const action = typeof operation?.action === "string" ? operation.action : null;
  const networkPassphrase =
    operation?.networkPassphrase ?? options.networkPassphrase ?? TESTNET_NETWORK_PASSPHRASE;

  if (
    (operation?.networkPassphrase !== undefined &&
      operation.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) ||
    (options.networkPassphrase !== undefined &&
      options.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE)
  ) {
    return localPlannerFailure(
      RPC_SIMULATION_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
      `Wrong networkPassphrase: expected ${TESTNET_NETWORK_PASSPHRASE}, got ${String(networkPassphrase)}.`,
      {
        opId,
        action,
        sourceAccount: operation?.sourceAccount ?? null,
        sourceAccountFunded: null,
        sourceAccountSequence: null,
        rawUnsignedXdr: null,
        preparedUnsignedXdr: null,
        signableReady: false,
        warnings: [],
        simulationDisclaimer: SIMULATION_DISCLAIMER,
        authDisclaimer: AUTH_DISCLAIMER,
      },
    );
  }

  const contractId = options.contractId ?? operation?.contractId;
  if (!isValidStrKey(contractId, "contract")) {
    return localPlannerFailure(
      RPC_SIMULATION_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
      "contractId must be a valid Soroban C... contract address.",
      {
        opId,
        action,
        sourceAccount: operation?.sourceAccount ?? null,
        sourceAccountFunded: null,
        sourceAccountSequence: null,
        rawUnsignedXdr: null,
        preparedUnsignedXdr: null,
        signableReady: false,
        warnings: [],
        simulationDisclaimer: SIMULATION_DISCLAIMER,
        authDisclaimer: AUTH_DISCLAIMER,
      },
    );
  }

  if (
    operation?.contractId !== undefined &&
    options.contractId !== undefined &&
    operation.contractId !== options.contractId
  ) {
    return localPlannerFailure(
      RPC_SIMULATION_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE,
      `Operation contractId (${operation.contractId}) differs from target contractId (${options.contractId}).`,
      {
        opId,
        action,
        sourceAccount: operation?.sourceAccount ?? null,
        sourceAccountFunded: null,
        sourceAccountSequence: null,
        rawUnsignedXdr: null,
        preparedUnsignedXdr: null,
        signableReady: false,
        warnings: [],
        simulationDisclaimer: SIMULATION_DISCLAIMER,
        authDisclaimer: AUTH_DISCLAIMER,
      },
    );
  }

  const sourceAccount =
    operation?.sourceAccount !== undefined ? operation.sourceAccount : operation?.actor;
  if (!isValidStrKey(sourceAccount, "account")) {
    return localPlannerFailure(
      RPC_SIMULATION_LAYER,
      LOCAL_PLANNER_ERRORS.LOCAL_INVALID_SOURCE_ACCOUNT,
      "sourceAccount must be a valid Stellar G... account key (C... contract IDs and S... seeds cannot sign transactions).",
      {
        opId,
        action,
        sourceAccount: typeof sourceAccount === "string" ? sourceAccount : null,
        sourceAccountFunded: null,
        sourceAccountSequence: null,
        rawUnsignedXdr: null,
        preparedUnsignedXdr: null,
        signableReady: false,
        warnings: [],
        simulationDisclaimer: SIMULATION_DISCLAIMER,
        authDisclaimer: AUTH_DISCLAIMER,
      },
    );
  }

  const encoded = encodeContractInvocation(operation);
  if (!encoded.ok) {
    return localPlannerFailure(RPC_SIMULATION_LAYER, encoded.code, encoded.message, {
      opId,
      action,
      sourceAccount,
      sourceAccountFunded: null,
      sourceAccountSequence: null,
      rawUnsignedXdr: null,
      preparedUnsignedXdr: null,
      signableReady: false,
      warnings: [],
      simulationDisclaimer: SIMULATION_DISCLAIMER,
      authDisclaimer: AUTH_DISCLAIMER,
    });
  }

  const server = resolveRpcServer(options);
  const accountCache = options.accountCache;
  let accountStatus = accountCache?.get(sourceAccount);

  if (!accountStatus) {
    try {
      const accountObj = await server.getAccount(sourceAccount);
      const seqStr =
        typeof accountObj?.sequenceNumber === "function"
          ? String(accountObj.sequenceNumber())
          : String(accountObj?.sequence ?? "");
      if (!/^\d+$/.test(seqStr)) {
        throw new Error(`Invalid account sequence returned for ${sourceAccount}: ${seqStr}`);
      }
      accountStatus = { funded: true, sequence: seqStr };
    } catch (err) {
      if (isAccountNotFoundError(err)) {
        accountStatus = { funded: false, sequence: null };
      } else {
        return {
          ok: false,
          layer: RPC_SIMULATION_LAYER,
          errorKind: "rpc_transport",
          localErrorCode: null,
          contractError: null,
          message: err instanceof Error ? err.message : String(err),
          opId,
          action,
          sourceAccount,
          sourceAccountFunded: null,
          sourceAccountSequence: null,
          rawUnsignedXdr: null,
          preparedUnsignedXdr: null,
          signableReady: false,
          warnings: [],
          simulationDisclaimer: SIMULATION_DISCLAIMER,
          authDisclaimer: AUTH_DISCLAIMER,
        };
      }
    }
    accountCache?.set(sourceAccount, accountStatus);
  }

  const sourceAccountFunded = accountStatus.funded;
  const sourceAccountSequence = accountStatus.sequence;
  const buildSequence = sourceAccountFunded ? sourceAccountSequence : "0";
  const warnings = [];
  if (!sourceAccountFunded) {
    warnings.push("Unfunded G... source account: XDR cannot be submitted on-chain as-is.");
  }

  const account = new Account(sourceAccount, buildSequence);
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(encoded.method, ...encoded.args))
    .setTimeout(30)
    .build();

  if (tx.signatures.length !== 0) {
    throw new Error("Security invariant violation: prepared transaction must remain unsigned.");
  }

  return {
    ok: true,
    layer: RPC_SIMULATION_LAYER,
    errorKind: null,
    localErrorCode: null,
    contractError: null,
    message: `Prepared raw unsigned ${encoded.method} envelope for ${sourceAccount}.`,
    opId,
    action,
    method: encoded.method,
    contractId,
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    sourceAccount,
    sourceAccountFunded,
    sourceAccountSequence,
    rawUnsignedXdr: tx.toXDR(),
    preparedUnsignedXdr: null,
    signableReady: false,
    warnings,
    simulationDisclaimer: SIMULATION_DISCLAIMER,
    authDisclaimer: AUTH_DISCLAIMER,
  };
}

function parseSorobanTransactionData(rawTxData) {
  if (!rawTxData) {
    return null;
  }
  if (typeof rawTxData === "string") {
    return xdr.SorobanTransactionData.fromXDR(rawTxData, "base64");
  }
  if (typeof rawTxData === "object" && typeof rawTxData.build === "function") {
    return rawTxData.build();
  }
  if (typeof rawTxData === "object" && rawTxData.resources !== undefined) {
    return rawTxData;
  }
  return null;
}

function assemblePreparedUnsignedXdr(
  rawUnsignedXdr,
  sim,
  { sourceAccountFunded, sourceAccountSequence, requiredAuthAddresses },
) {
  const blockReasons = [];
  if (!sourceAccountFunded || sourceAccountSequence === null) {
    blockReasons.push("Source account is not funded or missing current ledger sequence.");
  }
  if (!sim || typeof sim !== "object" || isSimulationFailure(sim) || !sim.result) {
    blockReasons.push("Simulation did not succeed with a valid result.");
  }
  if (sim?.restorePreamble != null) {
    blockReasons.push(
      "Simulation returned restorePreamble: archival state restoration is required before execution.",
    );
  }

  const feeStr =
    sim?.minResourceFee !== undefined && sim?.minResourceFee !== null
      ? String(sim.minResourceFee)
      : "";
  if (!/^\d+$/.test(feeStr) || BigInt(feeStr) <= 0n) {
    blockReasons.push("Missing or non-positive Soroban minResourceFee.");
  }

  if (!Array.isArray(requiredAuthAddresses) || requiredAuthAddresses.length === 0) {
    blockReasons.push("Simulation yielded empty or missing requiredAuthAddresses.");
  }

  let parsedTxData = null;
  try {
    parsedTxData = parseSorobanTransactionData(sim?.transactionData);
  } catch (err) {
    parsedTxData = null;
    blockReasons.push(
      `Corrupt Soroban transactionData XDR: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!parsedTxData) {
    if (!blockReasons.some((r) => r.startsWith("Corrupt Soroban"))) {
      blockReasons.push("Missing Soroban transactionData in simulation response.");
    }
  } else {
    try {
      const resources =
        typeof parsedTxData.resources === "function"
          ? parsedTxData.resources()
          : parsedTxData.resources;
      const footprint =
        typeof resources?.footprint === "function"
          ? resources.footprint()
          : resources?.footprint;
      const ro =
        typeof footprint?.readOnly === "function" ? footprint.readOnly() : footprint?.readOnly;
      const rw =
        typeof footprint?.readWrite === "function" ? footprint.readWrite() : footprint?.readWrite;
      const fpEntries =
        (Array.isArray(ro) ? ro.length : 0) + (Array.isArray(rw) ? rw.length : 0);
      if (fpEntries <= 0) {
        blockReasons.push("Simulation Soroban footprint is empty (0 readOnly/readWrite keys).");
      }
    } catch {
      blockReasons.push("Invalid Soroban transactionData resources/footprint structure.");
    }
  }

  if (blockReasons.length > 0) {
    return { ok: false, preparedUnsignedXdr: null, blockReasons };
  }

  try {
    const parsedBase = TransactionBuilder.fromXDR(rawUnsignedXdr, TESTNET_NETWORK_PASSPHRASE);
    const txDataB64 = parsedTxData.toXDR("base64");
    const looksRaw = rpc.Api.isSimulationRaw(sim);
    const assembleInput = looksRaw
      ? { ...sim, transactionData: txDataB64 }
      : { ...sim, transactionData: new SorobanDataBuilder(txDataB64) };
    const assembledTx = rpc.assembleTransaction(parsedBase, assembleInput).build();
    if (assembledTx.signatures.length !== 0) {
      return {
        ok: false,
        preparedUnsignedXdr: null,
        blockReasons: ["Security violation: assembled transaction unexpectedly carried signatures."],
      };
    }
    const preparedUnsignedXdr = assembledTx.toXDR();
    if (typeof preparedUnsignedXdr !== "string" || preparedUnsignedXdr === rawUnsignedXdr) {
      return {
        ok: false,
        preparedUnsignedXdr: null,
        blockReasons: ["assembleTransaction did not enrich raw unsigned XDR with Soroban data."],
      };
    }
    return { ok: true, preparedUnsignedXdr, blockReasons: [] };
  } catch (err) {
    return {
      ok: false,
      preparedUnsignedXdr: null,
      blockReasons: [
        `assembleTransaction failed: ${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }
}

/**
 * Internal simulation helper. `verifiedContext` is trusted ONLY when supplied internally
 * by `planMission` from a fresh `inspectContractState` snapshot; public callers must NEVER
 * bypass live RPC closeTime / atomic read / state verification.
 * @private
 */
async function simulatePlannedOperationInternal(operation, options = {}, verifiedContext = null) {
  const prep = await prepareUnsignedOperation(operation, options);
  if (!prep.ok) {
    return {
      ok: false,
      layer: RPC_SIMULATION_LAYER,
      opId: prep.opId,
      action: prep.action,
      sourceAccount: prep.sourceAccount,
      sourceAccountFunded: prep.sourceAccountFunded,
      sourceAccountSequence: prep.sourceAccountSequence,
      simulationOk: false,
      errorKind: prep.errorKind,
      localErrorCode: prep.localErrorCode,
      contractError: null,
      rawError: null,
      message: prep.message,
      minResourceFee: null,
      requiredAuthAddresses: null,
      rawUnsignedXdr: null,
      preparedUnsignedXdr: null,
      signableReady: false,
      assemblyBlockReasons: [prep.message],
      latestLedger: null,
      warnings: prep.warnings,
      simulationDisclaimer: SIMULATION_DISCLAIMER,
      authDisclaimer: AUTH_DISCLAIMER,
    };
  }

  const server = resolveRpcServer(options);

  const networkVerified = verifiedContext?.networkVerified === true;

  if (!networkVerified) {
    if (typeof server.getNetwork !== "function") {
      const msg =
        "Connected RPC server does not expose getNetwork(); refusing to verify network passphrase without RPC support (fail-closed).";
      return {
        ok: false,
        layer: RPC_SIMULATION_LAYER,
        opId: prep.opId,
        action: prep.action,
        sourceAccount: prep.sourceAccount,
        sourceAccountFunded: prep.sourceAccountFunded,
        sourceAccountSequence: prep.sourceAccountSequence,
        simulationOk: false,
        errorKind: "local_planner",
        localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
        contractError: null,
        rawError: null,
        message: msg,
        minResourceFee: null,
        requiredAuthAddresses: null,
        rawUnsignedXdr: prep.rawUnsignedXdr,
        preparedUnsignedXdr: null,
        signableReady: false,
        assemblyBlockReasons: [msg],
        latestLedger: null,
        warnings: prep.warnings,
        simulationDisclaimer: SIMULATION_DISCLAIMER,
        authDisclaimer: AUTH_DISCLAIMER,
      };
    }

    try {
      const net = await server.getNetwork();
      if (net?.passphrase !== TESTNET_NETWORK_PASSPHRASE) {
        const msg = `Connected RPC network passphrase mismatch: expected ${TESTNET_NETWORK_PASSPHRASE}, got ${String(net?.passphrase)}.`;
        return {
          ok: false,
          layer: RPC_SIMULATION_LAYER,
          opId: prep.opId,
          action: prep.action,
          sourceAccount: prep.sourceAccount,
          sourceAccountFunded: prep.sourceAccountFunded,
          sourceAccountSequence: prep.sourceAccountSequence,
          simulationOk: false,
          errorKind: "local_planner",
          localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
          contractError: null,
          rawError: null,
          message: msg,
          minResourceFee: null,
          requiredAuthAddresses: null,
          rawUnsignedXdr: prep.rawUnsignedXdr,
          preparedUnsignedXdr: null,
          signableReady: false,
          assemblyBlockReasons: [msg],
          latestLedger: null,
          warnings: prep.warnings,
          simulationDisclaimer: SIMULATION_DISCLAIMER,
          authDisclaimer: AUTH_DISCLAIMER,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        layer: RPC_SIMULATION_LAYER,
        opId: prep.opId,
        action: prep.action,
        sourceAccount: prep.sourceAccount,
        sourceAccountFunded: prep.sourceAccountFunded,
        sourceAccountSequence: prep.sourceAccountSequence,
        simulationOk: false,
        errorKind: "rpc_transport",
        localErrorCode: null,
        contractError: null,
        rawError: msg,
        message: msg,
        minResourceFee: null,
        requiredAuthAddresses: null,
        rawUnsignedXdr: prep.rawUnsignedXdr,
        preparedUnsignedXdr: null,
        signableReady: false,
        assemblyBlockReasons: [msg],
        latestLedger: null,
        warnings: prep.warnings,
        simulationDisclaimer: SIMULATION_DISCLAIMER,
        authDisclaimer: AUTH_DISCLAIMER,
      };
    }
  }

  const unsignedTx = TransactionBuilder.fromXDR(prep.rawUnsignedXdr, TESTNET_NETWORK_PASSPHRASE);
  if (unsignedTx.signatures.length !== 0) {
    throw new Error("Security invariant violation: simulated transaction must remain unsigned.");
  }

  let sim;
  try {
    sim = await server.simulateTransaction(unsignedTx);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      layer: RPC_SIMULATION_LAYER,
      opId: prep.opId,
      action: prep.action,
      sourceAccount: prep.sourceAccount,
      sourceAccountFunded: prep.sourceAccountFunded,
      sourceAccountSequence: prep.sourceAccountSequence,
      simulationOk: false,
      errorKind: "rpc_transport",
      localErrorCode: null,
      contractError: null,
      rawError: msg,
      message: msg,
      minResourceFee: null,
      requiredAuthAddresses: null,
      rawUnsignedXdr: prep.rawUnsignedXdr,
      preparedUnsignedXdr: null,
      signableReady: false,
      assemblyBlockReasons: [msg],
      latestLedger: null,
      warnings: prep.warnings,
      simulationDisclaimer: SIMULATION_DISCLAIMER,
      authDisclaimer: AUTH_DISCLAIMER,
    };
  }

  if (isSimulationFailure(sim)) {
    const rawError = typeof sim?.error === "string" ? sim.error : "Transaction simulation failed.";
    const contractError = parseHostContractError(rawError);
    const msg = contractError
      ? `Error(Contract, #${contractError.code}) — ${contractError.name}`
      : rawError;
    return {
      ok: false,
      layer: RPC_SIMULATION_LAYER,
      opId: prep.opId,
      action: prep.action,
      sourceAccount: prep.sourceAccount,
      sourceAccountFunded: prep.sourceAccountFunded,
      sourceAccountSequence: prep.sourceAccountSequence,
      simulationOk: false,
      errorKind: contractError ? "contract_rule" : "rpc_simulation_error",
      localErrorCode: null,
      contractError,
      rawError,
      message: msg,
      minResourceFee: null,
      requiredAuthAddresses: null,
      rawUnsignedXdr: prep.rawUnsignedXdr,
      preparedUnsignedXdr: null,
      signableReady: false,
      assemblyBlockReasons: [msg],
      latestLedger: sim?.latestLedger ?? null,
      warnings: prep.warnings,
      simulationDisclaimer: SIMULATION_DISCLAIMER,
      authDisclaimer: AUTH_DISCLAIMER,
    };
  }

  const minResourceFee =
    sim.minResourceFee !== undefined && sim.minResourceFee !== null && String(sim.minResourceFee) !== ""
      ? String(sim.minResourceFee)
      : null;
  const requiredAuthAddresses = extractRequiredAuthAddresses(sim, prep.sourceAccount);
  const assembled = assemblePreparedUnsignedXdr(prep.rawUnsignedXdr, sim, {
    sourceAccountFunded: prep.sourceAccountFunded,
    sourceAccountSequence: prep.sourceAccountSequence,
    requiredAuthAddresses,
  });

  let timeVerified = false;
  let ledgerCloseTime = null;
  let timeSource = "unverified_missing_close_time";
  let stateVerified = undefined;
  let atomicLedgerRead = undefined;

  if (verifiedContext !== null) {
    timeVerified = Boolean(verifiedContext.timeVerified);
    ledgerCloseTime = verifiedContext.ledgerCloseTime ?? null;
    timeSource =
      typeof verifiedContext.timeSource === "string"
        ? verifiedContext.timeSource
        : timeVerified
          ? "rpc_latest_ledger_close_time"
          : "unverified_missing_close_time";
    stateVerified = Boolean(verifiedContext.stateVerified);
    atomicLedgerRead = Boolean(verifiedContext.atomicLedgerRead);
  } else if (typeof server.getLatestLedger === "function") {
    try {
      const latestLedgerInfo = await server.getLatestLedger();
      if (latestLedgerInfo?.closeTime !== undefined && latestLedgerInfo?.closeTime !== null) {
        const parsedCt = toBigIntStrict(latestLedgerInfo.closeTime, "getLatestLedger.closeTime");
        if (parsedCt > 0n && parsedCt <= MAX_U64) {
          timeVerified = true;
          ledgerCloseTime = parsedCt.toString(10);
          timeSource = "rpc_latest_ledger_close_time";
        }
      }
    } catch {
      timeVerified = false;
      ledgerCloseTime = null;
      timeSource = "unverified_missing_close_time";
    }
  }

  const readinessBlocks = [...assembled.blockReasons];
  if (!timeVerified) {
    readinessBlocks.push(
      "Ledger closeTime is missing or UNVERIFIED; withholding signableReady/preparedUnsignedXdr.",
    );
  }
  if (stateVerified === false) {
    readinessBlocks.push("On-chain contract state was not verified.");
  }
  if (atomicLedgerRead === false) {
    readinessBlocks.push("On-chain read ledgers were missing or spanned multiple ledgers (non-atomic).");
  }

  const signableReady =
    assembled.ok &&
    timeVerified === true &&
    stateVerified !== false &&
    atomicLedgerRead !== false;

  const preparedUnsignedXdr = signableReady ? assembled.preparedUnsignedXdr : null;
  const readinessScope = signableReady
    ? stateVerified === true
      ? "verified_state_and_time"
      : "assembled_with_verified_ledger_time"
    : assembled.ok
      ? "assembled_only_unverified_time_or_state"
      : "not_assembled";

  const warnings = [...prep.warnings];
  for (const reason of readinessBlocks) {
    if (!warnings.includes(reason)) {
      warnings.push(reason);
    }
  }

  return {
    ok: true,
    layer: RPC_SIMULATION_LAYER,
    executionMode: "independent_single_tx_probe",
    batchExecutable: false,
    replanRequiredAfterEachSubmission: true,
    opId: prep.opId,
    action: prep.action,
    sourceAccount: prep.sourceAccount,
    sourceAccountFunded: prep.sourceAccountFunded,
    sourceAccountSequence: prep.sourceAccountSequence,
    simulationOk: true,
    envelopeAssembled: assembled.ok,
    timeVerified,
    timeSource,
    ledgerCloseTime,
    readinessScope,
    errorKind: null,
    localErrorCode: null,
    contractError: null,
    rawError: null,
    message: signableReady
      ? `RPC simulation succeeded and assembled ${prep.method} (${readinessScope}).`
      : `RPC simulation succeeded for ${prep.method}, but readiness was withheld (${readinessScope}): ${readinessBlocks.join("; ")}`,
    minResourceFee,
    requiredAuthAddresses,
    rawUnsignedXdr: prep.rawUnsignedXdr,
    preparedUnsignedXdr,
    signableReady,
    assemblyBlockReasons: readinessBlocks,
    latestLedger: sim.latestLedger ?? null,
    warnings,
    simulationDisclaimer: SIMULATION_DISCLAIMER,
    authDisclaimer: AUTH_DISCLAIMER,
  };
}

/**
 * Public wrapper: prepares an unsigned Stellar Testnet transaction and runs Soroban RPC
 * `simulateTransaction`. Always verifies both RPC network passphrase (`getNetwork()`,
 * fail-closed) and ledger `closeTime` itself via RPC, ignoring caller-supplied verification
 * flags (`networkVerified`, `timeVerified`, `stateVerified`, `atomicLedgerRead`).
 * A single-probe assembled `preparedUnsignedXdr` is NOT proof of verified on-chain contract
 * state or cryptographic authorization. Never signs or submits transactions.
 * @param {object} operation
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function simulatePlannedOperation(operation, options = {}) {
  const sanitizedOptions = {
    contractId: options?.contractId,
    networkPassphrase: options?.networkPassphrase,
    rpcUrl: options?.rpcUrl,
    server: options?.server,
    timeoutMs: options?.timeoutMs,
    accountCache: options?.accountCache,
  };
  return simulatePlannedOperationInternal(operation, sanitizedOptions, null);
}

function buildSandboxStateFromOnChain(contractId, onChainState) {
  return createSandboxState({
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    contractId,
    assetContractId: onChainState.assetContractId,
    owner: onChainState.status.owner,
    manager: onChainState.status.manager,
    missionExpiry: onChainState.status.missionExpiry,
    now: onChainState.ledgerCloseTime ?? "0",
    currentLedger: onChainState.latestLedger,
    status: onChainState.status.status,
    funded: onChainState.status.fundedStroops,
    spent: onChainState.status.spentStroops,
    unlocked: onChainState.status.unlockedStroops,
    activeAllocated: onChainState.status.activeAllocatedStroops,
    refunded: onChainState.status.refundedStroops,
    grantCount: onChainState.status.grantCount,
    approvedPairs: onChainState.approvedPairs,
    grants: onChainState.grants.map((g) => ({
      grantId: g.grantId,
      agent: g.agent,
      vendor: g.vendor,
      cap: g.capStroops,
      spent: g.spentStroops,
      maxPerPayment: g.maxPerPaymentStroops,
      expiry: g.expiry,
      revoked: g.revoked,
    })),
    paidInvoices: onChainState.paidInvoices,
  });
}

function summarizeRpcSimulations(simResults) {
  let succeededCount = 0;
  let failedCount = 0;
  let localErrorCount = 0;
  let contractErrorCount = 0;
  let rpcErrorCount = 0;
  let signableReadyCount = 0;

  for (const res of simResults) {
    if (res.simulationOk) {
      succeededCount += 1;
      if (res.signableReady) signableReadyCount += 1;
    } else {
      failedCount += 1;
      if (res.errorKind === "local_planner") localErrorCount += 1;
      else if (res.errorKind === "contract_rule") contractErrorCount += 1;
      else rpcErrorCount += 1;
    }
  }

  return {
    totalOperations: simResults.length,
    succeededCount,
    failedCount,
    localErrorCount,
    contractErrorCount,
    rpcErrorCount,
    signableReadyCount,
  };
}

/**
 * Plans a MissionVault manifest with strict separation across:
 * 1) `onChainState` (live RPC readback or null when offline)
 * 2) `localPreflight` (`layer: "local_preflight"` via `simulateMissionPlan`)
 * 3) `rpcSimulations` (`layer: "rpc_simulation"` array per op, or null when offline / `simulateTransactions: false`)
 * plus `unsupportedLocalErrors` directly from `UNSUPPORTED_IN_LOCAL_ENGINE`.
 * @param {unknown} rawManifest
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function planMission(rawManifest, options = {}) {
  const offline = options.offline === true;
  const simulateTransactions = !offline && options.simulateTransactions !== false;
  const rpcUrl = options.rpcUrl ?? DEFAULT_TESTNET_RPC_URL;

  const validation = validateMissionManifest(rawManifest);

  if (!validation.ok) {
    const rawPreflight = simulateMissionPlan(rawManifest, {
      initialState: options.initialState,
      currentLedger: options.currentLedger,
      now: options.now,
      stopOnFailure: options.stopOnFailure,
    });
    const localPreflight = jsonSafe({
      layer: rawPreflight.verificationLayer,
      ...rawPreflight,
    });

    return {
      ok: false,
      schemaVersion:
        typeof rawManifest?.schemaVersion === "string" ? rawManifest.schemaVersion : null,
      networkPassphrase:
        typeof rawManifest?.networkPassphrase === "string" ? rawManifest.networkPassphrase : null,
      contractId: typeof rawManifest?.contractId === "string" ? rawManifest.contractId : null,
      offline,
      simulateTransactions,
      onChainState: null,
      localPreflight,
      rpcSimulations: null,
      unsupportedLocalErrors: UNSUPPORTED_IN_LOCAL_ENGINE,
    };
  }

  const manifest = validation.manifest;

  if (
    !offline &&
    (options.initialState !== undefined ||
      options.now !== undefined ||
      options.currentLedger !== undefined)
  ) {
    const code =
      options.now !== undefined
        ? LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP
        : LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE;
    const msg =
      "Online planning derives initialState, currentLedger, and now exclusively from live RPC; caller overrides are permitted only in offline mode.";
    return {
      ok: false,
      schemaVersion: manifest.schemaVersion,
      networkPassphrase: manifest.networkPassphrase,
      contractId: manifest.contractId,
      offline,
      simulateTransactions,
      onChainState: null,
      localPreflight: {
        layer: "local_preflight",
        ok: false,
        verificationLayer: "local_preflight",
        errorKind: "local_planner",
        localErrorCode: code,
        contractError: null,
        message: msg,
        validationErrors: [],
        anchorCheck: null,
        initialState: null,
        finalState: null,
        steps: [],
        summary: {
          totalOperations: manifest.operations.length,
          succeededCount: 0,
          failedCount: 0,
          localErrorCount: 1,
          contractErrorCount: 0,
          invariantOk: false,
        },
      },
      rpcSimulations: null,
      unsupportedLocalErrors: UNSUPPORTED_IN_LOCAL_ENGINE,
    };
  }

  const manifestInvoiceIds = manifest.operations
    .filter((op) => op.action === "pay" && typeof op.invoiceId === "string")
    .map((op) => op.invoiceId);

  let onChainState = null;
  if (!offline) {
    onChainState = await inspectContractState({
      contractId: manifest.contractId,
      assetContractId: manifest.assetContractId,
      expectedOwner: manifest.actors.owner.address,
      expectedManager: manifest.actors.manager.address,
      expectedMissionExpiry: options.expectedMissionExpiry ?? manifest.missionExpiry,
      invoiceIds: manifestInvoiceIds,
      sourceAccount: manifest.actors.owner.address,
      networkPassphrase: manifest.networkPassphrase,
      rpcUrl,
      server: options.server,
      timeoutMs: options.timeoutMs,
    });
  }

  let initialState = offline ? options.initialState : undefined;
  let currentLedger = offline ? options.currentLedger : undefined;
  let now = offline ? options.now : undefined;

  if (onChainState?.ok) {
    initialState = buildSandboxStateFromOnChain(manifest.contractId, onChainState);
    currentLedger = onChainState.latestLedger;
    if (onChainState.ledgerCloseTime !== null) {
      now = onChainState.ledgerCloseTime;
    }
  }

  const rawPreflight = simulateMissionPlan(rawManifest, {
    initialState,
    currentLedger,
    now,
    stopOnFailure: options.stopOnFailure,
    lockLiveClock: !offline,
  });
  const localPreflight = jsonSafe({
    layer: rawPreflight.verificationLayer,
    ...rawPreflight,
  });

  const blockReasons = [];
  if (!offline) {
    if (!onChainState?.ok) {
      blockReasons.push(onChainState?.message ?? "Live on-chain state verification failed.");
    } else {
      if (!onChainState.timeVerified) {
        blockReasons.push(
          "Ledger closeTime was missing/UNVERIFIED from RPC getLatestLedger; readiness withheld.",
        );
      }
      if (!onChainState.allReadLedgersPresent || !onChainState.atomicLedgerRead) {
        blockReasons.push(
          "On-chain RPC read calls had missing or mixed ledger sequences (non-atomic readback); readiness withheld.",
        );
      }
    }
    if (rawPreflight.anchorCheck && !rawPreflight.anchorCheck.ok) {
      blockReasons.push(
        `Stale expectedStateAnchor: ${rawPreflight.anchorCheck.reasons.join("; ")}`,
      );
    }
    if (localPreflight.localErrorCode === LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP) {
      blockReasons.push(localPreflight.message);
    }
  }

  let rpcSimulations = null;
  if (simulateTransactions && onChainState?.ok) {
    const server = resolveRpcServer({
      server: options.server,
      rpcUrl,
      timeoutMs: options.timeoutMs,
    });
    const accountCache = new Map();
    const simResults = [];

    for (let i = 0; i < manifest.operations.length; i += 1) {
      const op = manifest.operations[i];
      const simRes = await simulatePlannedOperationInternal(
        op,
        {
          contractId: manifest.contractId,
          networkPassphrase: manifest.networkPassphrase,
          server,
          accountCache,
        },
        {
          networkVerified: true,
          timeVerified: onChainState.timeVerified,
          timeSource: onChainState.timeSource,
          ledgerCloseTime: onChainState.ledgerCloseTime,
          stateVerified: onChainState.ok,
          atomicLedgerRead: Boolean(
            onChainState.allReadLedgersPresent && onChainState.atomicLedgerRead,
          ),
        },
      );

      const sharesSourceAccountSequenceWith = manifest.operations
        .filter((other, idx) => idx !== i && other.sourceAccount === op.sourceAccount)
        .map((other) => other.opId);

      const finalSimRes =
        blockReasons.length > 0
          ? {
              ...simRes,
              preparedUnsignedXdr: null,
              signableReady: false,
              assemblyBlockReasons: [
                ...(simRes.assemblyBlockReasons ?? []),
                ...blockReasons.filter((b) => !(simRes.assemblyBlockReasons ?? []).includes(b)),
              ],
              warnings: [
                ...(simRes.warnings ?? []),
                ...blockReasons.filter((b) => !(simRes.warnings ?? []).includes(b)),
              ],
            }
          : simRes;

      simResults.push({
        index: i,
        ...finalSimRes,
        sharesSourceAccountSequenceWith,
      });
    }

    rpcSimulations = {
      layer: RPC_SIMULATION_LAYER,
      executionMode: "independent_single_tx_probes",
      batchExecutable: false,
      replanRequiredAfterEachSubmission: true,
      sequenceNote:
        "All RPC simulations are independent single-tx probes evaluated against one fetched ledger view. Transactions sharing a sourceAccount reuse one sequence number and cannot be submitted as a batch; replan after each confirmed transaction.",
      simulationDisclaimer: SIMULATION_DISCLAIMER,
      authDisclaimer: AUTH_DISCLAIMER,
      operations: simResults,
      summary: summarizeRpcSimulations(simResults),
    };
  }

  const onChainOk = offline
    ? true
    : Boolean(onChainState?.ok && onChainState?.timeVerified);
  const rpcOk = !rpcSimulations || rpcSimulations.summary.failedCount === 0;

  return {
    ok: Boolean(onChainOk && localPreflight.ok && rpcOk),
    schemaVersion: manifest.schemaVersion,
    networkPassphrase: manifest.networkPassphrase,
    contractId: manifest.contractId,
    offline,
    simulateTransactions,
    onChainState,
    localPreflight,
    rpcSimulations,
    unsupportedLocalErrors: UNSUPPORTED_IN_LOCAL_ENGINE,
  };
}
