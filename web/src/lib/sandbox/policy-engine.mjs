// Pure browser-safe ESM policy sandbox for Float402 MissionVault v2.
// Zero Node built-ins, zero external SDK imports, zero floating-point token math.

export const DECIMALS = 7;
export const STROOPS_PER_UNIT = 10_000_000n;
export const MAX_I128 = (1n << 127n) - 1n;
export const MAX_GRANTS = 32;
export const MAX_APPROVED_PAIRS = 64;
export const TESTNET_NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
export const VERIFICATION_LAYER = "local_preflight";
export const SUPPORTED_SCHEMA_VERSIONS = Object.freeze(["1", "1.0", "float402.mission.v1"]);

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const VERSION_BYTE_ACCOUNT_ID = 6 << 3; // 'G' Ed25519 public key (48)
const VERSION_BYTE_CONTRACT = 2 << 3; // 'C' Soroban contract ID (16)
const MAX_U64 = 18_446_744_073_709_551_615n;

/** @type {typeof import("./policy-engine.d.ts").CONTRACT_ERRORS} */
export const CONTRACT_ERRORS = Object.freeze({
  1: Object.freeze({
    code: 1,
    name: "NotInitialized",
    description: "MissionVault instance storage has not been initialized.",
  }),
  2: Object.freeze({
    code: 2,
    name: "InvalidConstructor",
    description: "Constructor addresses must be distinct and mission_expiry must exceed ledger time.",
  }),
  3: Object.freeze({
    code: 3,
    name: "MissionClosed",
    description: "Mission is permanently closed.",
  }),
  4: Object.freeze({
    code: 4,
    name: "MissionNotActive",
    description: "Mission status must be Active (1) for this operation.",
  }),
  5: Object.freeze({
    code: 5,
    name: "MissionExpired",
    description: "Current timestamp is at or past mission_expiry.",
  }),
  6: Object.freeze({
    code: 6,
    name: "InvalidAmount",
    description: "Amount, grant cap, or max_per_payment must be strictly greater than zero.",
  }),
  7: Object.freeze({
    code: 7,
    name: "InsufficientUnlocked",
    description: "Requested grant cap exceeds unlocked mission reserve.",
  }),
  8: Object.freeze({
    code: 8,
    name: "GrantAlreadyExists",
    description: "A grant with this grant_id already exists on this mission.",
  }),
  9: Object.freeze({
    code: 9,
    name: "GrantNotFound",
    description: "No grant exists for the specified grant_id.",
  }),
  10: Object.freeze({
    code: 10,
    name: "GrantRevoked",
    description: "Target grant has been permanently revoked.",
  }),
  11: Object.freeze({
    code: 11,
    name: "GrantExpired",
    description: "Current timestamp is at or past grant.expiry.",
  }),
  12: Object.freeze({
    code: 12,
    name: "InvalidGrantParams",
    description: "Grant or pair parameters violate bounds, expiry, or role isolation rules.",
  }),
  13: Object.freeze({
    code: 13,
    name: "InvalidVendor",
    description: "Payment vendor does not match grant.vendor.",
  }),
  14: Object.freeze({
    code: 14,
    name: "ExceedsMaxPerPayment",
    description: "Payment amount exceeds grant.max_per_payment.",
  }),
  15: Object.freeze({
    code: 15,
    name: "ExceedsGrantRemaining",
    description: "Payment amount exceeds remaining unspent grant cap.",
  }),
  16: Object.freeze({
    code: 16,
    name: "InvoiceAlreadyPaid",
    description: "32-byte invoice_id has already been paid on this mission.",
  }),
  17: Object.freeze({
    code: 17,
    name: "ArithmeticOverflow",
    description: "Checked on-chain i128 or u32 arithmetic overflowed.",
  }),
  18: Object.freeze({
    code: 18,
    name: "AlreadyRevoked",
    description: "Grant is already revoked.",
  }),
  19: Object.freeze({
    code: 19,
    name: "MaxGrantsReached",
    description: "Mission lifetime cumulative grant limit (MAX_GRANTS = 32) reached.",
  }),
  20: Object.freeze({
    code: 20,
    name: "TokenTransferMismatch",
    description: "SAC token balance delta did not match the expected transfer amount.",
  }),
  21: Object.freeze({
    code: 21,
    name: "PairNotApproved",
    description: "(agent, vendor) pair is not currently approved by the Owner.",
  }),
  22: Object.freeze({
    code: 22,
    name: "PairAlreadyApproved",
    description: "(agent, vendor) pair is already approved.",
  }),
  23: Object.freeze({
    code: 23,
    name: "MaxApprovedPairsReached",
    description: "Active approved pairs limit (MAX_APPROVED_PAIRS = 64) reached.",
  }),
});

/** @type {typeof import("./policy-engine.d.ts").CONTRACT_ERROR_BY_NAME} */
export const CONTRACT_ERROR_BY_NAME = Object.freeze(
  Object.values(CONTRACT_ERRORS).reduce((acc, entry) => {
    acc[entry.name] = entry;
    return acc;
  }, /** @type {Record<string, typeof CONTRACT_ERRORS[keyof typeof CONTRACT_ERRORS]>} */ ({})),
);

/** @type {typeof import("./policy-engine.d.ts").UNSUPPORTED_IN_LOCAL_ENGINE} */
export const UNSUPPORTED_IN_LOCAL_ENGINE = Object.freeze([
  Object.freeze({
    code: 1,
    name: "NotInitialized",
    reason:
      "Local preflight operates on an explicitly supplied or freshly modeled MissionState; proving whether a deployed Soroban instance actually holds initialized DataKey::Mission storage requires Soroban RPC inspection.",
  }),
  Object.freeze({
    code: 2,
    name: "InvalidConstructor",
    reason:
      "__constructor runs once at deployment (createContractV2) against live ledger timestamp; local preflight models post-deployment calls rather than contract deployment transactions.",
  }),
  Object.freeze({
    code: 17,
    name: "ArithmeticOverflow",
    reason:
      "JavaScript BigInt uses arbitrary precision whereas on-chain Soroban contract accounting enforces bounded Rust i128/u32 checked arithmetic; overflow boundaries are proved only by Soroban execution.",
  }),
  Object.freeze({
    code: 20,
    name: "TokenTransferMismatch",
    reason:
      "Local preflight models MissionVault state without executing the external Stellar Asset Contract (SAC); real token balances, trustline flags, issuer freeze/clawback, and transfer deltas require Soroban RPC simulation or on-chain settlement.",
  }),
]);

/** @type {typeof import("./policy-engine.d.ts").LOCAL_PLANNER_ERRORS} */
export const LOCAL_PLANNER_ERRORS = Object.freeze({
  LOCAL_MALFORMED_MANIFEST: "LOCAL_MALFORMED_MANIFEST",
  LOCAL_INVALID_AMOUNT: "LOCAL_INVALID_AMOUNT",
  LOCAL_ARITHMETIC_OVERFLOW: "LOCAL_ARITHMETIC_OVERFLOW",
  LOCAL_INVALID_ADDRESS: "LOCAL_INVALID_ADDRESS",
  LOCAL_INVALID_SOURCE_ACCOUNT: "LOCAL_INVALID_SOURCE_ACCOUNT",
  LOCAL_WRONG_NETWORK: "LOCAL_WRONG_NETWORK",
  LOCAL_INVALID_INVOICE_ID: "LOCAL_INVALID_INVOICE_ID",
  LOCAL_INVALID_GRANT_ID: "LOCAL_INVALID_GRANT_ID",
  LOCAL_INVALID_TIMESTAMP: "LOCAL_INVALID_TIMESTAMP",
  LOCAL_WRONG_ACTOR: "LOCAL_WRONG_ACTOR",
  LOCAL_STALE_STATE: "LOCAL_STALE_STATE",
  LOCAL_UNKNOWN_ACTION: "LOCAL_UNKNOWN_ACTION",
});

/** @type {typeof import("./policy-engine.d.ts").LOCAL_PLANNER_ERROR_DESCRIPTIONS} */
export const LOCAL_PLANNER_ERROR_DESCRIPTIONS = Object.freeze({
  LOCAL_MALFORMED_MANIFEST:
    "Manifest or operation is missing required fields, uses invalid schema version, or has malformed structure.",
  LOCAL_INVALID_AMOUNT:
    "Amount, cap, maxPerPayment, or budget is not a valid non-negative 7-decimal value within Rust i128 bounds.",
  LOCAL_ARITHMETIC_OVERFLOW:
    "Cumulative balance or accounting addition would exceed bounded i128 storage limits.",
  LOCAL_INVALID_ADDRESS:
    "Address is not a valid Stellar StrKey with matching CRC16-XModem checksum and expected key type.",
  LOCAL_INVALID_SOURCE_ACCOUNT:
    "Transaction sourceAccount must be a signable Stellar G... account key (C... contract IDs and malformed keys cannot sign).",
  LOCAL_WRONG_NETWORK:
    "Manifest or operation networkPassphrase does not match Stellar Testnet ('Test SDF Network ; September 2015').",
  LOCAL_INVALID_INVOICE_ID:
    "Invoice identifier must be exactly 64 hex characters (32 bytes, no 0x prefix).",
  LOCAL_INVALID_GRANT_ID:
    "Grant identifier must match ^[A-Za-z0-9_]{1,32}$ (Soroban Symbol format).",
  LOCAL_INVALID_TIMESTAMP:
    "Timestamp violates monotonic clock rules, manifest evaluation bounds, or live RPC clock lock.",
  LOCAL_WRONG_ACTOR:
    "Source account does not match the authorized role or declared actorAlias required for this operation.",
  LOCAL_STALE_STATE:
    "Current sandbox state, contractId, or ledger contradicts manifest expectedStateAnchor.",
  LOCAL_UNKNOWN_ACTION:
    "Operation action is not one of approve_pair, revoke_pair, fund, grant, pay, revoke, or close.",
});

function checkedAddI128(a, b) {
  if (typeof a !== "bigint" || typeof b !== "bigint" || a < 0n || b < 0n || a > MAX_I128 || b > MAX_I128) {
    return { ok: false, value: 0n };
  }
  const sum = a + b;
  if (sum > MAX_I128) {
    return { ok: false, value: 0n };
  }
  return { ok: true, value: sum };
}

const SUPPORTED_ACTIONS = new Set([
  "approve_pair",
  "revoke_pair",
  "fund",
  "grant",
  "pay",
  "revoke",
  "close",
]);

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeBase32StrKey(str) {
  if (typeof str !== "string" || str.length !== 56 || !/^[A-Z2-7]{56}$/.test(str)) {
    return null;
  }
  const out = new Uint8Array(35);
  let bits = 0;
  let value = 0;
  let offset = 0;
  for (let i = 0; i < str.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(str[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out[offset] = (value >>> (bits - 8)) & 0xff;
      offset += 1;
      bits -= 8;
    }
  }
  if (bits !== 0 || offset !== 35) {
    return null;
  }
  return out;
}

function crc16XModem(bytes) {
  let crc = 0x0000;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * Validates a Stellar StrKey (`"account"` for `G...`, `"contract"` for `C...`)
 * using RFC4648 base32 decoding and CRC16-XModem checksum verification.
 * @param {unknown} addr
 * @param {import("./policy-engine.d.ts").StrKeyKind} kind
 * @returns {addr is string}
 */
export function isValidStrKey(addr, kind) {
  if (kind !== "account" && kind !== "contract") {
    return false;
  }
  const decoded = decodeBase32StrKey(addr);
  if (!decoded) return false;
  const expectedVersion = kind === "account" ? VERSION_BYTE_ACCOUNT_ID : VERSION_BYTE_CONTRACT;
  if (decoded[0] !== expectedVersion) return false;
  const expectedCrc = crc16XModem(decoded.subarray(0, 33));
  const actualCrc = decoded[33] | (decoded[34] << 8);
  return expectedCrc === actualCrc;
}

function isValidEntityStrKey(addr) {
  return isValidStrKey(addr, "account") || isValidStrKey(addr, "contract");
}

/**
 * Validates a 32-byte invoice ID formatted as 64 hex characters without `0x`.
 * @param {unknown} hex
 * @returns {hex is string}
 */
export function isValidInvoiceHex(hex) {
  return typeof hex === "string" && /^[0-9a-fA-F]{64}$/.test(hex);
}

/**
 * Validates a Soroban Symbol grant ID (`^[A-Za-z0-9_]{1,32}$`).
 * @param {unknown} id
 * @returns {id is string}
 */
export function isValidGrantId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_]{1,32}$/.test(id);
}

/**
 * Parses an integer/decimal string (up to 7 decimal places) or non-negative bigint
 * into integer stroops (`1 unit = 10_000_000n stroops`).
 * Strictly rejects JS number floats, negatives, NaN, scientific notation, >7 decimals, and whitespace.
 * @param {string | bigint} val
 * @returns {bigint}
 */
