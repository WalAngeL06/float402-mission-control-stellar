// Stellar Mission Control 7-decimal formatting, StrKey CRC16-XModem validation, and accounting invariant helpers.

export const DECIMALS = 7;
export const STROOPS_PER_UNIT = 10n ** BigInt(DECIMALS);

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const VERSION_BYTE_ACCOUNT_ID = 6 << 3; // 'G' Ed25519 public key
const VERSION_BYTE_CONTRACT = 2 << 3; // 'C' Soroban contract ID

function decodeBase32StrKey(str: string): Uint8Array | null {
  if (str.length !== 56 || !/^[A-Z2-7]{56}$/.test(str)) {
    return null;
  }
  const out = new Uint8Array(35);
  let bits = 0;
  let value = 0;
  let offset = 0;
  for (let i = 0; i < str.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(str[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out[offset++] = (value >>> (bits - 8)) & 0xff;
      bits -= 8;
    }
  }
  if (bits !== 0 || offset !== 35) {
    return null;
  }
  return out;
}

function crc16XModem(bytes: Uint8Array): number {
  let crc = 0x0000;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function verifyStrKey(value: unknown, expectedVersionByte: number): value is string {
  if (typeof value !== "string") return false;
  const decoded = decodeBase32StrKey(value);
  if (!decoded) return false;
  if (decoded[0] !== expectedVersionByte) return false;
  const expectedCrc = crc16XModem(decoded.subarray(0, 33));
  const actualCrc = decoded[33] | (decoded[34] << 8);
  return expectedCrc === actualCrc;
}

/** Parses a strict non-negative integer into bigint; rejects null, floats, negatives, and malformed strings. */
export function parseStrictNonNegativeBigInt(value: unknown, fieldName: string): bigint {
  if (typeof value === "bigint") {
    if (value < 0n) {
      throw new Error(`Negative integer not allowed for ${fieldName}: ${value}`);
    }
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid non-negative integer for ${fieldName}: ${String(value)}`);
    }
    return BigInt(value);
  }
  if (typeof value === "string") {
    if (!/^\d+$/.test(value)) {
      throw new Error(`Invalid integer string for ${fieldName}: ${JSON.stringify(value)}`);
    }
    return BigInt(value);
  }
  throw new Error(`Missing or invalid integer field ${fieldName}: ${typeof value}`);
}

/** Parses a strict non-negative safe JS integer; rejects null, floats, negatives, and non-numeric values. */
export function parseStrictSafeNonNegInt(value: unknown, fieldName: string): number {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid non-negative safe integer for ${fieldName}: ${String(value)}`);
    }
    return value;
  }
  if (typeof value === "bigint") {
    if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error(`Out-of-range integer for ${fieldName}: ${value.toString()}`);
    }
    return Number(value);
  }
  if (typeof value === "string") {
    if (!/^\d+$/.test(value)) {
      throw new Error(`Invalid integer string for ${fieldName}: ${JSON.stringify(value)}`);
    }
    const num = Number(value);
    if (!Number.isSafeInteger(num)) {
      throw new Error(`Out-of-range integer for ${fieldName}: ${value}`);
    }
    return num;
  }
  throw new Error(`Missing or invalid integer field ${fieldName}: ${typeof value}`);
}

function groupDigitsWithCommas(digits: string): string {
  if (digits.length <= 3) return digits;
  const chunks: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    const start = end > 3 ? end - 3 : 0;
    chunks.push(digits.slice(start, end));
  }
  return chunks.reverse().join(",");
}

/** Formats an integer base-unit value into a truncated fixed-decimal string using pure bigint arithmetic. */
function formatScaledInteger(
  units: bigint,
  scaleDecimals: number,
  fractionPlaces = 2,
): string {
  const isNegative = units < 0n;
  const magnitude = isNegative ? -units : units;
  const unitScale = 10n ** BigInt(scaleDecimals);
  const integerText = groupDigitsWithCommas((magnitude / unitScale).toString(10));
  const signPrefix = isNegative ? "-" : "";
  if (fractionPlaces <= 0) {
    return `${signPrefix}${integerText}`;
  }

  let fractional = (magnitude % unitScale).toString(10);
  while (fractional.length < scaleDecimals) {
    fractional = `0${fractional}`;
  }
  let outputFraction = fractional.slice(0, fractionPlaces);
  while (outputFraction.length < fractionPlaces) {
    outputFraction = `${outputFraction}0`;
  }
  return `${signPrefix}${integerText}.${outputFraction}`;
}

