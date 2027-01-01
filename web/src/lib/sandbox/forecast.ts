import { formatStroopsToDecimal, MAX_I128, parseDecimalToStroops } from "./policy-engine.mjs";
import type { Inputs } from "./treasury";

export type ReceivableItem = {
  id: string;
  label: string;
  day: number;
  amount: string;
};

export type ForecastInputs = Inputs & {
  reconcileImmediateStroops?: bigint;
  receivables?: ReceivableItem[];
};

export type TimelineRow = {
  day: number;
  label: string;
  kind: "outflow" | "inflow";
  amount: bigint;
  liquid: bigint;
};

export type ScenarioResult = {
  ceiling: bigint;
  adjusted: bigint;
  upfront: bigint;
  rows: TimelineRow[];
  firstMiss: number | null;
  gap: bigint;
  unavoidable: bigint;
  reserveGap: bigint;
  net: bigint;
  adjustedNet: bigint;
  totalInflows: bigint;
};

export type ForecastResult = {
  cash: bigint;
  committed: bigint;
  reconcileReserve: bigint;
  buffer: bigint;
  saving: bigint;
  zeroInflow: ScenarioResult;
  withReceivables: ScenarioResult;
  safeDeployable: bigint;
};

const MAX_RECEIVABLES = 50;
const MAX_LABEL_LENGTH = 80;
const AMOUNT_PATTERN = /^(0|[1-9]\d{0,11})(\.\d{1,7})?$/;
const BPS_PATTERN = /^(0|[1-9]\d{0,2})(\.\d{1,2})?$/;
const HUNDRED_PCT_STROOPS = 1_000_000_000n;
const BPS_DIVISOR = 100_000n;
const DISCOUNT_DENOMINATOR = 10_000n;
const DAYS_IN_HORIZON = 30n;
const SIMPLE_INTEREST_DENOMINATOR = 3_650_000n;

type ScheduledEvent = {
  day: number;
  order: number;
  label: string;
  kind: "outflow" | "inflow";
  amount: bigint;
  isShock: boolean;
};

const positive = (x: bigint): bigint => (x > 0n ? x : 0n);

function parseAmount(value: unknown, fieldName: string): bigint {
  if (typeof value !== "string" || !AMOUNT_PATTERN.test(value)) {
    throw new Error(
      `${fieldName}: Enter positive amounts or zero, up to 12 digits and 7 decimals.`,
    );
  }
  return parseDecimalToStroops(value);
}

function parseBps(value: unknown, fieldName: string): bigint {
  if (typeof value !== "string" || !BPS_PATTERN.test(value)) {
    throw new Error(`${fieldName}: Use a percentage from 0 to 100 with up to two decimals.`);
  }
  const scaled = parseDecimalToStroops(value);
  if (scaled > HUNDRED_PCT_STROOPS) {
    throw new Error(`${fieldName}: Use a percentage from 0 to 100 with up to two decimals.`);
  }
  return scaled / BPS_DIVISOR;
}

export type ForecastFieldError = {
  field: string;
  /** Zero-based receivable row, or null for a plan field. */
  row: number | null;
  kind: "amount" | "percent" | "day" | "label";
};

/** Turns a validation message back into the field it belongs to, so the UI can explain it in EN or TR. */
export function parseForecastError(message: string): ForecastFieldError | null {
  const match = /^(?:receivables\[(\d+)\]\.)?(\w+): (.*)$/.exec(message);
  if (!match) return null;
  const [, row, field, detail] = match;
  const kind = detail.startsWith("Enter positive amounts")
    ? "amount"
    : detail.startsWith("Use a percentage")
      ? "percent"
      : field === "day" || field === "label"
        ? field
        : null;
  return kind ? { field, row: row === undefined ? null : Number(row), kind } : null;
}

function parseReconcileReserve(value: unknown): bigint {
  if (value === undefined) {
    return 0n;
  }
  if (typeof value !== "bigint" || value < 0n || value > MAX_I128) {
    throw new Error(
      `reconcileImmediateStroops: Must be a non-negative bigint within bounded Soroban i128 limits.`,
    );
  }
  return value;
}