export function parseDecimalToStroops(val) {
  if (typeof val === "bigint") {
    if (val < 0n || val > MAX_I128) {
      throw new Error(
        "LOCAL_INVALID_AMOUNT: Stroops value must be within non-negative Rust i128 bounds.",
      );
    }
    return val;
  }
  if (typeof val !== "string") {
    throw new Error(
      `LOCAL_INVALID_AMOUNT: Expected decimal string or non-negative bigint, got ${typeof val}.`,
    );
  }
  if (!/^\d+(?:\.\d{1,7})?$/.test(val)) {
    throw new Error(`LOCAL_INVALID_AMOUNT: Invalid 7-decimal string ${JSON.stringify(val)}.`);
  }
  const parts = val.split(".");
  const wholePart = parts[0];
  const fracPart = parts[1] ?? "";
  const paddedFrac = fracPart.padEnd(DECIMALS, "0");
  const stroops = BigInt(wholePart) * STROOPS_PER_UNIT + BigInt(paddedFrac);
  if (stroops > MAX_I128) {
    throw new Error(
      `LOCAL_INVALID_AMOUNT: Converted stroops (${stroops.toString()}) exceeds MAX_I128.`,
    );
  }
  return stroops;
}

/**
 * Formats bigint stroops into an exact, unrounded decimal string (2..7 decimal places, no commas).
 * @param {bigint} stroops
 * @returns {string}
 */
export function formatStroopsToDecimal(stroops) {
  if (typeof stroops !== "bigint") {
    throw new TypeError(`Expected bigint stroops, got ${typeof stroops}.`);
  }
  const negative = stroops < 0n;
  const magnitude = negative ? -stroops : stroops;
  const whole = (magnitude / STROOPS_PER_UNIT).toString(10);
  const frac = (magnitude % STROOPS_PER_UNIT).toString(10).padStart(DECIMALS, "0");
  const trimmed = frac.replace(/0+$/, "");
  const paddedMin2 = trimmed.length < 2 ? trimmed.padEnd(2, "0") : trimmed;
  return `${negative ? "-" : ""}${whole}.${paddedMin2}`;
}

function parseStrictNonNegIntegerStroops(val, fieldName) {
  let out;
  if (typeof val === "bigint") {
    if (val < 0n) {
      throw new Error(`LOCAL_INVALID_AMOUNT: Negative stroops for ${fieldName}.`);
    }
    out = val;
  } else if (typeof val === "number") {
    if (!Number.isSafeInteger(val) || val < 0) {
      throw new Error(`LOCAL_INVALID_AMOUNT: Invalid integer number for ${fieldName}.`);
    }
    out = BigInt(val);
  } else if (typeof val === "string") {
    if (!/^\d+$/.test(val)) {
      throw new Error(`LOCAL_INVALID_AMOUNT: Invalid integer stroops string for ${fieldName}.`);
    }
    out = BigInt(val);
  } else {
    throw new Error(`LOCAL_INVALID_AMOUNT: Missing or invalid stroops for ${fieldName}.`);
  }
  if (out > MAX_I128) {
    throw new Error(`LOCAL_INVALID_AMOUNT: ${fieldName} exceeds MAX_I128.`);
  }
  return out;
}

function parseDualStroopsField(rawStroops, rawDecimal, stroopsKey, decimalKey) {
  const hasStroops = rawStroops !== undefined;
  const hasDecimal = rawDecimal !== undefined;
  if (!hasStroops && !hasDecimal) {
    return { ok: false, code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, value: null, message: `Missing ${stroopsKey} or ${decimalKey}.` };
  }
  let parsedStroops = null;
  let parsedDecimal = null;
  if (hasStroops) {
    try {
      parsedStroops = parseStrictNonNegIntegerStroops(rawStroops, stroopsKey);
    } catch (err) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        value: null,
        message: err instanceof Error ? err.message : `Invalid ${stroopsKey}.`,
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
        message: err instanceof Error ? err.message : `Invalid ${decimalKey}.`,
      };
    }
  }
  if (parsedStroops !== null && parsedDecimal !== null && parsedStroops !== parsedDecimal) {
    return {
      ok: false,
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
      value: null,
      message: `${stroopsKey} (${parsedStroops}) contradicts ${decimalKey} (${parsedDecimal}).`,
    };
  }
  return { ok: true, code: null, value: parsedStroops ?? parsedDecimal, message: "" };
}

function parseMaxPerPaymentFields(obj, pathPrefix) {
  const fieldSpecs = [
    { key: "maxPerPaymentStroops", kind: "stroops" },
    { key: "max_per_payment_stroops", kind: "stroops" },
    { key: "maxPerPayment", kind: "decimal" },
    { key: "max_per_payment", kind: "decimal" },
  ];
  const parsed = [];
  for (const spec of fieldSpecs) {
    if (obj[spec.key] === undefined) continue;
    const fullName = pathPrefix ? `${pathPrefix}.${spec.key}` : spec.key;
    try {
      const value =
        spec.kind === "stroops"
          ? parseStrictNonNegIntegerStroops(obj[spec.key], fullName)
          : parseDecimalToStroops(obj[spec.key]);
      parsed.push({ key: spec.key, fullName, value });
    } catch (err) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        value: null,
        message: err instanceof Error ? err.message : `Invalid ${fullName}.`,
      };
    }
  }
  if (parsed.length === 0) {
    return {
      ok: false,
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      value: null,
      message: `Missing ${pathPrefix ? `${pathPrefix}.` : ""}maxPerPaymentStroops, max_per_payment_stroops, maxPerPayment, or max_per_payment.`,
    };
  }
  const first = parsed[0];
  for (let i = 1; i < parsed.length; i += 1) {
    if (parsed[i].value !== first.value) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        value: null,
        message: `${first.fullName} (${first.value}) contradicts ${parsed[i].fullName} (${parsed[i].value}).`,
      };
    }
  }
  return { ok: true, code: null, value: first.value, message: "" };
}

function parseU64Timestamp(val, fieldName) {
  let out;
  if (typeof val === "bigint") {
    out = val;
  } else if (typeof val === "number") {
    if (!Number.isSafeInteger(val) || val < 0) {
      return { ok: false, value: null, message: `Invalid u64 timestamp for ${fieldName}.` };
    }
    out = BigInt(val);
  } else if (typeof val === "string" && /^\d+$/.test(val)) {
    out = BigInt(val);
  } else {
    return { ok: false, value: null, message: `Invalid u64 timestamp for ${fieldName}.` };
  }
  if (out < 0n || out > MAX_U64) {
    return { ok: false, value: null, message: `Out-of-range u64 timestamp for ${fieldName}.` };
  }
  return { ok: true, value: out, message: "" };
}

function parseSafeNonNegInt(val, fieldName) {
  if (typeof val === "number") {
    if (!Number.isSafeInteger(val) || val < 0) {
      return { ok: false, value: null, message: `Invalid non-negative integer for ${fieldName}.` };
    }
    return { ok: true, value: val, message: "" };
  }
  if (typeof val === "bigint") {
    if (val < 0n || val > BigInt(Number.MAX_SAFE_INTEGER)) {
      return { ok: false, value: null, message: `Out-of-range integer for ${fieldName}.` };
    }
    return { ok: true, value: Number(val), message: "" };
  }
  if (typeof val === "string" && /^\d+$/.test(val)) {
    const n = Number(val);
    if (!Number.isSafeInteger(n)) {
      return { ok: false, value: null, message: `Out-of-range integer for ${fieldName}.` };
    }
    return { ok: true, value: n, message: "" };
  }
  return { ok: false, value: null, message: `Invalid non-negative integer for ${fieldName}.` };
}

function localFailure(code, message, extra = {}) {
  return Object.freeze({
    ok: false,
    verificationLayer: VERIFICATION_LAYER,
    errorKind: "local_planner",
    localErrorCode: code,
    contractError: null,
    message,
    ...extra,
  });
}

function contractFailure(code, message, extra = {}) {
  const errMeta = CONTRACT_ERRORS[code];
  return Object.freeze({
    ok: false,
    verificationLayer: VERIFICATION_LAYER,
    errorKind: "contract_rule",
    localErrorCode: null,
    contractError: Object.freeze({ code: errMeta.code, name: errMeta.name }),
    message: message ?? `Error(Contract, #${errMeta.code}) — ${errMeta.name}: ${errMeta.description}`,
    ...extra,
  });
}

function parseActorEntry(rawActor, defaultAlias, fieldPath, errors) {
  if (typeof rawActor === "string") {
    if (!isValidStrKey(rawActor, "account")) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        path: fieldPath,
        message: `${fieldPath} must be a valid Stellar G... account key.`,
      });
      return null;
    }
    return Object.freeze({ alias: defaultAlias, address: rawActor });
  }
  if (!isRecord(rawActor)) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: fieldPath,
      message: `${fieldPath} must be a Stellar G... address string or { alias, address } object.`,
    });
    return null;
  }
  const alias =
    rawActor.alias === undefined
      ? defaultAlias
      : typeof rawActor.alias === "string" && rawActor.alias.trim().length > 0
        ? rawActor.alias.trim()
        : null;
  if (!alias) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: `${fieldPath}.alias`,
      message: `${fieldPath}.alias must be a non-empty string.`,
    });
  }
  if (rawActor.address === undefined) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: `${fieldPath}.address`,
      message: `${fieldPath}.address is required.`,
    });
    return null;
  }
  if (!isValidStrKey(rawActor.address, "account")) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
      path: `${fieldPath}.address`,
      message: `${fieldPath}.address must be a valid Stellar G... account key.`,
    });
    return null;
  }
  return alias ? Object.freeze({ alias, address: rawActor.address }) : null;
}