/** Shortens a Stellar StrKey or hex hash for compact UI display. */
export function shortAddress(addr: string, head = 6, tail = 4): string {
  if (addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

/** Validates a Stellar public account key (G..., 56 base32 chars, version 6<<3, CRC16-XModem). */
export function isStellarAccount(value: unknown): value is string {
  return verifyStrKey(value, VERSION_BYTE_ACCOUNT_ID);
}

/** Validates a Soroban contract ID (C..., 56 base32 chars, version 2<<3, CRC16-XModem). */
export function isStellarContract(value: unknown): value is string {
  return verifyStrKey(value, VERSION_BYTE_CONTRACT);
}

/** Validates a 64-char hex Stellar transaction hash (no 0x prefix). */
export function isStellarTxHash(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-fA-F]{64}$/.test(value);
}

/**
 * Formats integer stroops (7 decimals) into human-readable decimal string.
 * Truncated, never rounded up. Below 1 unit with default 2 places, shows up to 7 non-zero decimals.
 */
export function stroopsToDecimal(units: bigint, places = 2): string {
  if (places === 2 && units !== 0n && units > -STROOPS_PER_UNIT && units < STROOPS_PER_UNIT) {
    return stroopsExact(units);
  }
  return formatScaledInteger(units, DECIMALS, places);
}

/** Every non-zero decimal up to 7 places, at least 2 places. */
export function stroopsExact(units: bigint): string {
  const full = formatScaledInteger(units, DECIMALS, DECIMALS);
  return full.replace(/(\.\d\d\d*?)0+$/, "$1");
}

/** Formats integer stroops with asset symbol, e.g. "0.40 USDC" or "1.00 XLM". */
export function formatAssetAmount(units: bigint, symbol: string, places = 2): string {
  return `${stroopsToDecimal(units, places)} ${symbol}`;
}

/** How many max-sized calls an amount covers (floor); null if price is 0. */
export function callsIn(amount: bigint, pricePerCall: bigint): bigint | null {
  return pricePerCall === 0n ? null : amount / pricePerCall;
}

/** part / whole in basis points (floor); 0 when whole is 0. */
export function shareBps(part: bigint, whole: bigint): bigint {
  return whole === 0n ? 0n : (part * 10_000n) / whole;
}

export function pct(bps: bigint): string {
  return `${formatScaledInteger(bps, 2, 2)}%`;
}

/** Mission accounting invariant check in pure bigint (all values must be non-negative). */
export function checkAccountingInvariant(state: {
  funded: bigint;
  spent: bigint;
  unlocked: bigint;
  activeAllocated: bigint;
  refunded: bigint;
  actualBalance?: bigint;
}): { ok: boolean; untrackedSurplus: bigint; reason?: string } {
  const { funded, spent, unlocked, activeAllocated, refunded, actualBalance } = state;
  if (funded < 0n || spent < 0n || unlocked < 0n || activeAllocated < 0n || refunded < 0n) {
    return { ok: false, untrackedSurplus: 0n, reason: "Negative accounting field" };
  }
  const lhs = funded;
  const rhs = spent + unlocked + activeAllocated + refunded;
  if (lhs !== rhs) {
    return { ok: false, untrackedSurplus: 0n, reason: `Invariant mismatch: funded=${lhs} != ${rhs}` };
  }
  const liability = unlocked + activeAllocated;
  if (actualBalance !== undefined) {
    if (actualBalance < liability) {
      return {
        ok: false,
        untrackedSurplus: 0n,
        reason: `Underfunded vault: balance=${actualBalance} < liability=${liability}`,
      };
    }
    return { ok: true, untrackedSurplus: actualBalance - liability };
  }
  return { ok: true, untrackedSurplus: 0n };
}