function validateReceivables(raw: unknown): ScheduledEvent[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new Error("receivables: Expected an array of receivable items.");
  }
  if (raw.length > MAX_RECEIVABLES) {
    throw new Error(`receivables: Maximum ${MAX_RECEIVABLES} receivables allowed.`);
  }

  const parsed: ScheduledEvent[] = raw.map((item, idx) => {
    const prefix = `receivables[${idx}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`${prefix}: Must be an object.`);
    }
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.id !== "string" || candidate.id.trim().length === 0) {
      throw new Error(`${prefix}.id: Must be a non-empty string.`);
    }
    if (typeof candidate.label !== "string") {
      throw new Error(`${prefix}.label: Must be a non-empty string up to ${MAX_LABEL_LENGTH} characters.`);
    }
    const label = candidate.label.trim();
    if (label.length === 0 || label.length > MAX_LABEL_LENGTH) {
      throw new Error(`${prefix}.label: Must be a non-empty trimmed string up to ${MAX_LABEL_LENGTH} characters.`);
    }
    if (
      typeof candidate.day !== "number" ||
      !Number.isInteger(candidate.day) ||
      candidate.day < 1 ||
      candidate.day > 30
    ) {
      throw new Error(`${prefix}.day: Must be an integer from 1 to 30.`);
    }
    const amount = parseAmount(candidate.amount, `${prefix}.amount`);
    return {
      day: candidate.day,
      // Outflows use order < 0 so every same-day outflow executes before any same-day inflow.
      order: idx,
      label,
      kind: "inflow",
      amount,
      isShock: false,
    };
  });

  return parsed.sort((a, b) => a.day - b.day || a.order - b.order);
}

function peakCumulativeDrawdown(events: readonly ScheduledEvent[], includeShock: boolean): bigint {
  let cumulative = 0n;
  let minCumulative = 0n;
  for (const ev of events) {
    if (ev.isShock && !includeShock) {
      continue;
    }
    cumulative += ev.kind === "outflow" ? -ev.amount : ev.amount;
    if (cumulative < minCumulative) {
      minCumulative = cumulative;
    }
  }
  return -minCumulative;
}

function evaluateScenario(params: {
  cash: bigint;
  buffer: bigint;
  fee: bigint;
  rateBps: bigint;
  baseOutflows: readonly ScheduledEvent[];
  inflows: readonly ScheduledEvent[];
}): ScenarioResult {
  const { cash, buffer, fee, rateBps, baseOutflows, inflows } = params;
  const events = [...baseOutflows, ...inflows].sort((a, b) => {
    if (a.day !== b.day) return a.day - b.day;
    if (a.kind !== b.kind) return a.kind === "outflow" ? -1 : 1;
    return a.order - b.order;
  });

  const totalInflows = inflows.reduce((sum, ev) => sum + ev.amount, 0n);
  const unshockedDrawdown = peakCumulativeDrawdown(events, false);
  const shockedDrawdown = peakCumulativeDrawdown(events, true);

  const ceiling = positive(cash - unshockedDrawdown - buffer - fee);
  const adjusted = positive(cash - shockedDrawdown - buffer - fee);
  const upfront = ceiling > 0n ? fee : 0n;

  let liquid = cash - ceiling - upfront;
  let minLiquid = liquid;
  const rows: TimelineRow[] = events.map((ev) => {
    liquid += ev.kind === "outflow" ? -ev.amount : ev.amount;
    if (liquid < minLiquid) {
      minLiquid = liquid;
    }
    return {
      day: ev.day,
      label: ev.label,
      kind: ev.kind,
      amount: ev.amount,
      liquid,
    };
  });

  const firstMiss =
    rows.find((row) => row.kind === "outflow" && row.amount > 0n && row.liquid < 0n)?.day ?? null;
  const gap = positive(-minLiquid);
  const unavoidable = positive(shockedDrawdown - cash);
  const reserveGap = positive(shockedDrawdown + buffer - cash);

  const gross = (principal: bigint): bigint =>
    (principal * rateBps * DAYS_IN_HORIZON) / SIMPLE_INTEREST_DENOMINATOR;
  const netFor = (principal: bigint): bigint => (principal > 0n ? gross(principal) - fee : 0n);

  return {
    ceiling,
    adjusted,
    upfront,
    rows,
    firstMiss,
    gap,
    unavoidable,
    reserveGap,
    net: netFor(ceiling),
    adjustedNet: netFor(adjusted),
    totalInflows,
  };
}

export function formatStroopsUsdc(stroops: bigint): string {
  return formatStroopsToDecimal(stroops);
}

export function forecastCashFlow(input: ForecastInputs): ForecastResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Forecast input must be an object.");
  }

  const cash = parseAmount(input.cash, "cash");
  const agents = parseAmount(input.agents, "agents");
  const payroll = parseAmount(input.payroll, "payroll");
  const invoice = parseAmount(input.invoice, "invoice");
  const buffer = parseAmount(input.buffer, "buffer");
  const shock = parseAmount(input.shock, "shock");
  const rateBps = parseBps(input.rate, "rate");
  const fee = parseAmount(input.fee, "fee");
  const discountBps = parseBps(input.discount, "discount");
  const reconcileReserve = parseReconcileReserve(input.reconcileImmediateStroops);
  const inflows = validateReceivables(input.receivables);

  const committed = agents + payroll + invoice + reconcileReserve;
  const saving = (invoice * discountBps) / DISCOUNT_DENOMINATOR;

  const baseOutflows: ScheduledEvent[] = [];
  if (reconcileReserve > 0n) {
    baseOutflows.push({
      day: 0,
      order: -2,
      label: "Unconfirmed invoice reserve",
      kind: "outflow",
      amount: reconcileReserve,
      isShock: false,
    });
  }
  baseOutflows.push(
    {
      day: 0,
      order: -1,
      label: "Agent budget",
      kind: "outflow",
      amount: agents,
      isShock: false,
    },
    {
      day: 7,
      order: -1,
      label: "Unexpected bill",
      kind: "outflow",
      amount: shock,
      isShock: true,
    },
    {
      day: 14,
      order: -1,
      label: "Payroll",
      kind: "outflow",
      amount: payroll,
      isShock: false,
    },
    {
      day: 30,
      order: -1,
      label: "Supplier invoice",
      kind: "outflow",
      amount: invoice,
      isShock: false,
    },
  );

  const zeroInflow = evaluateScenario({
    cash,
    buffer,
    fee,
    rateBps,
    baseOutflows,
    inflows: [],
  });

  const withReceivables = evaluateScenario({
    cash,
    buffer,
    fee,
    rateBps,
    baseOutflows,
    inflows,
  });

  return {
    cash,
    committed,
    reconcileReserve,
    buffer,
    saving,
    zeroInflow,
    withReceivables,
    safeDeployable: zeroInflow.adjusted,
  };
}