function validateAndNormalizeOperation(
  rawOp,
  index,
  errors,
  manifestContractId,
  manifestNetworkPassphrase,
) {
  const pathPrefix = `operations[${index}]`;
  if (!isRecord(rawOp)) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: pathPrefix,
      message: `${pathPrefix} must be an object.`,
    });
    return null;
  }

  if (typeof rawOp.opId !== "string" || rawOp.opId.trim().length === 0) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: `${pathPrefix}.opId`,
      message: `${pathPrefix}.opId must be a non-empty string.`,
    });
  }

  if (typeof rawOp.action !== "string" || !SUPPORTED_ACTIONS.has(rawOp.action)) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_UNKNOWN_ACTION,
      path: `${pathPrefix}.action`,
      message: `${pathPrefix}.action (${String(rawOp.action)}) is not a supported MissionVault action.`,
    });
    return null;
  }

  if (typeof rawOp.actorAlias !== "string" || rawOp.actorAlias.trim().length === 0) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: `${pathPrefix}.actorAlias`,
      message: `${pathPrefix}.actorAlias must be a non-empty string.`,
    });
  }

  if (!isValidStrKey(rawOp.sourceAccount, "account")) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_SOURCE_ACCOUNT,
      path: `${pathPrefix}.sourceAccount`,
      message: `${pathPrefix}.sourceAccount must be a valid Stellar G... account key (C... contract IDs cannot sign directly).`,
    });
  }

  if (rawOp.contractId !== undefined) {
    if (!isValidStrKey(rawOp.contractId, "contract")) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        path: `${pathPrefix}.contractId`,
        message: `${pathPrefix}.contractId must be a valid Soroban C... contract address.`,
      });
    } else if (
      isValidStrKey(manifestContractId, "contract") &&
      rawOp.contractId !== manifestContractId
    ) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE,
        path: `${pathPrefix}.contractId`,
        message: `${pathPrefix}.contractId (${rawOp.contractId}) contradicts manifest.contractId (${manifestContractId}).`,
      });
    }
  }

  if (rawOp.networkPassphrase !== undefined) {
    if (rawOp.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
        path: `${pathPrefix}.networkPassphrase`,
        message: `${pathPrefix}.networkPassphrase must equal ${TESTNET_NETWORK_PASSPHRASE}.`,
      });
    } else if (
      typeof manifestNetworkPassphrase === "string" &&
      rawOp.networkPassphrase !== manifestNetworkPassphrase
    ) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
        path: `${pathPrefix}.networkPassphrase`,
        message: `${pathPrefix}.networkPassphrase contradicts manifest.networkPassphrase.`,
      });
    }
  }

  let timestamp = undefined;
  const rawTs = rawOp.timestamp !== undefined ? rawOp.timestamp : rawOp.now;
  if (rawTs !== undefined) {
    const tsRes = parseU64Timestamp(rawTs, `${pathPrefix}.timestamp`);
    if (!tsRes.ok) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
        path: `${pathPrefix}.timestamp`,
        message: tsRes.message,
      });
    } else {
      timestamp = tsRes.value;
    }
  }

  const normalized = {
    opId: typeof rawOp.opId === "string" ? rawOp.opId : "",
    action: rawOp.action,
    actorAlias: typeof rawOp.actorAlias === "string" ? rawOp.actorAlias.trim() : "",
    sourceAccount: typeof rawOp.sourceAccount === "string" ? rawOp.sourceAccount : "",
    ...(rawOp.contractId !== undefined ? { contractId: rawOp.contractId } : {}),
    ...(rawOp.networkPassphrase !== undefined ? { networkPassphrase: rawOp.networkPassphrase } : {}),
    ...(timestamp !== undefined ? { timestamp } : {}),
  };

  if (rawOp.action === "approve_pair" || rawOp.action === "revoke_pair") {
    const agent = rawOp.agent ?? rawOp.agentAddress;
    const vendor = rawOp.vendor ?? rawOp.vendorAddress;
    if (agent === undefined) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.agent`,
        message: `${pathPrefix}.agent is required for ${rawOp.action}.`,
      });
    } else if (!isValidStrKey(agent, "account")) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        path: `${pathPrefix}.agent`,
        message: `${pathPrefix}.agent must be a signable Stellar G... account key (C... contracts cannot directly sign pay transactions).`,
      });
    }
    if (vendor === undefined) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.vendor`,
        message: `${pathPrefix}.vendor is required for ${rawOp.action}.`,
      });
    } else if (!isValidEntityStrKey(vendor)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        path: `${pathPrefix}.vendor`,
        message: `${pathPrefix}.vendor must be a valid Stellar StrKey.`,
      });
    }
    normalized.agent = agent;
    normalized.vendor = vendor;
    return Object.freeze(normalized);
  }

  if (rawOp.action === "fund") {
    const amt = parseDualStroopsField(
      rawOp.amountStroops,
      rawOp.amount,
      `${pathPrefix}.amountStroops`,
      `${pathPrefix}.amount`,
    );
    if (!amt.ok) {
      errors.push({ code: amt.code, path: `${pathPrefix}.amount`, message: amt.message });
    } else {
      normalized.amountStroops = amt.value;
    }
    return Object.freeze(normalized);
  }

  if (rawOp.action === "grant") {
    const grantId = rawOp.grantId ?? rawOp.grant_id;
    const agent = rawOp.agent ?? rawOp.agentAddress;
    const vendor = rawOp.vendor ?? rawOp.vendorAddress;
    if (grantId === undefined) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.grantId`,
        message: `${pathPrefix}.grantId is required for grant.`,
      });
    } else if (!isValidGrantId(grantId)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        path: `${pathPrefix}.grantId`,
        message: `${pathPrefix}.grantId must match ^[A-Za-z0-9_]{1,32}$.`,
      });
    }
    if (agent === undefined) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.agent`,
        message: `${pathPrefix}.agent is required for grant.`,
      });
    } else if (!isValidStrKey(agent, "account")) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        path: `${pathPrefix}.agent`,
        message: `${pathPrefix}.agent must be a signable Stellar G... account key (C... contracts cannot directly sign pay transactions).`,
      });
    }
    if (vendor === undefined) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.vendor`,
        message: `${pathPrefix}.vendor is required for grant.`,
      });
    } else if (!isValidEntityStrKey(vendor)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        path: `${pathPrefix}.vendor`,
        message: `${pathPrefix}.vendor must be a valid Stellar StrKey.`,
      });
    }
    const cap = parseDualStroopsField(
      rawOp.capStroops,
      rawOp.cap,
      `${pathPrefix}.capStroops`,
      `${pathPrefix}.cap`,
    );
    if (!cap.ok) {
      errors.push({ code: cap.code, path: `${pathPrefix}.cap`, message: cap.message });
    } else {
      normalized.capStroops = cap.value;
    }
    const maxPerPayment = parseMaxPerPaymentFields(rawOp, pathPrefix);
    if (!maxPerPayment.ok) {
      errors.push({
        code: maxPerPayment.code,
        path: `${pathPrefix}.maxPerPayment`,
        message: maxPerPayment.message,
      });
    } else {
      normalized.maxPerPaymentStroops = maxPerPayment.value;
    }
    const exp = parseU64Timestamp(rawOp.expiry, `${pathPrefix}.expiry`);
    if (!exp.ok) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.expiry`,
        message: exp.message,
      });
    } else {
      normalized.expiry = exp.value;
    }
    normalized.grantId = grantId;
    normalized.agent = agent;
    normalized.vendor = vendor;
    return Object.freeze(normalized);
  }

  if (rawOp.action === "pay") {
    const grantId = rawOp.grantId ?? rawOp.grant_id;
    const invoiceId = rawOp.invoiceId ?? rawOp.invoice_id;
    const vendor = rawOp.vendor ?? rawOp.vendorAddress;
    if (grantId === undefined) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.grantId`,
        message: `${pathPrefix}.grantId is required for pay.`,
      });
    } else if (!isValidGrantId(grantId)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        path: `${pathPrefix}.grantId`,
        message: `${pathPrefix}.grantId must match ^[A-Za-z0-9_]{1,32}$.`,
      });
    }
    if (invoiceId === undefined) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.invoiceId`,
        message: `${pathPrefix}.invoiceId is required for pay.`,
      });
    } else if (!isValidInvoiceHex(invoiceId)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_INVOICE_ID,
        path: `${pathPrefix}.invoiceId`,
        message: `${pathPrefix}.invoiceId must be 64 hex chars (no 0x prefix).`,
      });
    }
    if (vendor === undefined) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.vendor`,
        message: `${pathPrefix}.vendor is required for pay.`,
      });
    } else if (!isValidEntityStrKey(vendor)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        path: `${pathPrefix}.vendor`,
        message: `${pathPrefix}.vendor must be a valid Stellar StrKey.`,
      });
    }
    const amt = parseDualStroopsField(
      rawOp.amountStroops,
      rawOp.amount,
      `${pathPrefix}.amountStroops`,
      `${pathPrefix}.amount`,
    );
    if (!amt.ok) {
      errors.push({ code: amt.code, path: `${pathPrefix}.amount`, message: amt.message });
    } else {
      normalized.amountStroops = amt.value;
    }
    normalized.grantId = grantId;
    normalized.invoiceId = typeof invoiceId === "string" ? invoiceId.toLowerCase() : invoiceId;
    normalized.vendor = vendor;
    return Object.freeze(normalized);
  }

  if (rawOp.action === "revoke") {
    const grantId = rawOp.grantId ?? rawOp.grant_id;
    if (grantId === undefined) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: `${pathPrefix}.grantId`,
        message: `${pathPrefix}.grantId is required for revoke.`,
      });
    } else if (!isValidGrantId(grantId)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        path: `${pathPrefix}.grantId`,
        message: `${pathPrefix}.grantId must match ^[A-Za-z0-9_]{1,32}$.`,
      });
    }
    normalized.grantId = grantId;
    return Object.freeze(normalized);
  }

  return Object.freeze(normalized);
}

/**
 * Strictly validates a MissionVault planner manifest without throwing.
 * Returns normalized manifest with bigint stroops on success, or structured
 * `local_planner` error taxonomy on failure.
 * @param {unknown} raw
 * @returns {import("./policy-engine.d.ts").ManifestValidationResult}
 */
export function validateMissionManifest(raw) {
  if (!isRecord(raw)) {
    return localFailure(
      LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      "Manifest must be a plain JSON object.",
      {
        errors: Object.freeze([
          Object.freeze({
            code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            path: "",
            message: "Manifest must be a plain JSON object.",
          }),
        ]),
        manifest: null,
      },
    );
  }

  const errors = [];

  const schemaVersion = raw.schemaVersion;
  const schemaStr = typeof schemaVersion === "number" ? String(schemaVersion) : schemaVersion;
  if (typeof schemaStr !== "string" || !SUPPORTED_SCHEMA_VERSIONS.includes(schemaStr)) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: "schemaVersion",
      message: `Unsupported or missing schemaVersion: ${String(schemaVersion)}. Expected one of [${SUPPORTED_SCHEMA_VERSIONS.join(", ")}].`,
    });
  }

  if (raw.networkPassphrase === undefined) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: "networkPassphrase",
      message: "networkPassphrase is required.",
    });
  } else if (raw.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
      path: "networkPassphrase",
      message: `Wrong networkPassphrase: expected ${TESTNET_NETWORK_PASSPHRASE}, got ${String(raw.networkPassphrase)}.`,
    });
  }

  if (raw.contractId === undefined) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: "contractId",
      message: "contractId is required.",
    });
  } else if (!isValidStrKey(raw.contractId, "contract")) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
      path: "contractId",
      message: "contractId must be a valid Soroban C... contract address.",
    });
  }

  if (raw.assetContractId === undefined) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: "assetContractId",
      message: "assetContractId is required.",
    });
  } else if (!isValidStrKey(raw.assetContractId, "contract")) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
      path: "assetContractId",
      message: "assetContractId must be a valid Soroban C... contract address.",
    });
  }

  if (
    typeof raw.contractId === "string" &&
    typeof raw.assetContractId === "string" &&
    raw.contractId === raw.assetContractId
  ) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: "assetContractId",
      message: "contractId and assetContractId must be distinct contracts.",
    });
  }

  let ownerActor = null;
  let managerActor = null;
  const normalizedWorkers = [];

  if (!isRecord(raw.actors)) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: "actors",
      message: "actors object is required.",
    });
  } else {
    ownerActor = parseActorEntry(raw.actors.owner, "owner", "actors.owner", errors);
    managerActor = parseActorEntry(raw.actors.manager, "manager", "actors.manager", errors);
    if (ownerActor && managerActor && ownerActor.address === managerActor.address) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: "actors.manager",
        message: "Owner and Manager must have distinct Stellar account addresses.",
      });
    }

    if (!Array.isArray(raw.actors.workers)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: "actors.workers",
        message: "actors.workers must be an array.",
      });
    } else {
      for (let i = 0; i < raw.actors.workers.length; i += 1) {
        const w = raw.actors.workers[i];
        const wPath = `actors.workers[${i}]`;
        if (!isRecord(w)) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            path: wPath,
            message: `${wPath} must be an object.`,
          });
          continue;
        }
        if (typeof w.alias !== "string" || w.alias.trim().length === 0) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            path: `${wPath}.alias`,
            message: `${wPath}.alias must be a non-empty string.`,
          });
        }
        if (w.address === undefined) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            path: `${wPath}.address`,
            message: `${wPath}.address is required.`,
          });
        } else if (!isValidStrKey(w.address, "account")) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
            path: `${wPath}.address`,
            message: `${wPath}.address must be a valid Stellar G... account key.`,
          });
        }
        if (w.grantId === undefined) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            path: `${wPath}.grantId`,
            message: `${wPath}.grantId is required.`,
          });
        } else if (!isValidGrantId(w.grantId)) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
            path: `${wPath}.grantId`,
            message: `${wPath}.grantId must match ^[A-Za-z0-9_]{1,32}$.`,
          });
        }
        if (typeof w.vendorAlias !== "string" || w.vendorAlias.trim().length === 0) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            path: `${wPath}.vendorAlias`,
            message: `${wPath}.vendorAlias must be a non-empty string.`,
          });
        }
        if (w.vendorAddress === undefined) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            path: `${wPath}.vendorAddress`,
            message: `${wPath}.vendorAddress is required.`,
          });
        } else if (!isValidEntityStrKey(w.vendorAddress)) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
            path: `${wPath}.vendorAddress`,
            message: `${wPath}.vendorAddress must be a valid Stellar StrKey.`,
          });
        }

        const capRes = parseDualStroopsField(
          w.capStroops,
          w.cap,
          `${wPath}.capStroops`,
          `${wPath}.cap`,
        );
        if (!capRes.ok) {
          errors.push({ code: capRes.code, path: `${wPath}.cap`, message: capRes.message });
        }

        const maxRes = parseMaxPerPaymentFields(w, wPath);
        if (!maxRes.ok) {
          errors.push({ code: maxRes.code, path: `${wPath}.maxPerPayment`, message: maxRes.message });
        }

        const expRes = parseU64Timestamp(w.expiry, `${wPath}.expiry`);
        if (!expRes.ok) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            path: `${wPath}.expiry`,
            message: expRes.message,
          });
        }

        if (capRes.ok && maxRes.ok && expRes.ok) {
          normalizedWorkers.push(
            Object.freeze({
              alias: typeof w.alias === "string" ? w.alias.trim() : "",
              address: w.address,
              grantId: w.grantId,
              vendorAlias: typeof w.vendorAlias === "string" ? w.vendorAlias.trim() : "",
              vendorAddress: w.vendorAddress,
              capStroops: capRes.value,
              maxPerPaymentStroops: maxRes.value,
              expiry: expRes.value,
            }),
          );
        }
      }
    }
  }

  const budgetRes = parseDualStroopsField(
    raw.budgetStroops,
    raw.budget,
    "budgetStroops",
    "budget",
  );
  if (!budgetRes.ok) {
    errors.push({ code: budgetRes.code, path: "budget", message: budgetRes.message });
  }

  const missionExpiryRes = parseU64Timestamp(raw.missionExpiry, "missionExpiry");
  if (!missionExpiryRes.ok) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: "missionExpiry",
      message: missionExpiryRes.message,
    });
  }

  let normalizedAnchor = undefined;
  if (raw.expectedStateAnchor !== undefined) {
    const a = raw.expectedStateAnchor;
    if (!isRecord(a)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        path: "expectedStateAnchor",
        message: "expectedStateAnchor must be an object.",
      });
    } else {
      const validStatus = a.status === 0 || a.status === 1 || a.status === 2;
      if (!validStatus) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
          path: "expectedStateAnchor.status",
          message: "expectedStateAnchor.status must be 0, 1, or 2.",
        });
      }
      const ledgerRes = parseSafeNonNegInt(a.ledger, "expectedStateAnchor.ledger");
      if (!ledgerRes.ok || ledgerRes.value <= 0) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
          path: "expectedStateAnchor.ledger",
          message: "expectedStateAnchor.ledger must be a positive safe integer.",
        });
      }
      const anchorFields = {};
      for (const key of ["fundedStroops", "spentStroops", "unlockedStroops"]) {
        if (a[key] === undefined) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            path: `expectedStateAnchor.${key}`,
            message: `expectedStateAnchor.${key} is required.`,
          });
        } else {
          try {
            anchorFields[key] = parseStrictNonNegIntegerStroops(
              a[key],
              `expectedStateAnchor.${key}`,
            );
          } catch (err) {
            errors.push({
              code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
              path: `expectedStateAnchor.${key}`,
              message: err instanceof Error ? err.message : `Invalid expectedStateAnchor.${key}.`,
            });
          }
        }
      }
      for (const optKey of ["activeAllocatedStroops", "refundedStroops"]) {
        if (a[optKey] !== undefined) {
          try {
            anchorFields[optKey] = parseStrictNonNegIntegerStroops(
              a[optKey],
              `expectedStateAnchor.${optKey}`,
            );
          } catch (err) {
            errors.push({
              code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
              path: `expectedStateAnchor.${optKey}`,
              message: err instanceof Error ? err.message : `Invalid expectedStateAnchor.${optKey}.`,
            });
          }
        }
      }
      if (validStatus && ledgerRes.ok && ledgerRes.value > 0) {
        normalizedAnchor = Object.freeze({
          status: a.status,
          ledger: ledgerRes.value,
          fundedStroops: anchorFields.fundedStroops ?? 0n,
          spentStroops: anchorFields.spentStroops ?? 0n,
          unlockedStroops: anchorFields.unlockedStroops ?? 0n,
          ...(anchorFields.activeAllocatedStroops !== undefined
            ? { activeAllocatedStroops: anchorFields.activeAllocatedStroops }
            : {}),
          ...(anchorFields.refundedStroops !== undefined
            ? { refundedStroops: anchorFields.refundedStroops }
            : {}),
        });
      }
    }
  }

  const normalizedOperations = [];
  if (!Array.isArray(raw.operations)) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      path: "operations",
      message: "operations must be an array.",
    });
  } else {
    for (let i = 0; i < raw.operations.length; i += 1) {
      const op = validateAndNormalizeOperation(
        raw.operations[i],
        i,
        errors,
        raw.contractId,
        raw.networkPassphrase,
      );
      if (op) normalizedOperations.push(op);
    }
  }

  let initialTimestamp = undefined;
  if (raw.initialTimestamp !== undefined) {
    const initTs = parseU64Timestamp(raw.initialTimestamp, "initialTimestamp");
    if (!initTs.ok) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
        path: "initialTimestamp",
        message: initTs.message,
      });
    } else {
      initialTimestamp = initTs.value;
    }
  }

  let evaluationTimestamp = undefined;
  if (raw.evaluationTimestamp !== undefined) {
    const evalTs = parseU64Timestamp(raw.evaluationTimestamp, "evaluationTimestamp");
    if (!evalTs.ok) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
        path: "evaluationTimestamp",
        message: evalTs.message,
      });
    } else {
      evaluationTimestamp = evalTs.value;
    }
  }

  if (
    initialTimestamp !== undefined &&
    evaluationTimestamp !== undefined &&
    evaluationTimestamp < initialTimestamp
  ) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
      path: "evaluationTimestamp",
      message: "evaluationTimestamp cannot precede initialTimestamp.",
    });
  }

  // Finding 3: budgetStroops / workers[] / fund / grant / actorAlias consistency checks
  let declaredWorkerCapTotalStroops = 0n;
  const workersByGrantId = new Map();
  for (let i = 0; i < normalizedWorkers.length; i += 1) {
    const w = normalizedWorkers[i];
    const wPath = `actors.workers[${i}]`;
    if (workersByGrantId.has(w.grantId)) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        path: `${wPath}.grantId`,
        message: `Duplicate grantId '${w.grantId}' in actors.workers.`,
      });
    } else {
      workersByGrantId.set(w.grantId, w);
    }
    if (w.capStroops <= 0n || w.maxPerPaymentStroops <= 0n) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        path: `${wPath}.cap`,
        message: `${wPath} cap and maxPerPayment must be > 0.`,
      });
    } else if (w.maxPerPaymentStroops > w.capStroops) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        path: `${wPath}.maxPerPayment`,
        message: `${wPath}.maxPerPaymentStroops (${w.maxPerPaymentStroops}) exceeds capStroops (${w.capStroops}).`,
      });
    }
    if (budgetRes.ok && w.capStroops > budgetRes.value) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        path: `${wPath}.capStroops`,
        message: `${wPath}.capStroops (${w.capStroops}) exceeds manifest budgetStroops (${budgetRes.value}).`,
      });
    }
    if (missionExpiryRes.ok && w.expiry > missionExpiryRes.value) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
        path: `${wPath}.expiry`,
        message: `${wPath}.expiry (${w.expiry}) exceeds manifest.missionExpiry (${missionExpiryRes.value}).`,
      });
    }
    const addedCap = checkedAddI128(declaredWorkerCapTotalStroops, w.capStroops);
    if (!addedCap.ok) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
        path: `${wPath}.capStroops`,
        message: "Sum of actors.workers capStroops overflows signed i128.",
      });
    } else {
      declaredWorkerCapTotalStroops = addedCap.value;
    }
  }
  if (budgetRes.ok && declaredWorkerCapTotalStroops > budgetRes.value) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
      path: "actors.workers",
      message: `Sum of actors.workers capStroops (${declaredWorkerCapTotalStroops}) exceeds budgetStroops (${budgetRes.value}).`,
    });
  }

  // Build bidirectional actorAlias <-> sourceAccount binding map
  const aliasToAddress = new Map();
  const addressToAliases = new Map();
  const registerDeclaredActor = (alias, address, pathStr) => {
    if (!alias || !isValidStrKey(address, "account")) return;
    if (aliasToAddress.has(alias) && aliasToAddress.get(alias) !== address) {
      errors.push({
        code: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
        path: pathStr,
        message: `Conflicting addresses declared for actor alias '${alias}'.`,
      });
      return;
    }
    aliasToAddress.set(alias, address);
    if (!addressToAliases.has(address)) {
      addressToAliases.set(address, new Set());
    }
    addressToAliases.get(address).add(alias);
  };
  if (ownerActor) registerDeclaredActor(ownerActor.alias, ownerActor.address, "actors.owner");
  if (managerActor) registerDeclaredActor(managerActor.alias, managerActor.address, "actors.manager");
  for (let i = 0; i < normalizedWorkers.length; i += 1) {
    const w = normalizedWorkers[i];
    registerDeclaredActor(w.alias, w.address, `actors.workers[${i}].alias`);
  }

  let declaredFundTotalStroops = 0n;
  let lastOpTimestamp = initialTimestamp ?? null;
  for (let i = 0; i < normalizedOperations.length; i += 1) {
    const op = normalizedOperations[i];
    const opPath = `operations[${i}]`;

    if (op.timestamp !== undefined) {
      if (lastOpTimestamp !== null && op.timestamp < lastOpTimestamp) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
          path: `${opPath}.timestamp`,
          message: `${opPath}.timestamp (${op.timestamp}) cannot move simulation clock backward (< ${lastOpTimestamp}).`,
        });
      }
      lastOpTimestamp = op.timestamp;
    }

    if (op.actorAlias && isValidStrKey(op.sourceAccount, "account")) {
      if (aliasToAddress.has(op.actorAlias) && aliasToAddress.get(op.actorAlias) !== op.sourceAccount) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
          path: `${opPath}.actorAlias`,
          message: `${opPath}.actorAlias '${op.actorAlias}' is bound to ${aliasToAddress.get(op.actorAlias)}, not ${op.sourceAccount}.`,
        });
      }
      const allowedAliases = addressToAliases.get(op.sourceAccount);
      if (allowedAliases && !allowedAliases.has(op.actorAlias)) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
          path: `${opPath}.actorAlias`,
          message: `${opPath}.sourceAccount (${op.sourceAccount}) requires declared alias [${Array.from(allowedAliases).join(", ")}], got '${op.actorAlias}'.`,
        });
      }
    }

    if (op.action === "fund" && typeof op.amountStroops === "bigint") {
      const addedFund = checkedAddI128(declaredFundTotalStroops, op.amountStroops);
      if (!addedFund.ok) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
          path: `${opPath}.amountStroops`,
          message: "Cumulative fund operations overflow signed i128.",
        });
      } else {
        declaredFundTotalStroops = addedFund.value;
      }
    }

    if (op.action === "grant") {
      if (budgetRes.ok && typeof op.capStroops === "bigint" && op.capStroops > budgetRes.value) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
          path: `${opPath}.capStroops`,
          message: `${opPath}.capStroops (${op.capStroops}) exceeds manifest budgetStroops (${budgetRes.value}).`,
        });
      }
      if (
        typeof op.capStroops === "bigint" &&
        typeof op.maxPerPaymentStroops === "bigint" &&
        op.maxPerPaymentStroops > op.capStroops
      ) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
          path: `${opPath}.maxPerPaymentStroops`,
          message: `${opPath}.maxPerPaymentStroops (${op.maxPerPaymentStroops}) exceeds capStroops (${op.capStroops}).`,
        });
      }
      if (missionExpiryRes.ok && typeof op.expiry === "bigint" && op.expiry > missionExpiryRes.value) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
          path: `${opPath}.expiry`,
          message: `${opPath}.expiry (${op.expiry}) exceeds manifest.missionExpiry (${missionExpiryRes.value}).`,
        });
      }
      const declaredWorker = workersByGrantId.get(op.grantId);
      if (!declaredWorker) {
        errors.push({
          code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
          path: `${opPath}.grantId`,
          message: `${opPath}.grantId '${String(op.grantId)}' is not declared in actors.workers[]; undeclared or misspelled grantIds cannot bypass worker policy limits.`,
        });
      } else {
        if (op.agent !== declaredWorker.address || op.vendor !== declaredWorker.vendorAddress) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
            path: opPath,
            message: `${opPath} (grantId '${op.grantId}') contradicts declared worker agent/vendor addresses.`,
          });
        }
        if (
          op.capStroops !== declaredWorker.capStroops ||
          op.maxPerPaymentStroops !== declaredWorker.maxPerPaymentStroops ||
          op.expiry !== declaredWorker.expiry
        ) {
          errors.push({
            code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
            path: opPath,
            message: `${opPath} (grantId '${op.grantId}') cap/maxPerPayment/expiry contradicts actors.workers declaration.`,
          });
        }
      }
    }
  }

  if (budgetRes.ok && declaredFundTotalStroops > budgetRes.value) {
    errors.push({
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
      path: "budgetStroops",
      message: `Sum of fund operations (${declaredFundTotalStroops}) exceeds manifest budgetStroops (${budgetRes.value}).`,
    });
  }

  if (errors.length > 0) {
    const frozenErrors = Object.freeze(errors.map((e) => Object.freeze({ ...e })));
    return localFailure(frozenErrors[0].code, frozenErrors[0].message, {
      errors: frozenErrors,
      manifest: null,
    });
  }

  const normalizedManifest = Object.freeze({
    schemaVersion: schemaStr,
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    contractId: raw.contractId,
    assetContractId: raw.assetContractId,
    actors: Object.freeze({
      owner: ownerActor,
      manager: managerActor,
      workers: Object.freeze(normalizedWorkers),
    }),
    budgetStroops: budgetRes.value,
    missionExpiry: missionExpiryRes.value,
    ...(initialTimestamp !== undefined ? { initialTimestamp } : {}),
    ...(evaluationTimestamp !== undefined ? { evaluationTimestamp } : {}),
    ...(normalizedAnchor ? { expectedStateAnchor: normalizedAnchor } : {}),
    operations: Object.freeze(normalizedOperations),
  });

  const manifestPolicySummary = Object.freeze({
    budgetStroops: budgetRes.value,
    budgetScope: "total_mission_funded_ceiling",
    budgetCeilingNote:
      "budgetStroops is the cumulative total mission funded ceiling (initial funded + planned additional fund() operations <= budgetStroops); not an on-chain contract constant.",
    plannedAdditionalFundStroops: declaredFundTotalStroops,
    declaredFundTotalStroops,
    declaredWorkerCapTotalStroops,
  });

  return Object.freeze({
    ok: true,
    verificationLayer: VERIFICATION_LAYER,
    errorKind: null,
    localErrorCode: null,
    contractError: null,
    errors: Object.freeze([]),
    manifest: normalizedManifest,
    manifestPolicySummary,
  });
}

/**
 * Verifies the core MissionVault treasury invariant in pure bigint arithmetic.
 * @param {unknown} state
 * @returns {import("./policy-engine.d.ts").AccountingInvariantCheck}
 */
export function computeAccountingInvariant(state) {
  if (!isRecord(state)) {
    return Object.freeze({
      ok: false,
      funded: 0n,
      accountSum: 0n,
      liability: 0n,
      reason: "State must be an object.",
    });
  }
  const { funded, spent, unlocked, activeAllocated, refunded } = state;
  if (
    typeof funded !== "bigint" ||
    typeof spent !== "bigint" ||
    typeof unlocked !== "bigint" ||
    typeof activeAllocated !== "bigint" ||
    typeof refunded !== "bigint"
  ) {
    return Object.freeze({
      ok: false,
      funded: 0n,
      accountSum: 0n,
      liability: 0n,
      reason: "All accounting balances must be bigint.",
    });
  }
  if (funded < 0n || spent < 0n || unlocked < 0n || activeAllocated < 0n || refunded < 0n) {
    return Object.freeze({
      ok: false,
      funded,
      accountSum: 0n,
      liability: 0n,
      reason: "Accounting balances cannot be negative.",
    });
  }
  if (
    funded > MAX_I128 ||
    spent > MAX_I128 ||
    unlocked > MAX_I128 ||
    activeAllocated > MAX_I128 ||
    refunded > MAX_I128
  ) {
    return Object.freeze({
      ok: false,
      funded,
      accountSum: 0n,
      liability: 0n,
      reason: "Accounting balances exceed bounded signed i128 storage limits.",
    });
  }
  const s1 = checkedAddI128(spent, unlocked);
  const s2 = s1.ok ? checkedAddI128(s1.value, activeAllocated) : { ok: false, value: 0n };
  const s3 = s2.ok ? checkedAddI128(s2.value, refunded) : { ok: false, value: 0n };
  const liab = checkedAddI128(unlocked, activeAllocated);
  if (!s3.ok || !liab.ok) {
    return Object.freeze({
      ok: false,
      funded,
      accountSum: spent + unlocked + activeAllocated + refunded,
      liability: unlocked + activeAllocated,
      reason: "Accounting sum overflows signed i128 storage limits.",
    });
  }
  const accountSum = s3.value;
  const liability = liab.value;
  const ok = funded === accountSum;
  return Object.freeze({
    ok,
    funded,
    accountSum,
    liability,
    reason: ok ? null : `Accounting mismatch: funded=${funded} != sum=${accountSum}`,
  });
}

function isPairApprovedInState(state, agent, vendor) {
  return state.approvedPairs.some((p) => p.agent === agent && p.vendor === vendor);
}

/**
 * Mirrors contracts/mission-vault/src/lib.rs build_grant_view exactly.
 * @param {import("./policy-engine.d.ts").SandboxState} state
 * @param {import("./policy-engine.d.ts").SandboxGrant} grant
 * @param {bigint | number | string} [nowOverride]
 * @returns {import("./policy-engine.d.ts").SandboxGrantView}
 */
export function computeGrantView(state, grant, nowOverride) {
  let now = state.now;
  if (nowOverride !== undefined) {
    const tsRes = parseU64Timestamp(nowOverride, "nowOverride");
    if (!tsRes.ok) {
      throw new Error(`LOCAL_MALFORMED_MANIFEST: ${tsRes.message}`);
    }
    now = tsRes.value;
  }
  const rawRemaining = grant.cap > grant.spent ? grant.cap - grant.spent : 0n;
  let computedStatus;
  if (grant.revoked || state.status === 2) {
    computedStatus = rawRemaining === 0n ? 3 : 1; // 3 Exhausted, 1 Revoked
  } else if (rawRemaining === 0n) {
    computedStatus = 3; // Exhausted
  } else if (now >= grant.expiry || now >= state.missionExpiry) {
    computedStatus = 2; // Expired
  } else {
    computedStatus = 0; // Active
  }
  const remaining = grant.revoked || state.status === 2 ? 0n : rawRemaining;
  const pairApproved = isPairApprovedInState(state, grant.agent, grant.vendor);

  return Object.freeze({
    grantId: grant.grantId,
    agent: grant.agent,
    vendor: grant.vendor,
    cap: grant.cap,
    spent: grant.spent,
    remaining,
    maxPerPayment: grant.maxPerPayment,
    expiry: grant.expiry,
    revoked: grant.revoked,
    computedStatus,
    pairApproved,
  });
}

function freezeSandboxState(draft) {
  const inv = computeAccountingInvariant(draft);
  return Object.freeze({
    verificationLayer: VERIFICATION_LAYER,
    networkPassphrase: draft.networkPassphrase,
    contractId: draft.contractId,
    owner: draft.owner,
    manager: draft.manager,
    assetContractId: draft.assetContractId,
    missionExpiry: draft.missionExpiry,
    now: draft.now,
    currentLedger: draft.currentLedger,
    status: draft.status,
    funded: draft.funded,
    spent: draft.spent,
    unlocked: draft.unlocked,
    activeAllocated: draft.activeAllocated,
    refunded: draft.refunded,
    grantCount: draft.grantCount,
    approvedPairs: Object.freeze(draft.approvedPairs.map((p) => Object.freeze({ agent: p.agent, vendor: p.vendor }))),
    grants: Object.freeze(draft.grants.map((g) => Object.freeze({ ...g }))),
    paidInvoices: Object.freeze([...draft.paidInvoices]),
    invariantOk: inv.ok,
  });
}

/**
 * Creates an immutable MissionVault sandbox state.
 * @param {import("./policy-engine.d.ts").SandboxStateConfig} config
 * @returns {import("./policy-engine.d.ts").SandboxState}
 */
export function createSandboxState(config) {
  if (!isRecord(config)) {
    throw new Error("LOCAL_MALFORMED_MANIFEST: createSandboxState requires a configuration object.");
  }
  if (config.networkPassphrase !== undefined && config.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
    throw new Error(`LOCAL_WRONG_NETWORK: Expected ${TESTNET_NETWORK_PASSPHRASE}.`);
  }
  if (!isValidStrKey(config.contractId, "contract")) {
    throw new Error("LOCAL_INVALID_ADDRESS: Invalid contractId (expected C... StrKey).");
  }
  if (!isValidStrKey(config.assetContractId, "contract")) {
    throw new Error("LOCAL_INVALID_ADDRESS: Invalid assetContractId (expected C... StrKey).");
  }
  if (!isValidStrKey(config.owner, "account")) {
    throw new Error("LOCAL_INVALID_ADDRESS: Invalid owner (expected G... StrKey).");
  }
  if (!isValidStrKey(config.manager, "account")) {
    throw new Error("LOCAL_INVALID_ADDRESS: Invalid manager (expected G... StrKey).");
  }
  const missionExpiryRes = parseU64Timestamp(config.missionExpiry, "missionExpiry");
  if (!missionExpiryRes.ok) {
    throw new Error(`LOCAL_MALFORMED_MANIFEST: ${missionExpiryRes.message}`);
  }
  const nowRes =
    config.now === undefined
      ? { ok: true, value: 0n }
      : parseU64Timestamp(config.now, "now");
  if (!nowRes.ok) {
    throw new Error(`LOCAL_MALFORMED_MANIFEST: ${nowRes.message}`);
  }
  const ledgerRes =
    config.currentLedger === undefined
      ? { ok: true, value: 0 }
      : parseSafeNonNegInt(config.currentLedger, "currentLedger");
  if (!ledgerRes.ok) {
    throw new Error(`LOCAL_MALFORMED_MANIFEST: ${ledgerRes.message}`);
  }

  const status = config.status === undefined ? 0 : config.status;
  if (status !== 0 && status !== 1 && status !== 2) {
    throw new Error("LOCAL_MALFORMED_MANIFEST: status must be 0, 1, or 2.");
  }

  const funded =
    config.funded === undefined ? 0n : parseStrictNonNegIntegerStroops(config.funded, "funded");
  const spent =
    config.spent === undefined ? 0n : parseStrictNonNegIntegerStroops(config.spent, "spent");
  const unlocked =
    config.unlocked === undefined ? 0n : parseStrictNonNegIntegerStroops(config.unlocked, "unlocked");
  const activeAllocated =
    config.activeAllocated === undefined
      ? 0n
      : parseStrictNonNegIntegerStroops(config.activeAllocated, "activeAllocated");
  const refunded =
    config.refunded === undefined ? 0n : parseStrictNonNegIntegerStroops(config.refunded, "refunded");

  const grants = [];
  if (config.grants !== undefined) {
    if (!Array.isArray(config.grants)) {
      throw new Error("LOCAL_MALFORMED_MANIFEST: grants must be an array.");
    }
    const seenIds = new Set();
    for (let i = 0; i < config.grants.length; i += 1) {
      const g = config.grants[i];
      if (!isRecord(g) || !isValidGrantId(g.grantId)) {
        throw new Error(`LOCAL_INVALID_GRANT_ID: Invalid grants[${i}].grantId.`);
      }
      if (seenIds.has(g.grantId)) {
        throw new Error(`LOCAL_INVALID_GRANT_ID: Duplicate grantId ${g.grantId}.`);
      }
      seenIds.add(g.grantId);
      if (!isValidStrKey(g.agent, "account") || !isValidEntityStrKey(g.vendor)) {
        throw new Error(`LOCAL_INVALID_ADDRESS: Invalid agent (expected G...) or vendor StrKey on grants[${i}].`);
      }
      const cap = parseStrictNonNegIntegerStroops(g.cap, `grants[${i}].cap`);
      const gSpent =
        g.spent === undefined ? 0n : parseStrictNonNegIntegerStroops(g.spent, `grants[${i}].spent`);
      const maxPerPayment = parseStrictNonNegIntegerStroops(
        g.maxPerPayment,
        `grants[${i}].maxPerPayment`,
      );
      const expRes = parseU64Timestamp(g.expiry, `grants[${i}].expiry`);
      if (!expRes.ok) {
        throw new Error(`LOCAL_MALFORMED_MANIFEST: ${expRes.message}`);
      }
      if (typeof g.revoked !== "boolean") {
        throw new Error(`LOCAL_MALFORMED_MANIFEST: grants[${i}].revoked must be boolean.`);
      }
      grants.push({
        grantId: g.grantId,
        agent: g.agent,
        vendor: g.vendor,
        cap,
        spent: gSpent,
        maxPerPayment,
        expiry: expRes.value,
        revoked: g.revoked,
      });
    }
  }

  const grantCountRes =
    config.grantCount === undefined
      ? { ok: true, value: grants.length }
      : parseSafeNonNegInt(config.grantCount, "grantCount");
  if (!grantCountRes.ok || grantCountRes.value < grants.length || grantCountRes.value > MAX_GRANTS) {
    throw new Error("LOCAL_MALFORMED_MANIFEST: Invalid grantCount.");
  }

  const approvedPairs = [];
  if (config.approvedPairs !== undefined) {
    if (!Array.isArray(config.approvedPairs)) {
      throw new Error("LOCAL_MALFORMED_MANIFEST: approvedPairs must be an array.");
    }
    for (let i = 0; i < config.approvedPairs.length; i += 1) {
      const p = config.approvedPairs[i];
      if (!isRecord(p) || !isValidStrKey(p.agent, "account") || !isValidEntityStrKey(p.vendor)) {
        throw new Error(`LOCAL_INVALID_ADDRESS: Invalid approvedPairs[${i}].`);
      }
      if (!approvedPairs.some((ep) => ep.agent === p.agent && ep.vendor === p.vendor)) {
        approvedPairs.push({ agent: p.agent, vendor: p.vendor });
      }
    }
  }
  if (approvedPairs.length > MAX_APPROVED_PAIRS) {
    throw new Error("LOCAL_MALFORMED_MANIFEST: approvedPairs exceeds MAX_APPROVED_PAIRS (64).");
  }

  const paidInvoices = [];
  if (config.paidInvoices !== undefined) {
    if (!Array.isArray(config.paidInvoices)) {
      throw new Error("LOCAL_MALFORMED_MANIFEST: paidInvoices must be an array.");
    }
    const seenInv = new Set();
    for (let i = 0; i < config.paidInvoices.length; i += 1) {
      const inv = config.paidInvoices[i];
      if (!isValidInvoiceHex(inv)) {
        throw new Error(`LOCAL_INVALID_INVOICE_ID: Invalid paidInvoices[${i}].`);
      }
      const lower = inv.toLowerCase();
      if (!seenInv.has(lower)) {
        seenInv.add(lower);
        paidInvoices.push(lower);
      }
    }
  }

  return freezeSandboxState({
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    contractId: config.contractId,
    owner: config.owner,
    manager: config.manager,
    assetContractId: config.assetContractId,
    missionExpiry: missionExpiryRes.value,
    now: nowRes.value,
    currentLedger: ledgerRes.value,
    status,
    funded,
    spent,
    unlocked,
    activeAllocated,
    refunded,
    grantCount: grantCountRes.value,
    approvedPairs,
    grants,
    paidInvoices,
  });
}

function opAmountField(rawStroops, rawDecimal, name) {
  const hasStroops = rawStroops !== undefined;
  const hasDecimal = rawDecimal !== undefined;
  if (!hasStroops && !hasDecimal) {
    return {
      ok: false,
      code: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      value: null,
      message: `Missing ${name}Stroops or ${name}.`,
    };
  }
  let s = null;
  let d = null;
  if (hasStroops) {
    try {
      s = parseStrictNonNegIntegerStroops(rawStroops, `${name}Stroops`);
    } catch (err) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        value: null,
        message: err instanceof Error ? err.message : `Invalid ${name}Stroops.`,
      };
    }
  }
  if (hasDecimal) {
    try {
      d = parseDecimalToStroops(rawDecimal);
    } catch (err) {
      return {
        ok: false,
        code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
        value: null,
        message: err instanceof Error ? err.message : `Invalid ${name}.`,
      };
    }
  }
  if (s !== null && d !== null && s !== d) {
    return {
      ok: false,
      code: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
      value: null,
      message: `${name}Stroops (${s}) contradicts ${name} (${d}).`,
    };
  }
  return { ok: true, code: null, value: s ?? d, message: "" };
}

function isInvalidRoleAddressPair(state, agent, vendor, roleMode) {
  const vault = state.contractId;
  const asset = state.assetContractId;
  if (roleMode === "approve_pair") {
    return (
      agent === vault ||
      vendor === vault ||
      agent === vendor ||
      agent === state.manager ||
      vendor === state.manager ||
      agent === state.owner ||
      agent === asset ||
      vendor === asset
    );
  }
  return (
    agent === vault ||
    vendor === vault ||
    agent === vendor ||
    agent === state.manager ||
    agent === state.owner ||
    vendor === state.manager ||
    agent === asset ||
    vendor === asset
  );
}

/**
 * Deterministically evaluates one operation against an immutable SandboxState,
 * matching the exact require_auth and validation ordering of MissionVault `lib.rs`.
 * @param {import("./policy-engine.d.ts").SandboxState} state
 * @param {import("./policy-engine.d.ts").RawOperationInput} operation
 * @param {import("./policy-engine.d.ts").EvaluateOperationOptions} [options]
 * @returns {import("./policy-engine.d.ts").OperationDecision}
 */
export function evaluateOperation(state, operation, options = {}) {
  if (!isRecord(state) || !isValidStrKey(state.contractId, "contract")) {
    return localFailure(
      LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      "Invalid SandboxState passed to evaluateOperation.",
      {
        action: null,
        opId: null,
        state: state ?? null,
        previousState: state ?? null,
        invariantOk: false,
        effects: null,
      },
    );
  }

  const opId = isRecord(operation) && typeof operation.opId === "string" ? operation.opId : null;
  const action = isRecord(operation) && typeof operation.action === "string" ? operation.action : null;

  const failLocal = (code, message) =>
    localFailure(code, message, {
      action,
      opId,
      state,
      previousState: state,
      invariantOk: state.invariantOk,
      effects: null,
    });

  const failContract = (code, message) =>
    contractFailure(code, message, {
      action,
      opId,
      state,
      previousState: state,
      invariantOk: state.invariantOk,
      effects: null,
    });

  if (!isRecord(operation)) {
    return failLocal(LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, "Operation must be an object.");
  }

  if (!action || !SUPPORTED_ACTIONS.has(action)) {
    return failLocal(
      LOCAL_PLANNER_ERRORS.LOCAL_UNKNOWN_ACTION,
      `Unknown operation action: ${String(operation.action)}.`,
    );
  }

  const netPassphrase = options?.networkPassphrase ?? operation.networkPassphrase;
  if (netPassphrase !== undefined && netPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
    return failLocal(
      LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
      `Wrong networkPassphrase: expected ${TESTNET_NETWORK_PASSPHRASE}.`,
    );
  }

  if (operation.contractId !== undefined) {
    if (!isValidStrKey(operation.contractId, "contract")) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        "Operation contractId must be a valid Soroban C... contract address.",
      );
    }
    if (operation.contractId !== state.contractId) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE,
        `Operation targets contract ${operation.contractId}, but sandbox state is for ${state.contractId}.`,
      );
    }
  }

  const sourceAccount = operation.sourceAccount !== undefined ? operation.sourceAccount : operation.actor;
  if (!isValidStrKey(sourceAccount, "account")) {
    return failLocal(
      LOCAL_PLANNER_ERRORS.LOCAL_INVALID_SOURCE_ACCOUNT,
      "sourceAccount must be a valid Stellar G... account key (C... contract IDs and malformed keys cannot sign directly).",
    );
  }

  const lockLiveClock = options?.lockLiveClock === true;
  if (lockLiveClock && (operation.timestamp !== undefined || operation.now !== undefined)) {
    const rawOverride = operation.now ?? operation.timestamp;
    const ovRes = parseU64Timestamp(rawOverride, "timestamp");
    return failLocal(
      LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
      ovRes.ok
        ? `Historical/manual timestamp override (${ovRes.value.toString()}) is blocked when planning against live on-chain state.`
        : ovRes.message,
    );
  }

  const rawNow = options?.now ?? operation.now ?? operation.timestamp;
  let now = state.now;
  if (rawNow !== undefined) {
    const tsRes = parseU64Timestamp(rawNow, "now");
    if (!tsRes.ok) {
      return failLocal(LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP, tsRes.message);
    }
    if (tsRes.value < state.now) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
        `Simulation clock cannot move backward (${tsRes.value.toString()} < ${state.now.toString()}).`,
      );
    }
    now = tsRes.value;
  }

  let nextLedger = state.currentLedger;
  const rawLedger = options?.ledger ?? operation.ledger;
  if (rawLedger !== undefined) {
    const lRes = parseSafeNonNegInt(rawLedger, "ledger");
    if (!lRes.ok) {
      return failLocal(LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, lRes.message);
    }
    nextLedger = lRes.value;
  }

  const succeed = (draft, effects, message) => {
    const nextState = freezeSandboxState({
      ...draft,
      now,
      currentLedger: nextLedger,
    });
    return Object.freeze({
      ok: true,
      verificationLayer: VERIFICATION_LAYER,
      action,
      opId,
      errorKind: null,
      localErrorCode: null,
      contractError: null,
      message,
      state: nextState,
      previousState: state,
      invariantOk: nextState.invariantOk,
      effects: Object.freeze(effects),
    });
  };

  if (action === "approve_pair") {
    const agent = operation.agent ?? operation.agentAddress;
    const vendor = operation.vendor ?? operation.vendorAddress;
    if (agent === undefined || vendor === undefined) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        "approve_pair requires agent and vendor addresses.",
      );
    }
    if (!isValidStrKey(agent, "account")) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        "approve_pair requires a signable Stellar G... account key for worker agent.",
      );
    }
    if (!isValidEntityStrKey(vendor)) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        "approve_pair requires a valid Stellar StrKey address for vendor.",
      );
    }
    if (sourceAccount !== state.owner) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
        "approve_pair requires Owner signature (state.owner.require_auth).",
      );
    }
    if (state.status === 2) {
      return failContract(3);
    }
    if (now >= state.missionExpiry) {
      return failContract(5);
    }
    if (isInvalidRoleAddressPair(state, agent, vendor, "approve_pair")) {
      return failContract(12);
    }
    if (isPairApprovedInState(state, agent, vendor)) {
      return failContract(22);
    }
    if (state.approvedPairs.length >= MAX_APPROVED_PAIRS) {
      return failContract(23);
    }
    return succeed(
      {
        ...state,
        approvedPairs: [...state.approvedPairs, { agent, vendor }],
      },
      { approvedPair: Object.freeze({ agent, vendor }) },
      `Owner approved pair (${agent}, ${vendor}).`,
    );
  }

  if (action === "revoke_pair") {
    const agent = operation.agent ?? operation.agentAddress;
    const vendor = operation.vendor ?? operation.vendorAddress;
    if (agent === undefined || vendor === undefined) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        "revoke_pair requires agent and vendor addresses.",
      );
    }
    if (!isValidStrKey(agent, "account")) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        "revoke_pair requires a signable Stellar G... account key for worker agent.",
      );
    }
    if (!isValidEntityStrKey(vendor)) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        "revoke_pair requires a valid Stellar StrKey address for vendor.",
      );
    }
    if (sourceAccount !== state.owner) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
        "revoke_pair requires Owner signature (state.owner.require_auth).",
      );
    }
    if (state.status === 2) {
      return failContract(3);
    }
    if (!isPairApprovedInState(state, agent, vendor)) {
      return failContract(21);
    }
    return succeed(
      {
        ...state,
        approvedPairs: state.approvedPairs.filter((p) => !(p.agent === agent && p.vendor === vendor)),
      },
      { revokedPair: Object.freeze({ agent, vendor }) },
      `Owner revoked pair (${agent}, ${vendor}).`,
    );
  }

  if (action === "fund") {
    const amtRes = opAmountField(operation.amountStroops, operation.amount, "amount");
    if (!amtRes.ok) {
      return failLocal(amtRes.code, amtRes.message);
    }
    const amount = amtRes.value;
    if (sourceAccount !== state.owner) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
        "fund requires Owner signature (state.owner.require_auth).",
      );
    }
    if (state.status === 2) {
      return failContract(3);
    }
    if (now >= state.missionExpiry) {
      return failContract(5);
    }
    if (amount <= 0n) {
      return failContract(6);
    }
    const nextFunded = checkedAddI128(state.funded, amount);
    const nextUnlocked = checkedAddI128(state.unlocked, amount);
    if (!nextFunded.ok || !nextUnlocked.ok) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
        "Cumulative fund amount overflows signed i128 storage limits.",
      );
    }
    return succeed(
      {
        ...state,
        status: state.status === 0 ? 1 : state.status,
        funded: nextFunded.value,
        unlocked: nextUnlocked.value,
      },
      { deltaFunded: amount, deltaUnlocked: amount },
      `Owner funded ${formatStroopsToDecimal(amount)} (${amount} stroops).`,
    );
  }

  if (action === "grant") {
    const grantId = operation.grantId ?? operation.grant_id;
    const agent = operation.agent ?? operation.agentAddress;
    const vendor = operation.vendor ?? operation.vendorAddress;
    if (grantId === undefined) {
      return failLocal(LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, "grant requires grantId.");
    }
    if (!isValidGrantId(grantId)) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        "grantId must match ^[A-Za-z0-9_]{1,32}$.",
      );
    }
    if (agent === undefined || vendor === undefined) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
        "grant requires agent and vendor addresses.",
      );
    }
    if (!isValidStrKey(agent, "account")) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        "grant requires a signable Stellar G... account key for worker agent.",
      );
    }
    if (!isValidEntityStrKey(vendor)) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        "grant requires a valid Stellar StrKey address for vendor.",
      );
    }
    const capRes = opAmountField(operation.capStroops, operation.cap, "cap");
    if (!capRes.ok) {
      return failLocal(capRes.code, capRes.message);
    }
    const maxRes = parseMaxPerPaymentFields(operation, "");
    if (!maxRes.ok) {
      return failLocal(maxRes.code, maxRes.message);
    }
    const expRes = parseU64Timestamp(operation.expiry, "expiry");
    if (!expRes.ok) {
      return failLocal(LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, expRes.message);
    }
    const cap = capRes.value;
    const maxPerPayment = maxRes.value;
    const expiry = expRes.value;

    if (sourceAccount !== state.manager) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
        "grant requires Manager signature (state.manager.require_auth).",
      );
    }
    if (state.status !== 1) {
      return failContract(4);
    }
    if (now >= state.missionExpiry) {
      return failContract(5);
    }
    if (state.grants.some((g) => g.grantId === grantId)) {
      return failContract(8);
    }
    if (state.grantCount >= MAX_GRANTS) {
      return failContract(19);
    }
    if (cap <= 0n || maxPerPayment <= 0n) {
      return failContract(6);
    }
    if (
      maxPerPayment > cap ||
      expiry <= now ||
      expiry > state.missionExpiry ||
      isInvalidRoleAddressPair(state, agent, vendor, "grant")
    ) {
      return failContract(12);
    }
    if (!isPairApprovedInState(state, agent, vendor)) {
      return failContract(21);
    }
    if (cap > state.unlocked) {
      return failContract(7);
    }

    const nextActiveAllocated = checkedAddI128(state.activeAllocated, cap);
    if (!nextActiveAllocated.ok) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
        "activeAllocated overflows signed i128 storage limits.",
      );
    }

    const newGrant = {
      grantId,
      agent,
      vendor,
      cap,
      spent: 0n,
      maxPerPayment,
      expiry,
      revoked: false,
    };

    return succeed(
      {
        ...state,
        unlocked: state.unlocked - cap,
        activeAllocated: nextActiveAllocated.value,
        grantCount: state.grantCount + 1,
        grants: [...state.grants, newGrant],
      },
      { deltaUnlocked: -cap, deltaActiveAllocated: cap, grantId },
      `Manager created grant '${grantId}' with cap ${formatStroopsToDecimal(cap)}.`,
    );
  }

  if (action === "pay") {
    const grantId = operation.grantId ?? operation.grant_id;
    const invoiceId = operation.invoiceId ?? operation.invoice_id;
    const vendor = operation.vendor ?? operation.vendorAddress;
    if (grantId === undefined) {
      return failLocal(LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, "pay requires grantId.");
    }
    if (!isValidGrantId(grantId)) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        "grantId must match ^[A-Za-z0-9_]{1,32}$.",
      );
    }
    if (invoiceId === undefined) {
      return failLocal(LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, "pay requires invoiceId.");
    }
    if (!isValidInvoiceHex(invoiceId)) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_INVOICE_ID,
        "invoiceId must be 64 hex chars (no 0x prefix).",
      );
    }
    if (vendor === undefined) {
      return failLocal(LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, "pay requires vendor.");
    }
    if (!isValidEntityStrKey(vendor)) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
        "pay requires a valid Stellar StrKey address for vendor.",
      );
    }
    const amtRes = opAmountField(operation.amountStroops, operation.amount, "amount");
    if (!amtRes.ok) {
      return failLocal(amtRes.code, amtRes.message);
    }
    const amount = amtRes.value;
    const normalizedInvoice = invoiceId.toLowerCase();

    // Exact lib.rs check order: Grant lookup (#9) BEFORE grant.agent.require_auth()
    const grantIdx = state.grants.findIndex((g) => g.grantId === grantId);
    if (grantIdx === -1) {
      return failContract(9);
    }
    const grant = state.grants[grantIdx];
    if (sourceAccount !== grant.agent) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
        `pay on grant '${grantId}' requires worker agent ${grant.agent} signature.`,
      );
    }
    if (state.status !== 1) {
      return failContract(4);
    }
    if (now >= state.missionExpiry) {
      return failContract(5);
    }
    if (grant.revoked) {
      return failContract(10);
    }
    if (now >= grant.expiry) {
      return failContract(11);
    }
    if (vendor !== grant.vendor) {
      return failContract(13);
    }
    if (!isPairApprovedInState(state, grant.agent, vendor)) {
      return failContract(21);
    }
    if (amount <= 0n) {
      return failContract(6);
    }
    if (amount > grant.maxPerPayment) {
      return failContract(14);
    }
    const remaining = grant.cap - grant.spent;
    if (amount > remaining) {
      return failContract(15);
    }
    if (state.paidInvoices.includes(normalizedInvoice)) {
      return failContract(16);
    }

    const nextGrantSpent = checkedAddI128(grant.spent, amount);
    const nextTotalSpent = checkedAddI128(state.spent, amount);
    if (!nextGrantSpent.ok || !nextTotalSpent.ok) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
        "Cumulative spent balance overflows signed i128 storage limits.",
      );
    }

    const updatedGrant = {
      ...grant,
      spent: nextGrantSpent.value,
    };
    const nextGrants = state.grants.map((g, idx) => (idx === grantIdx ? updatedGrant : g));

    return succeed(
      {
        ...state,
        spent: nextTotalSpent.value,
        activeAllocated: state.activeAllocated - amount,
        grants: nextGrants,
        paidInvoices: [...state.paidInvoices, normalizedInvoice],
      },
      { deltaSpent: amount, deltaActiveAllocated: -amount, grantId, invoiceId: normalizedInvoice },
      `Agent paid ${formatStroopsToDecimal(amount)} from grant '${grantId}'.`,
    );
  }

  if (action === "revoke") {
    const grantId = operation.grantId ?? operation.grant_id;
    if (grantId === undefined) {
      return failLocal(LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST, "revoke requires grantId.");
    }
    if (!isValidGrantId(grantId)) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
        "grantId must match ^[A-Za-z0-9_]{1,32}$.",
      );
    }
    if (sourceAccount !== state.owner) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
        "revoke requires Owner signature (state.owner.require_auth).",
      );
    }
    if (state.status !== 1) {
      return failContract(4);
    }
    const grantIdx = state.grants.findIndex((g) => g.grantId === grantId);
    if (grantIdx === -1) {
      return failContract(9);
    }
    const grant = state.grants[grantIdx];
    if (grant.revoked) {
      return failContract(18);
    }
    const remaining = grant.cap - grant.spent;
    const nextUnlocked = checkedAddI128(state.unlocked, remaining);
    if (!nextUnlocked.ok) {
      return failLocal(
        LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
        "Unlocked balance overflows signed i128 during revoke.",
      );
    }
    const nextGrants = state.grants.map((g, idx) => (idx === grantIdx ? { ...g, revoked: true } : g));

    return succeed(
      {
        ...state,
        activeAllocated: state.activeAllocated - remaining,
        unlocked: nextUnlocked.value,
        grants: nextGrants,
      },
      { unlockedReturned: remaining, grantId },
      `Owner revoked grant '${grantId}', returning ${formatStroopsToDecimal(remaining)} to unlocked.`,
    );
  }

  // close
  if (sourceAccount !== state.owner) {
    return failLocal(
      LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
      "close requires Owner signature (state.owner.require_auth).",
    );
  }
  if (state.status === 2) {
    return failContract(3);
  }
  const refundableRes = checkedAddI128(state.unlocked, state.activeAllocated);
  const nextRefundedRes = refundableRes.ok
    ? checkedAddI128(state.refunded, refundableRes.value)
    : { ok: false, value: 0n };
  if (!refundableRes.ok || !nextRefundedRes.ok) {
    return failLocal(
      LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
      "Refunded balance overflows signed i128 during close.",
    );
  }
  const refundable = refundableRes.value;
  return succeed(
    {
      ...state,
      status: 2,
      unlocked: 0n,
      activeAllocated: 0n,
      refunded: nextRefundedRes.value,
    },
    { refunded: refundable },
    `Owner closed mission and refunded ${formatStroopsToDecimal(refundable)}.`,
  );
}

function checkStateAnchor(state, anchor, currentLedger) {
  const reasons = [];
  if (state.status !== anchor.status) {
    reasons.push(`status ${state.status} !== anchor ${anchor.status}`);
  }
  if (state.funded !== anchor.fundedStroops) {
    reasons.push(`funded ${state.funded} !== anchor ${anchor.fundedStroops}`);
  }
  if (state.spent !== anchor.spentStroops) {
    reasons.push(`spent ${state.spent} !== anchor ${anchor.spentStroops}`);
  }
  if (state.unlocked !== anchor.unlockedStroops) {
    reasons.push(`unlocked ${state.unlocked} !== anchor ${anchor.unlockedStroops}`);
  }
  if (anchor.activeAllocatedStroops !== undefined && state.activeAllocated !== anchor.activeAllocatedStroops) {
    reasons.push(`activeAllocated ${state.activeAllocated} !== anchor ${anchor.activeAllocatedStroops}`);
  }
  if (anchor.refundedStroops !== undefined && state.refunded !== anchor.refundedStroops) {
    reasons.push(`refunded ${state.refunded} !== anchor ${anchor.refundedStroops}`);
  }
  if (currentLedger < anchor.ledger) {
    reasons.push(`currentLedger ${currentLedger} < anchor.ledger ${anchor.ledger}`);
  }
  return Object.freeze({ ok: reasons.length === 0, reasons: Object.freeze(reasons) });
}

/**
 * Validates a mission manifest, verifies optional expectedStateAnchor freshness,
 * and simulates every operation sequentially in local preflight.
 * @param {unknown} rawManifest
 * @param {import("./policy-engine.d.ts").SimulatePlanOptions} [options]
 * @returns {import("./policy-engine.d.ts").PlanSimulationResult}
 */
export function simulateMissionPlan(rawManifest, options = {}) {
  const validation = validateMissionManifest(rawManifest);
  if (!validation.ok) {
    return Object.freeze({
      ok: false,
      verificationLayer: VERIFICATION_LAYER,
      errorKind: "local_planner",
      localErrorCode: validation.localErrorCode,
      contractError: null,
      message: validation.message,
      validationErrors: validation.errors,
      anchorCheck: null,
      initialState: null,
      finalState: null,
      steps: Object.freeze([]),
      summary: Object.freeze({
        totalOperations: 0,
        succeededCount: 0,
        failedCount: 0,
        localErrorCount: validation.errors.length,
        contractErrorCount: 0,
        invariantOk: false,
      }),
    });
  }

  const m = validation.manifest;
  const lockLiveClock = options?.lockLiveClock === true;

  if (lockLiveClock && (m.initialTimestamp !== undefined || m.evaluationTimestamp !== undefined)) {
    return Object.freeze({
      ok: false,
      verificationLayer: VERIFICATION_LAYER,
      errorKind: "local_planner",
      localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
      contractError: null,
      message: "Manifest initialTimestamp/evaluationTimestamp overrides are blocked in live RPC planning mode.",
      validationErrors: Object.freeze([]),
      anchorCheck: null,
      initialState: null,
      finalState: null,
      steps: Object.freeze([]),
      summary: Object.freeze({
        totalOperations: m.operations.length,
        succeededCount: 0,
        failedCount: 0,
        localErrorCount: 1,
        contractErrorCount: 0,
        invariantOk: false,
      }),
    });
  }

  let startNow = 0n;
  if (options?.now !== undefined) {
    const nowOpt = parseU64Timestamp(options.now, "now");
    if (!nowOpt.ok) {
      return Object.freeze({
        ok: false,
        verificationLayer: VERIFICATION_LAYER,
        errorKind: "local_planner",
        localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
        contractError: null,
        message: nowOpt.message,
        validationErrors: Object.freeze([]),
        anchorCheck: null,
        initialState: null,
        finalState: null,
        steps: Object.freeze([]),
        summary: Object.freeze({
          totalOperations: 0,
          succeededCount: 0,
          failedCount: 0,
          localErrorCount: 1,
          contractErrorCount: 0,
          invariantOk: false,
        }),
      });
    }
    startNow = nowOpt.value;
  } else if (m.initialTimestamp !== undefined) {
    startNow = m.initialTimestamp;
  } else if (options?.initialState) {
    startNow = options.initialState.now;
  }

  let initialState;
  try {
    initialState = options?.initialState
      ? freezeSandboxState({
          ...options.initialState,
          now: startNow,
          currentLedger:
            options.currentLedger !== undefined
              ? parseSafeNonNegInt(options.currentLedger, "currentLedger").value ??
                options.initialState.currentLedger
              : options.initialState.currentLedger,
        })
      : createSandboxState({
          contractId: m.contractId,
          assetContractId: m.assetContractId,
          owner: m.actors.owner.address,
          manager: m.actors.manager.address,
          missionExpiry: m.missionExpiry,
          now: startNow,
          currentLedger: options?.currentLedger ?? 0,
        });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid initialState.";
    return Object.freeze({
      ok: false,
      verificationLayer: VERIFICATION_LAYER,
      errorKind: "local_planner",
      localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      contractError: null,
      message: msg,
      validationErrors: Object.freeze([]),
      anchorCheck: null,
      initialState: null,
      finalState: null,
      steps: Object.freeze([]),
      summary: Object.freeze({
        totalOperations: 0,
        succeededCount: 0,
        failedCount: 0,
        localErrorCount: 1,
        contractErrorCount: 0,
        invariantOk: false,
      }),
    });
  }

  if (options?.initialState) {
    const init = options.initialState;
    const identityMismatches = [];
    if (init.contractId !== m.contractId) {
      identityMismatches.push(`contractId ${init.contractId} !== ${m.contractId}`);
    }
    if (init.assetContractId !== m.assetContractId) {
      identityMismatches.push(`assetContractId ${init.assetContractId} !== ${m.assetContractId}`);
    }
    if (init.owner !== m.actors.owner.address) {
      identityMismatches.push(`owner ${init.owner} !== ${m.actors.owner.address}`);
    }
    if (init.manager !== m.actors.manager.address) {
      identityMismatches.push(`manager ${init.manager} !== ${m.actors.manager.address}`);
    }
    if (init.missionExpiry !== m.missionExpiry) {
      identityMismatches.push(
        `missionExpiry ${init.missionExpiry.toString()} !== ${m.missionExpiry.toString()}`,
      );
    }
    if (identityMismatches.length > 0) {
      return Object.freeze({
        ok: false,
        verificationLayer: VERIFICATION_LAYER,
        errorKind: "local_planner",
        localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE,
        contractError: null,
        message: `LOCAL_STALE_STATE: initialState identity mismatches manifest (${identityMismatches.join("; ")}).`,
        validationErrors: Object.freeze([]),
        anchorCheck: null,
        initialState,
        finalState: initialState,
        steps: Object.freeze([]),
        summary: Object.freeze({
          totalOperations: m.operations.length,
          succeededCount: 0,
          failedCount: 0,
          localErrorCount: 1,
          contractErrorCount: 0,
          invariantOk: initialState.invariantOk,
        }),
      });
    }
  }

  let plannedAdditionalFund = 0n;
  for (const op of m.operations) {
    if (op.action === "fund" && typeof op.amountStroops === "bigint") {
      const added = checkedAddI128(plannedAdditionalFund, op.amountStroops);
      if (!added.ok) {
        return Object.freeze({
          ok: false,
          verificationLayer: VERIFICATION_LAYER,
          errorKind: "local_planner",
          localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
          contractError: null,
          message: "Planned fund operations overflow signed i128.",
          validationErrors: Object.freeze([]),
          anchorCheck: null,
          initialState,
          finalState: initialState,
          steps: Object.freeze([]),
          summary: Object.freeze({
            totalOperations: m.operations.length,
            succeededCount: 0,
            failedCount: 0,
            localErrorCount: 1,
            contractErrorCount: 0,
            invariantOk: initialState.invariantOk,
          }),
        });
      }
      plannedAdditionalFund = added.value;
    }
  }
  const projectedTotalFunded = checkedAddI128(initialState.funded, plannedAdditionalFund);
  if (!projectedTotalFunded.ok) {
    return Object.freeze({
      ok: false,
      verificationLayer: VERIFICATION_LAYER,
      errorKind: "local_planner",
      localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
      contractError: null,
      message: "initialState.funded + planned fund operations overflows signed i128.",
      validationErrors: Object.freeze([]),
      anchorCheck: null,
      initialState,
      finalState: initialState,
      steps: Object.freeze([]),
      summary: Object.freeze({
        totalOperations: m.operations.length,
        succeededCount: 0,
        failedCount: 0,
        localErrorCount: 1,
        contractErrorCount: 0,
        invariantOk: initialState.invariantOk,
      }),
    });
  }
  if (projectedTotalFunded.value > m.budgetStroops) {
    return Object.freeze({
      ok: false,
      verificationLayer: VERIFICATION_LAYER,
      errorKind: "local_planner",
      localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
      contractError: null,
      message: `Projected total funded (${projectedTotalFunded.value.toString()} = initial ${initialState.funded.toString()} + planned ${plannedAdditionalFund.toString()}) exceeds total mission budgetStroops ceiling (${m.budgetStroops.toString()}).`,
      validationErrors: Object.freeze([]),
      anchorCheck: null,
      initialState,
      finalState: initialState,
      steps: Object.freeze([]),
      summary: Object.freeze({
        totalOperations: m.operations.length,
        succeededCount: 0,
        failedCount: 0,
        localErrorCount: 1,
        contractErrorCount: 0,
        invariantOk: initialState.invariantOk,
      }),
    });
  }

  let anchorCheck = null;
  if (m.expectedStateAnchor) {
    anchorCheck = checkStateAnchor(initialState, m.expectedStateAnchor, initialState.currentLedger);
    if (!anchorCheck.ok) {
      return Object.freeze({
        ok: false,
        verificationLayer: VERIFICATION_LAYER,
        errorKind: "local_planner",
        localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE,
        contractError: null,
        message: `LOCAL_STALE_STATE: ${anchorCheck.reasons.join("; ")}`,
        validationErrors: Object.freeze([]),
        anchorCheck,
        initialState,
        finalState: initialState,
        steps: Object.freeze([]),
        summary: Object.freeze({
          totalOperations: m.operations.length,
          succeededCount: 0,
          failedCount: 0,
          localErrorCount: 1,
          contractErrorCount: 0,
          invariantOk: initialState.invariantOk,
        }),
      });
    }
  }

  const stopOnFailure = options?.stopOnFailure === true;
  let currentState = initialState;
  let simClock = initialState.now;
  const steps = [];
  let succeededCount = 0;
  let failedCount = 0;
  let localErrorCount = 0;
  let contractErrorCount = 0;

  for (let i = 0; i < m.operations.length; i += 1) {
    const op = m.operations[i];
    if (!lockLiveClock && op.timestamp !== undefined && op.timestamp < simClock) {
      return Object.freeze({
        ok: false,
        verificationLayer: VERIFICATION_LAYER,
        errorKind: "local_planner",
        localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
        contractError: null,
        message: `Simulation clock cannot move backward (${op.timestamp.toString()} < ${simClock.toString()}).`,
        validationErrors: Object.freeze([]),
        anchorCheck,
        initialState,
        finalState: currentState,
        steps: Object.freeze(steps),
        summary: Object.freeze({
          totalOperations: m.operations.length,
          succeededCount,
          failedCount: failedCount + 1,
          localErrorCount: localErrorCount + 1,
          contractErrorCount,
          invariantOk: currentState.invariantOk,
        }),
      });
    }

    const stepNow = lockLiveClock
      ? simClock
      : op.timestamp !== undefined
        ? op.timestamp
        : simClock;

    const stepRes = evaluateOperation(currentState, op, {
      now: stepNow,
      lockLiveClock,
    });
    steps.push(
      Object.freeze({
        index: i,
        ...stepRes,
      }),
    );

    if (stepNow > simClock) {
      simClock = stepNow;
    }

    if (stepRes.ok) {
      currentState = stepRes.state;
      if (currentState.now > simClock) {
        simClock = currentState.now;
      }
      succeededCount += 1;
    } else {
      failedCount += 1;
      if (stepRes.errorKind === "local_planner") {
        localErrorCount += 1;
      } else {
        contractErrorCount += 1;
      }
      if (simClock > currentState.now) {
        currentState = freezeSandboxState({
          ...currentState,
          now: simClock,
        });
      }
      if (stepRes.localErrorCode === LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP || stopOnFailure) {
        if (stepRes.localErrorCode === LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP) {
          return Object.freeze({
            ok: false,
            verificationLayer: VERIFICATION_LAYER,
            errorKind: "local_planner",
            localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
            contractError: null,
            message: stepRes.message,
            validationErrors: Object.freeze([]),
            anchorCheck,
            initialState,
            finalState: currentState,
            steps: Object.freeze(steps),
            summary: Object.freeze({
              totalOperations: m.operations.length,
              succeededCount,
              failedCount,
              localErrorCount,
              contractErrorCount,
              invariantOk: currentState.invariantOk,
            }),
          });
        }
        break;
      }
    }
  }

  if (m.evaluationTimestamp !== undefined && !lockLiveClock) {
    if (m.evaluationTimestamp < simClock || m.evaluationTimestamp < currentState.now) {
      return Object.freeze({
        ok: false,
        verificationLayer: VERIFICATION_LAYER,
        errorKind: "local_planner",
        localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
        contractError: null,
        message: `evaluationTimestamp (${m.evaluationTimestamp.toString()}) precedes last simulated attempt clock (${simClock.toString()}).`,
        validationErrors: Object.freeze([]),
        anchorCheck,
        initialState,
        finalState: currentState,
        steps: Object.freeze(steps),
        summary: Object.freeze({
          totalOperations: m.operations.length,
          succeededCount,
          failedCount: failedCount + 1,
          localErrorCount: localErrorCount + 1,
          contractErrorCount,
          invariantOk: currentState.invariantOk,
        }),
      });
    }
    currentState = freezeSandboxState({
      ...currentState,
      now: m.evaluationTimestamp,
    });
  }

  const overallOk = failedCount === 0 && currentState.invariantOk;
  const firstFailure = steps.find((s) => !s.ok) ?? null;

  return Object.freeze({
    ok: overallOk,
    verificationLayer: VERIFICATION_LAYER,
    errorKind: firstFailure ? firstFailure.errorKind : null,
    localErrorCode: firstFailure ? firstFailure.localErrorCode : null,
    contractError: firstFailure ? firstFailure.contractError : null,
    message: overallOk
      ? `Local preflight simulated ${succeededCount}/${m.operations.length} operations cleanly.`
      : firstFailure
        ? firstFailure.message
        : "Accounting invariant failed during local preflight.",
    validationErrors: Object.freeze([]),
    anchorCheck,
    initialState,
    finalState: currentState,
    steps: Object.freeze(steps),
    summary: Object.freeze({
      totalOperations: m.operations.length,
      succeededCount,
      failedCount,
      localErrorCount,
      contractErrorCount,
      invariantOk: currentState.invariantOk,
    }),
  });
}

function serializeOperationForExport(op) {
  const out = {
    opId: op.opId,
    action: op.action,
    actorAlias: op.actorAlias,
    sourceAccount: op.sourceAccount,
  };
  if (op.contractId !== undefined) out.contractId = op.contractId;
  if (op.networkPassphrase !== undefined) out.networkPassphrase = op.networkPassphrase;
  if (op.timestamp !== undefined) out.timestamp = String(op.timestamp);
  if (op.agent !== undefined) out.agent = op.agent;
  if (op.vendor !== undefined) out.vendor = op.vendor;
  if (op.grantId !== undefined) out.grantId = op.grantId;
  if (op.invoiceId !== undefined) out.invoiceId = op.invoiceId;
  if (op.amountStroops !== undefined) {
    out.amountStroops = String(op.amountStroops);
  } else if (op.amount !== undefined) {
    out.amount = typeof op.amount === "bigint" ? formatStroopsToDecimal(op.amount) : op.amount;
  }
  if (op.capStroops !== undefined) {
    out.capStroops = String(op.capStroops);
  } else if (op.cap !== undefined) {
    out.cap = typeof op.cap === "bigint" ? formatStroopsToDecimal(op.cap) : op.cap;
  }
  const rawMaxStroops = op.maxPerPaymentStroops ?? op.max_per_payment_stroops;
  const rawMaxDec = op.maxPerPayment ?? op.max_per_payment;
  if (rawMaxStroops !== undefined) {
    out.maxPerPaymentStroops = String(rawMaxStroops);
  } else if (rawMaxDec !== undefined) {
    out.maxPerPayment =
      typeof rawMaxDec === "bigint" ? formatStroopsToDecimal(rawMaxDec) : rawMaxDec;
  }
  if (op.expiry !== undefined) out.expiry = String(op.expiry);
  return Object.freeze(out);
}

/**
 * Exports an immutable JSON-safe Mission Manifest from a SandboxState.
 * Never fabricates a fake expectedStateAnchor from simulated state or static ledgers.
 * @param {import("./policy-engine.d.ts").SandboxState} state
 * @param {import("./policy-engine.d.ts").ExportManifestOptions} [options]
 * @returns {import("./policy-engine.d.ts").ExportedMissionManifest}
 */
export function exportSandboxToManifest(state, options = {}) {
  if (!isRecord(state) || !isValidStrKey(state.contractId, "contract")) {
    throw new Error("LOCAL_MALFORMED_MANIFEST: exportSandboxToManifest requires a valid SandboxState.");
  }

  if (options?.includeAnchor === true && options?.expectedStateAnchor?.source !== "live_rpc") {
    throw new Error(
      "Refusing to fabricate expectedStateAnchor from simulated sandbox state (requires verified live_rpc anchor).",
    );
  }

  const operations = Array.isArray(options?.operations)
    ? options.operations.map(serializeOperationForExport)
    : [];

  const aliasFromOps = (addr) => {
    for (const op of operations) {
      if (op.sourceAccount === addr && typeof op.actorAlias === "string" && op.actorAlias.length > 0) {
        return op.actorAlias;
      }
    }
    return null;
  };

  const workers = Array.isArray(options?.workers)
    ? options.workers.map((w) =>
        Object.freeze({
          alias: w.alias,
          address: w.address,
          grantId: w.grantId,
          vendorAlias: w.vendorAlias,
          vendorAddress: w.vendorAddress,
          capStroops: String(w.capStroops ?? parseDecimalToStroops(w.cap)),
          maxPerPaymentStroops: String(
            w.maxPerPaymentStroops ?? parseDecimalToStroops(w.maxPerPayment),
          ),
          expiry: String(w.expiry),
        }),
      )
    : state.grants.map((g, idx) =>
        Object.freeze({
          alias: aliasFromOps(g.agent) ?? `worker_${idx + 1}`,
          address: g.agent,
          grantId: g.grantId,
          vendorAlias: `vendor_${idx + 1}`,
          vendorAddress: g.vendor,
          capStroops: g.cap.toString(),
          maxPerPaymentStroops: g.maxPerPayment.toString(),
          expiry: g.expiry.toString(),
        }),
      );

  const workerCapsTotal = workers.reduce(
    (sum, w) => sum + BigInt(w.capStroops),
    0n,
  );
  const fundOpsTotal = operations.reduce((sum, op) => {
    if (op.action !== "fund") return sum;
    if (op.amountStroops !== undefined) return sum + BigInt(op.amountStroops);
    if (op.amount !== undefined) return sum + parseDecimalToStroops(op.amount);
    return sum;
  }, 0n);

  let budgetStroops;
  if (options?.budgetStroops !== undefined) {
    budgetStroops = parseStrictNonNegIntegerStroops(options.budgetStroops, "budgetStroops");
  } else {
    budgetStroops = state.funded;
    if (fundOpsTotal > budgetStroops) budgetStroops = fundOpsTotal;
    if (workerCapsTotal > budgetStroops) budgetStroops = workerCapsTotal;
  }

  const anchor =
    options?.expectedStateAnchor?.source === "live_rpc"
      ? Object.freeze({
          status: options.expectedStateAnchor.status,
          ledger: options.expectedStateAnchor.ledger,
          fundedStroops: String(options.expectedStateAnchor.fundedStroops),
          spentStroops: String(options.expectedStateAnchor.spentStroops),
          unlockedStroops: String(options.expectedStateAnchor.unlockedStroops),
        })
      : undefined;

  return Object.freeze({
    schemaVersion: options?.schemaVersion ?? "1.0",
    networkPassphrase: state.networkPassphrase,
    contractId: state.contractId,
    assetContractId: state.assetContractId,
    actors: Object.freeze({
      owner: Object.freeze({
        alias: options?.ownerAlias ?? "f402-owner",
        address: state.owner,
      }),
      manager: Object.freeze({
        alias: options?.managerAlias ?? "f402-manager",
        address: state.manager,
      }),
      workers: Object.freeze(workers),
    }),
    budgetStroops: budgetStroops.toString(),
    missionExpiry: state.missionExpiry.toString(),
    ...(options?.initialTimestamp !== undefined
      ? { initialTimestamp: String(options.initialTimestamp) }
      : {}),
    ...(options?.evaluationTimestamp !== undefined
      ? { evaluationTimestamp: String(options.evaluationTimestamp) }
      : {}),
    ...(anchor ? { expectedStateAnchor: anchor } : {}),
    operations: Object.freeze(operations),
  });
}
