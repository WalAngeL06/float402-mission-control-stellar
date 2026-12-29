// Deterministic cross-layer parity test vectors matching contracts/mission-vault/src/lib.rs.
// Pure browser-safe ESM: zero Node built-ins, zero external SDK imports, zero 0x hashes or S-keys.

import {
  CONTRACT_ERRORS,
  LOCAL_PLANNER_ERRORS,
  MAX_APPROVED_PAIRS,
  MAX_GRANTS,
  TESTNET_NETWORK_PASSPHRASE,
  UNSUPPORTED_IN_LOCAL_ENGINE,
} from "./policy-engine.mjs";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const VERSION_BYTE_ACCOUNT_ID = 6 << 3;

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

function encodeBase32StrKey(bytes35) {
  let out = "";
  let bits = 0;
  let value = 0;
  for (let i = 0; i < bytes35.length; i += 1) {
    value = (value << 8) | bytes35[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

/**
 * Deterministically builds a valid CRC16-XModem Stellar G... account key without Node or SDK deps.
 * @param {number} namespaceByte
 * @param {number} index
 * @returns {string}
 */
export function makeDeterministicAccountKey(namespaceByte, index) {
  const raw = new Uint8Array(35);
  raw[0] = VERSION_BYTE_ACCOUNT_ID;
  raw[1] = namespaceByte & 0xff;
  raw[2] = (index >>> 8) & 0xff;
  raw[3] = index & 0xff;
  for (let i = 4; i < 33; i += 1) {
    raw[i] = ((namespaceByte * 31 + index * 17 + i * 13) & 0xff);
  }
  const crc = crc16XModem(raw.subarray(0, 33));
  raw[33] = crc & 0xff;
  raw[34] = (crc >>> 8) & 0xff;
  return encodeBase32StrKey(raw);
}

/**
 * Deterministically builds a 64-char lowercase hex 32-byte invoice ID (without 0x prefix).
 * @param {number} seedByte
 * @param {number} [tagByte=0]
 * @returns {string}
 */
export function makeDeterministicInvoiceHex(seedByte, tagByte = 0) {
  let hex = "";
  for (let i = 0; i < 32; i += 1) {
    const byte = ((seedByte * 29 + tagByte * 11 + i * 7) & 0xff);
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

export const PARITY_ACTORS = Object.freeze({
  contractId: "CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ",
  assetContractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  owner: "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I",
  manager: "GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO",
  research: "GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW",
  vision: "GCONQXSRTF2IJ5SUIKDVJQWHSKPLRX7FOXUKA25OLYCOPNKKUKGBVSXE",
  vendorResearch: "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
  vendorVision: "GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL",
  outsider: makeDeterministicAccountKey(0xaa, 1),
});

export const PARITY_TIMESTAMPS = Object.freeze({
  nowStart: 1_700_000_000n,
  grantExpiry: 1_700_003_600n,
  missionExpiry: 1_700_086_400n,
});

export const PARITY_INVOICES = Object.freeze({
  r1: "f32b1390386d086044d6a52b47f90232bb26e5d9da5754c8fbc8fecc4f603ebf",
  v1: "2fe0e060095f23be7af4c9cbee41a0b251628a8c59b65f941c66997d39bc1ecb",
  r2: "7cf97165767679ba9c6ac7b04b99562c7e5ddac1602d6972c85a27cce7a2cefc",
  vOverCap: "eb51b69848516bf4896f70e8400df46b1d689253a8a9bf32062374628f35eb36",
  vWrongVendor: "66333edc37f96468326e76d5e7e20b2917cab39f0c83e333219c8f7e5dcb34a0",
  extra1: makeDeterministicInvoiceHex(11, 1),
  extra2: makeDeterministicInvoiceHex(12, 2),
  extra3: makeDeterministicInvoiceHex(13, 3),
});

/**
 * Builds a complete, valid Mission Manifest representing the normal lifecycle:
 * approve_pair -> fund -> grant -> pay -> revoke -> close/refund.
 */
export function buildCanonicalLifecycleManifest() {
  return {
    schemaVersion: "1.0",
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    contractId: PARITY_ACTORS.contractId,
    assetContractId: PARITY_ACTORS.assetContractId,
    actors: {
      owner: { alias: "f402-owner", address: PARITY_ACTORS.owner },
      manager: { alias: "f402-manager", address: PARITY_ACTORS.manager },
      workers: [
        {
          alias: "f402-research",
          address: PARITY_ACTORS.research,
          grantId: "research",
          vendorAlias: "f402-vendor-research",
          vendorAddress: PARITY_ACTORS.vendorResearch,
          capStroops: "4000000",
          maxPerPaymentStroops: "2000000",
          expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        },
        {
          alias: "f402-vision",
          address: PARITY_ACTORS.vision,
          grantId: "vision",
          vendorAlias: "f402-vendor-vision",
          vendorAddress: PARITY_ACTORS.vendorVision,
          cap: "0.30",
          maxPerPayment: "0.25",
          expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        },
      ],
    },
    budget: "1.00",
    missionExpiry: PARITY_TIMESTAMPS.missionExpiry.toString(),
    expectedStateAnchor: {
      status: 0,
      ledger: 6494325,
      fundedStroops: "0",
      spentStroops: "0",
      unlockedStroops: "0",
    },
    operations: [
      {
        opId: "op_approve_research",
        action: "approve_pair",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      {
        opId: "op_approve_vision",
        action: "approve_pair",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.vision,
        vendor: PARITY_ACTORS.vendorVision,
      },
      {
        opId: "op_fund",
        action: "fund",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        amount: "1.00",
      },
      {
        opId: "op_grant_research",
        action: "grant",
        actorAlias: "f402-manager",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "research",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "4000000",
        maxPerPaymentStroops: "2000000",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
      },
      {
        opId: "op_grant_vision",
        action: "grant",
        actorAlias: "f402-manager",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "vision",
        agent: PARITY_ACTORS.vision,
        vendor: PARITY_ACTORS.vendorVision,
        cap: "0.30",
        maxPerPayment: "0.25",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
      },
      {
        opId: "op_pay_r1",
        action: "pay",
        actorAlias: "f402-research",
        sourceAccount: PARITY_ACTORS.research,
        grantId: "research",
        invoiceId: PARITY_INVOICES.r1,
        vendor: PARITY_ACTORS.vendorResearch,
        amount: "0.12",
      },
      {
        opId: "op_pay_v1",
        action: "pay",
        actorAlias: "f402-vision",
        sourceAccount: PARITY_ACTORS.vision,
        grantId: "vision",
        invoiceId: PARITY_INVOICES.v1,
        vendor: PARITY_ACTORS.vendorVision,
        amountStroops: "1000000",
      },
      {
        opId: "op_pay_r2",
        action: "pay",
        actorAlias: "f402-research",
        sourceAccount: PARITY_ACTORS.research,
        grantId: "research",
        invoiceId: PARITY_INVOICES.r2,
        vendor: PARITY_ACTORS.vendorResearch,
        amount: "0.08",
      },
      {
        opId: "op_revoke_vision",
        action: "revoke",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        grantId: "vision",
      },
      {
        opId: "op_close",
        action: "close",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
      },
    ],
  };
}

export const LIFECYCLE_EXPECTED_SUMMARY = Object.freeze({
  totalOperations: 10,
  succeededCount: 10,
  failedCount: 0,
  finalStatus: 2,
  fundedStroops: 10_000_000n,
  spentStroops: 3_000_000n,
  unlockedStroops: 0n,
  activeAllocatedStroops: 0n,
  refundedStroops: 7_000_000n,
  grantCount: 2,
  afterRevokeVisionUnlockedStroops: 5_000_000n,
  afterRevokeVisionAllocatedStroops: 2_000_000n,
});

export const CLOSED_CONTRACT_VECTORS = Object.freeze([
  Object.freeze({
    id: "closed_approve_pair",
    operation: Object.freeze({
      opId: "closed_ap",
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.outsider,
      vendor: PARITY_ACTORS.vendorResearch,
    }),
    expectedErrorKind: "contract_rule",
    expectedContractCode: 3,
    expectedContractName: CONTRACT_ERRORS[3].name,
  }),
  Object.freeze({
    id: "closed_revoke_pair",
    operation: Object.freeze({
      opId: "closed_rp",
      action: "revoke_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    }),
    expectedErrorKind: "contract_rule",
    expectedContractCode: 3,
    expectedContractName: CONTRACT_ERRORS[3].name,
  }),
  Object.freeze({
    id: "closed_fund",
    operation: Object.freeze({
      opId: "closed_fund",
      action: "fund",
      sourceAccount: PARITY_ACTORS.owner,
      amountStroops: "1000000",
    }),
    expectedErrorKind: "contract_rule",
    expectedContractCode: 3,
    expectedContractName: CONTRACT_ERRORS[3].name,
  }),
  Object.freeze({
    id: "closed_close",
    operation: Object.freeze({
      opId: "closed_close",
      action: "close",
      sourceAccount: PARITY_ACTORS.owner,
    }),
    expectedErrorKind: "contract_rule",
    expectedContractCode: 3,
    expectedContractName: CONTRACT_ERRORS[3].name,
  }),
  Object.freeze({
    id: "closed_grant",
    operation: Object.freeze({
      opId: "closed_grant",
      action: "grant",
      sourceAccount: PARITY_ACTORS.manager,
      grantId: "post_close",
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
      capStroops: "1000000",
      maxPerPaymentStroops: "500000",
      expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
    }),
    expectedErrorKind: "contract_rule",
    expectedContractCode: 4,
    expectedContractName: CONTRACT_ERRORS[4].name,
  }),
  Object.freeze({
    id: "closed_revoke",
    operation: Object.freeze({
      opId: "closed_revoke",
      action: "revoke",
      sourceAccount: PARITY_ACTORS.owner,
      grantId: "research",
    }),
    expectedErrorKind: "contract_rule",
    expectedContractCode: 4,
    expectedContractName: CONTRACT_ERRORS[4].name,
  }),
  Object.freeze({
    id: "closed_pay_missing_grant_first",
    operation: Object.freeze({
      opId: "closed_pay_missing",
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "does_not_exist",
      invoiceId: PARITY_INVOICES.extra1,
      vendor: PARITY_ACTORS.vendorResearch,
      amountStroops: "500000",
    }),
    expectedErrorKind: "contract_rule",
    expectedContractCode: 9,
    expectedContractName: CONTRACT_ERRORS[9].name,
  }),
  Object.freeze({
    id: "closed_pay_existing_grant",
    operation: Object.freeze({
      opId: "closed_pay_existing",
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: PARITY_INVOICES.extra2,
      vendor: PARITY_ACTORS.vendorResearch,
      amountStroops: "500000",
    }),
    expectedErrorKind: "contract_rule",
    expectedContractCode: 4,
    expectedContractName: CONTRACT_ERRORS[4].name,
  }),
]);

export const CONTRACT_FAILURE_VECTORS = Object.freeze([
  Object.freeze({
    id: "invalid_vendor_13",
    description: "Worker pays wrong vendor address on active grant",
    expectedCode: 13,
    expectedName: CONTRACT_ERRORS[13].name,
  }),
  Object.freeze({
    id: "exceeds_max_per_payment_14",
    description: "Payment exceeds grant.maxPerPayment even when remaining cap is larger",
    expectedCode: 14,
    expectedName: CONTRACT_ERRORS[14].name,
  }),
  Object.freeze({
    id: "exceeds_grant_remaining_15",
    description: "Payment within maxPerPayment exceeds remaining grant cap",
    expectedCode: 15,
    expectedName: CONTRACT_ERRORS[15].name,
  }),
  Object.freeze({
    id: "invoice_already_paid_16",
    description: "Replaying paid 32-byte invoice_id (same or cross grant, case-insensitive)",
    expectedCode: 16,
    expectedName: CONTRACT_ERRORS[16].name,
  }),
  Object.freeze({
    id: "mission_expired_5",
    description: "Timestamp >= missionExpiry blocks approve_pair, fund, grant, pay",
    expectedCode: 5,
    expectedName: CONTRACT_ERRORS[5].name,
  }),
  Object.freeze({
    id: "grant_expired_11",
    description: "Timestamp >= grant.expiry blocks pay while owner revoke still succeeds",
    expectedCode: 11,
    expectedName: CONTRACT_ERRORS[11].name,
  }),
  Object.freeze({
    id: "grant_revoked_10_and_already_revoked_18",
    description: "Permanent revoke blocks pay (#10) and repeated revoke (#18)",
    expectedCodes: Object.freeze([10, 18]),
  }),
  Object.freeze({
    id: "reversible_revoke_pair_21",
    description: "revoke_pair pauses active grants (#21) until owner re-calls approve_pair",
    expectedCode: 21,
    expectedName: CONTRACT_ERRORS[21].name,
  }),
  Object.freeze({
    id: "max_grants_32_cumulative_19",
    description: `Cumulative ${MAX_GRANTS} grants reached even after revoke`,
    expectedCode: 19,
    expectedName: CONTRACT_ERRORS[19].name,
  }),
  Object.freeze({
    id: "max_approved_pairs_64_live_23",
    description: `Live ${MAX_APPROVED_PAIRS} pairs limit (#23) with slot reuse after revoke_pair`,
    expectedCode: 23,
    expectedName: CONTRACT_ERRORS[23].name,
  }),
]);

export const LOCAL_PLANNER_VECTORS = Object.freeze([
  Object.freeze({
    id: "local_wrong_actor_owner_action",
    expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_ACTOR,
    operation: Object.freeze({
      opId: "bad_actor_close",
      action: "close",
      sourceAccount: PARITY_ACTORS.manager,
    }),
  }),
  Object.freeze({
    id: "local_invalid_source_contract_id",
    expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_SOURCE_ACCOUNT,
    operation: Object.freeze({
      opId: "contract_signer",
      action: "fund",
      sourceAccount: PARITY_ACTORS.contractId,
      amountStroops: "1000000",
    }),
  }),
  Object.freeze({
    id: "local_wrong_network",
    expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
    operation: Object.freeze({
      opId: "mainnet_op",
      action: "close",
      sourceAccount: PARITY_ACTORS.owner,
      networkPassphrase: "Public Global Stellar Network ; September 2015",
    }),
  }),
  Object.freeze({
    id: "local_invalid_amount_float",
    expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
    operation: Object.freeze({
      opId: "float_amt",
      action: "fund",
      sourceAccount: PARITY_ACTORS.owner,
      amount: 1.5,
    }),
  }),
  Object.freeze({
    id: "local_invalid_address",
    expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
    operation: Object.freeze({
      opId: "bad_addr",
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: "GBADADDRESS",
      vendor: PARITY_ACTORS.vendorResearch,
    }),
  }),
  Object.freeze({
    id: "local_invalid_grant_id",
    expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
    operation: Object.freeze({
      opId: "bad_gid",
      action: "revoke",
      sourceAccount: PARITY_ACTORS.owner,
      grantId: "bad-grant-id!",
    }),
  }),
  Object.freeze({
    id: "local_invalid_invoice_id",
    expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_INVOICE_ID,
    operation: Object.freeze({
      opId: "bad_inv",
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: "zzzz",
      vendor: PARITY_ACTORS.vendorResearch,
      amount: "0.10",
    }),
  }),
  Object.freeze({
    id: "local_unknown_action",
    expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_UNKNOWN_ACTION,
    operation: Object.freeze({
      opId: "bad_action",
      action: "withdraw_all",
      sourceAccount: PARITY_ACTORS.owner,
    }),
  }),
]);

export const UNSUPPORTED_PARITY_EXPECTATION = Object.freeze({
  codes: Object.freeze([1, 2, 17, 20]),
  names: Object.freeze([
    "NotInitialized",
    "InvalidConstructor",
    "ArithmeticOverflow",
    "TokenTransferMismatch",
  ]),
  entries: UNSUPPORTED_IN_LOCAL_ENGINE,
});
