import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  callsIn,
  checkAccountingInvariant,
  DECIMALS,
  formatAssetAmount,
  isStellarAccount,
  isStellarContract,
  isStellarTxHash,
  parseStrictNonNegativeBigInt,
  parseStrictSafeNonNegInt,
  pct,
  shareBps,
  shortAddress,
  STROOPS_PER_UNIT,
  stroopsExact,
  stroopsToDecimal,
} from "./format.ts";

function flipChar(str: string, index: number): string {
  const replacement = str[index] === "A" ? "B" : "A";
  return `${str.slice(0, index)}${replacement}${str.slice(index + 1)}`;
}

describe("Stellar 7-decimal formatting and StrKey CRC16-XModem validation", () => {
  it("uses 7 decimals (10_000_000 stroops per unit) and pure bigint formatting", () => {
    assert.equal(DECIMALS, 7);
    assert.equal(STROOPS_PER_UNIT, 10_000_000n);
    assert.equal(stroopsToDecimal(10_000_000n), "1.00");
    assert.equal(stroopsToDecimal(4_000_000n), "0.40");
    assert.equal(stroopsToDecimal(-3_000_000n), "-0.30");
    assert.equal(stroopsToDecimal(12_345_678_901_234_567_890n, 2), "1,234,567,890,123.45");
    assert.equal(stroopsToDecimal(1_200_000n), "0.12");
    assert.equal(stroopsToDecimal(50_000n), "0.005");
    assert.equal(stroopsToDecimal(1n), "0.0000001");
    assert.equal(stroopsExact(1_234_567n), "0.1234567");
    assert.equal(formatAssetAmount(7_000_000n, "USDC"), "0.70 USDC");
  });

  it("validates genuine StrKey CRC16-XModem checksums and rejects single-char corruption", () => {
    const validAccount = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
    const ownerAccount = "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I";
    const validContract = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    const vaultContract = "CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ";

    assert.equal(shortAddress(vaultContract), "CCDEJY…TOBQ");
    assert.equal(shortAddress("SHORT_ID"), "SHORT_ID");

    assert.equal(isStellarAccount(validAccount), true);
    assert.equal(isStellarAccount(ownerAccount), true);
    assert.equal(isStellarAccount(validContract), false);
    assert.equal(isStellarAccount("0xde7e0d7d04655b466ffbfc1f64cbe4b8b133f51d"), false);
    assert.equal(isStellarAccount("G" + "A".repeat(55)), false);
    assert.equal(isStellarAccount(validAccount.toLowerCase()), false);

    // Corrupt single characters in payload, version-bit boundary, and checksum tail
    for (const idx of [1, 10, 28, 52, 55]) {
      assert.equal(
        isStellarAccount(flipChar(validAccount, idx)),
        false,
        `account corruption at index ${idx} must fail CRC16-XModem`,
      );
      assert.equal(
        isStellarContract(flipChar(validContract, idx)),
        false,
        `contract corruption at index ${idx} must fail CRC16-XModem`,
      );
    }

    assert.equal(isStellarContract(validContract), true);
    assert.equal(isStellarContract(vaultContract), true);
    assert.equal(isStellarContract(validAccount), false);
    assert.equal(isStellarContract("C" + "A".repeat(55)), false);

    assert.equal(isStellarTxHash("a".repeat(64)), true);
    assert.equal(isStellarTxHash("0x" + "a".repeat(64)), false);
  });

  it("strictly parses non-negative integers without defaulting malformed values to zero", () => {
    assert.equal(parseStrictNonNegativeBigInt("0", "x"), 0n);
    assert.equal(parseStrictNonNegativeBigInt(42, "x"), 42n);
    assert.equal(parseStrictNonNegativeBigInt(10_000_000n, "x"), 10_000_000n);
    assert.equal(parseStrictSafeNonNegInt("30", "pv"), 30);
    assert.equal(parseStrictSafeNonNegInt(2n, "gc"), 2);

    for (const bad of [null, undefined, "", " ", "-1", "1.5", "1e7", "abc", -1, 1.5, NaN, true, {}]) {
      assert.throws(() => parseStrictNonNegativeBigInt(bad, "bad"));
      assert.throws(() => parseStrictSafeNonNegInt(bad, "bad"));
    }
  });

  it("computes bigint shares, calls, and accounting invariants", () => {
    assert.equal(callsIn(4_000_000n, 1_200_000n), 3n);
    assert.equal(callsIn(4_000_000n, 0n), null);
    assert.equal(shareBps(3_000_000n, 10_000_000n), 3_000n);
    assert.equal(pct(3_000n), "30.00%");

    const active = checkAccountingInvariant({
      funded: 10_000_000n,
      spent: 2_200_000n,
      unlocked: 3_000_000n,
      activeAllocated: 4_800_000n,
      refunded: 0n,
      actualBalance: 7_850_000n,
    });
    assert.equal(active.ok, true);
    assert.equal(active.untrackedSurplus, 50_000n);

    const closed = checkAccountingInvariant({
      funded: 10_000_000n,
      spent: 3_000_000n,
      unlocked: 0n,
      activeAllocated: 0n,
      refunded: 7_000_000n,
      actualBalance: 0n,
    });
    assert.equal(closed.ok, true);
    assert.equal(closed.untrackedSurplus, 0n);

    const broken = checkAccountingInvariant({
      funded: 10_000_000n,
      spent: 3_000_000n,
      unlocked: 0n,
      activeAllocated: 0n,
      refunded: 6_000_000n,
    });
    assert.equal(broken.ok, false);
  });
});
