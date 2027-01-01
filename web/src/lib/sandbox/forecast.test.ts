import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_I128, parseDecimalToStroops } from "./policy-engine.mjs";
import { calculate, type Inputs } from "./treasury.ts";
import {
  forecastCashFlow,
  formatStroopsUsdc,
  parseForecastError,
  type ForecastInputs,
  type ReceivableItem,
} from "./forecast.ts";

const base: Inputs = {
  cash: "50000",
  agents: "5000",
  payroll: "20000",
  invoice: "10000",
  buffer: "5000",
  shock: "8000",
  rate: "4",
  fee: "5",
  discount: "1",
};

function assertAdjustedPlacementPreservesBuffer(
  input: ForecastInputs,
  scenarioKey: "zeroInflow" | "withReceivables",
) {
  const res = forecastCashFlow(input);
  const scenario = res[scenarioKey];
  if (scenario.reserveGap > 0n) {
    assert.equal(scenario.adjusted, 0n);
    return;
  }
  const feeStroops = parseDecimalToStroops(input.fee);
  let liquid =
    res.cash - scenario.adjusted - (scenario.adjusted > 0n ? feeStroops : 0n);
  let minLiquid = liquid;
  assert.ok(liquid >= res.buffer);
  for (const row of scenario.rows) {
    liquid += row.kind === "outflow" ? -row.amount : row.amount;
    if (liquid < minLiquid) {
      minLiquid = liquid;
    }
    assert.ok(
      liquid >= res.buffer,
      `Buffer breached at day ${row.day} (${row.label}): liquid=${liquid} < buffer=${res.buffer}`,
    );
  }
  if (scenario.adjusted > 0n) {
    assert.equal(minLiquid, res.buffer, "Positive adjusted ceiling must be tight to 1 stroop");
  }
}

test("R11 parity when reconcileImmediateStroops=0n and receivables=[]", () => {
  const variants: Inputs[] = [
    base,
    { ...base, cash: "20000" },
    { ...base, cash: "40005.0000001", rate: "0", shock: "0" },
    { ...base, shock: "5000" },
    { ...base, cash: "40005" },
    { ...base, cash: "0", agents: "0", payroll: "0", invoice: "0", buffer: "0", shock: "0", fee: "0" },
  ];

  for (const sample of variants) {
    const legacy = calculate(sample);
    const r16Default = forecastCashFlow(sample);
    const r16Explicit = forecastCashFlow({
      ...sample,
      reconcileImmediateStroops: 0n,
      receivables: [],
    });

    for (const r16 of [r16Default, r16Explicit]) {
      assert.equal(r16.cash, legacy.cash);
      assert.equal(r16.committed, legacy.committed);
      assert.equal(r16.reconcileReserve, 0n);
      assert.equal(r16.buffer, legacy.buffer);
      assert.equal(r16.saving, legacy.saving);
      assert.equal(r16.safeDeployable, legacy.adjusted);

      for (const sc of [r16.zeroInflow, r16.withReceivables]) {
        assert.equal(sc.ceiling, legacy.ceiling);
        assert.equal(sc.adjusted, legacy.adjusted);
        assert.equal(sc.upfront, legacy.upfront);
        assert.equal(sc.firstMiss, legacy.firstMiss);
        assert.equal(sc.gap, legacy.gap);
        assert.equal(sc.unavoidable, legacy.unavoidable);
        assert.equal(sc.reserveGap, legacy.reserveGap);
        assert.equal(sc.net, legacy.net);
        assert.equal(sc.adjustedNet, legacy.adjustedNet);
        assert.equal(sc.totalInflows, 0n);
        assert.equal(sc.rows.length, legacy.rows.length);
        sc.rows.forEach((row, idx) => {
          assert.equal(row.day, legacy.rows[idx].day);
          assert.equal(row.label, legacy.rows[idx].label);
          assert.equal(row.kind, "outflow");
          assert.equal(row.amount, legacy.rows[idx].due);
          assert.equal(row.liquid, legacy.rows[idx].liquid);
        });
      }
    }
  }
});

test("Day-0 0.08 USDC (800_000n) reconcile reserve reduces ceiling and safeDeployable stroop-for-stroop", () => {
  const baseline = forecastCashFlow(base);
  const reserved = forecastCashFlow({
    ...base,
    reconcileImmediateStroops: 800_000n, // 0.08 USDC unconfirmed R15 invoice (INV-43)
  });

  assert.equal(reserved.reconcileReserve, 800_000n);
  assert.equal(reserved.committed, baseline.committed + 800_000n);
  assert.equal(reserved.zeroInflow.ceiling, baseline.zeroInflow.ceiling - 800_000n);
  assert.equal(reserved.zeroInflow.adjusted, baseline.zeroInflow.adjusted - 800_000n);
  assert.equal(reserved.safeDeployable, baseline.safeDeployable - 800_000n);
  assert.equal(formatStroopsUsdc(reserved.reconcileReserve), "0.08");

  assert.equal(reserved.zeroInflow.rows.length, 5);
  assert.deepEqual(reserved.zeroInflow.rows[0], {
    day: 0,
    label: "Unconfirmed invoice reserve",
    kind: "outflow",
    amount: 800_000n,
    liquid: 400_000_000_000n,
  });
  assert.equal(reserved.zeroInflow.rows[1].day, 0);
  assert.equal(reserved.zeroInflow.rows[1].label, "Agent budget");
  assert.equal(reserved.zeroInflow.rows[1].liquid, 350_000_000_000n);
});

test("upfront fee is deducted before placement ceiling and never consumes buffer (HATALAR #4)", () => {
  // Exact boundary: cash equals committed (35,000) + buffer (5,000) + fee (5) = 40,005 -> ceiling = 0n, upfront = 0n (no placement -> 5 USDC fee is kept liquid -> 5,005 USDC left!)
  const atBoundary = forecastCashFlow({ ...base, shock: "0", cash: "40005" });
  assert.equal(atBoundary.zeroInflow.ceiling, 0n);
  assert.equal(atBoundary.zeroInflow.upfront, 0n);
  assert.equal(atBoundary.zeroInflow.net, 0n);
  assert.equal(atBoundary.zeroInflow.rows.at(-1)?.liquid, 50_050_000_000n);

  // 1 stroop above boundary -> 1n placement, 5 USDC upfront fee reserved before placement, buffer stays intact at 5,000 USDC
  const oneStroopOver = forecastCashFlow({ ...base, shock: "0", rate: "0", cash: "40005.0000001" });
  assert.equal(oneStroopOver.zeroInflow.ceiling, 1n);
  assert.equal(oneStroopOver.zeroInflow.adjusted, 1n);
  assert.equal(oneStroopOver.zeroInflow.upfront, 50_000_000n);
  assert.equal(oneStroopOver.zeroInflow.net, -50_000_000n);
  assert.equal(oneStroopOver.zeroInflow.rows.at(-1)?.liquid, 50_000_000_000n);
});

test("timing trap: Day-28 receivable cannot falsely cover Day-14 payroll or inflate mid-month placement", () => {
  // Cash = 30,000; Day 0 agents = 5,000; Day 7 shock = 0; Day 14 payroll = 20,000; Day 30 invoice = 10,000; buffer = 5,000.
  // Before Day 28, cumulative outflows reach 25,000 on Day 14, requiring 25,000 + 5,000 buffer = 30,000 cash.
  // Even if 50,000 USDC arrives on Day 28, deployable capital today MUST remain 0n!
  const trapped = forecastCashFlow({
    cash: "30000",
    agents: "5000",
    payroll: "20000",
    invoice: "10000",
    buffer: "5000",
    shock: "0",
    rate: "4",
    fee: "0",
    discount: "0",
    receivables: [{ id: "inv-late", label: "Enterprise client Day 28", day: 28, amount: "50000" }],
  });

  assert.equal(trapped.withReceivables.totalInflows, 500_000_000_000n);
  assert.equal(trapped.withReceivables.ceiling, 0n);
  assert.equal(trapped.withReceivables.adjusted, 0n);
  assert.equal(trapped.safeDeployable, 0n);

  // Verify Day-14 liquid hits exact buffer (5,000 USDC) and never dips below it
  const day14Row = trapped.withReceivables.rows.find((r) => r.day === 14 && r.kind === "outflow");
  assert.ok(day14Row);
  assert.equal(day14Row.liquid, 50_000_000_000n);

  // Also test when cash is even lower (20,000): Day-14 payroll still misses on Day 14 despite Day-28 50,000 inflow!
  const midMonthDefault = forecastCashFlow({
    cash: "20000",
    agents: "5000",
    payroll: "20000",
    invoice: "10000",
    buffer: "5000",
    shock: "0",
    rate: "4",
    fee: "0",
    discount: "0",
    receivables: [{ id: "inv-late", label: "Enterprise client Day 28", day: 28, amount: "50000" }],
  });
  assert.equal(midMonthDefault.withReceivables.firstMiss, 14);
  assert.equal(midMonthDefault.withReceivables.gap, 50_000_000_000n);
  assert.equal(midMonthDefault.withReceivables.unavoidable, 50_000_000_000n);
  assert.equal(midMonthDefault.withReceivables.reserveGap, 100_000_000_000n);
});

test("Day-0 liquidity cap: early receivable cannot allow deploying more cash on Day 0 than currently held minus Day-0 outflows and buffer", () => {
  const earlyInflow = forecastCashFlow({
    cash: "12000",
    agents: "5000",
    payroll: "20000",
    invoice: "10000",
    buffer: "5000",
    shock: "8000",
    rate: "4",
    fee: "5",
    discount: "0",
    receivables: [{ id: "r-day2", label: "Settlement T+2", day: 2, amount: "100000" }],
  });

  // On Day 0, cash is 12,000, agents is 5,000, buffer is 5,000, fee is 5 -> at most 1,995 USDC can be placed on Day 0!
  assert.equal(earlyInflow.withReceivables.ceiling, 19_950_000_000n);
  assert.equal(earlyInflow.withReceivables.adjusted, 19_950_000_000n);
  // Meanwhile zeroInflow safeDeployable is 0n because without the Day-2 inflow cash is deeply short
  assert.equal(earlyInflow.safeDeployable, 0n);
  assert.equal(earlyInflow.zeroInflow.adjusted, 0n);
});

test("same-day ordering safety: outflows execute before same-day inflows so intraday shortfalls are never hidden", () => {
  // Cash = 25,000, Payroll on Day 14 = 20,000, Buffer = 5,000, Fee = 0.
  // Receivable of 10,000 on Day 14 arrives AFTER Payroll on Day 14 -> intraday trough is still -20,000 -> adjusted = 0n.
  const sameDay = forecastCashFlow({
    cash: "25000",
    agents: "0",
    payroll: "20000",
    invoice: "0",
    buffer: "5000",
    shock: "0",
    rate: "4",
    fee: "0",
    discount: "0",
    receivables: [
      { id: "r-14b", label: "Afternoon wire", day: 14, amount: "6000" },
      { id: "r-14a", label: "Evening wire", day: 14, amount: "4000" },
    ],
  });

  const day14Rows = sameDay.withReceivables.rows.filter((r) => r.day === 14);
  assert.deepEqual(
    day14Rows.map((r) => ({ label: r.label, kind: r.kind, liquid: r.liquid })),
    [
      { label: "Payroll", kind: "outflow", liquid: 50_000_000_000n },
      { label: "Afternoon wire", kind: "inflow", liquid: 110_000_000_000n },
      { label: "Evening wire", kind: "inflow", liquid: 150_000_000_000n },
    ],
  );
  assert.equal(sameDay.withReceivables.adjusted, 0n);

  // Moving the exact same 10,000 USDC inflows to Day 13 (one day before payroll) unlocks 10,000 USDC in withReceivables
  const priorDay = forecastCashFlow({
    cash: "25000",
    agents: "0",
    payroll: "20000",
    invoice: "0",
    buffer: "5000",
    shock: "0",
    rate: "4",
    fee: "0",
    discount: "0",
    receivables: [
      { id: "r-13b", label: "Day 13 wire A", day: 13, amount: "6000" },
      { id: "r-13a", label: "Day 13 wire B", day: 13, amount: "4000" },
    ],
  });
  assert.equal(priorDay.withReceivables.adjusted, 100_000_000_000n);
  // safeDeployable stays conservative at 0n (zero-inflow stress test)
  assert.equal(priorDay.safeDeployable, 0n);
});

test("zero-inflow vs expected-inflow comparison and trajectory buffer invariant across all steps", () => {
  const receivables: ReceivableItem[] = [
    { id: "r3", label: "  Milestone 3  ", day: 25, amount: "6000" },
    { id: "r1", label: "Retainer A", day: 5, amount: "4000" },
    { id: "r2", label: "Retainer B", day: 12, amount: "5000" },
  ];
  const input: ForecastInputs = {
    ...base,
    reconcileImmediateStroops: 800_000n,
    receivables,
  };
  const res = forecastCashFlow(input);

  // Sorted deterministically by day ascending and labels trimmed
  const inflowRows = res.withReceivables.rows.filter((r) => r.kind === "inflow");
  assert.deepEqual(
    inflowRows.map((r) => ({ day: r.day, label: r.label, amount: r.amount })),
    [
      { day: 5, label: "Retainer A", amount: 40_000_000_000n },
      { day: 12, label: "Retainer B", amount: 50_000_000_000n },
      { day: 25, label: "Milestone 3", amount: 60_000_000_000n },
    ],
  );
  assert.equal(res.withReceivables.totalInflows, 150_000_000_000n);
  assert.equal(res.zeroInflow.totalInflows, 0n);

  // All 15,000 USDC inflows arrive before Day-30 invoice (4k before Day 7, 5k before Day 14, 6k before Day 30),
  // and Day-0 cash (50,000) comfortably covers early outflows, so withReceivables unlocks the full +15,000 USDC
  assert.equal(
    res.withReceivables.adjusted,
    res.zeroInflow.adjusted + 150_000_000_000n,
  );
  assert.equal(res.safeDeployable, res.zeroInflow.adjusted);
  assert.ok(res.withReceivables.adjustedNet > res.zeroInflow.adjustedNet);

  // Prove trajectory invariant under `adjusted` placement: liquid >= buffer at EVERY step 0..30, and hits buffer tightly
  const feeStroops = 50_000_000n;
  let adjustedLiquid =
    res.cash -
    res.withReceivables.adjusted -
    (res.withReceivables.adjusted > 0n ? feeStroops : 0n);
  let minAdjustedLiquid = adjustedLiquid;
  assert.ok(adjustedLiquid >= res.buffer);
  for (const row of res.withReceivables.rows) {
    adjustedLiquid += row.kind === "outflow" ? -row.amount : row.amount;
    assert.ok(
      adjustedLiquid >= res.buffer,
      `Expected liquid (${adjustedLiquid}) >= buffer (${res.buffer}) at day ${row.day} (${row.label})`,
    );
    if (adjustedLiquid < minAdjustedLiquid) {
      minAdjustedLiquid = adjustedLiquid;
    }
  }
  assert.equal(minAdjustedLiquid, res.buffer);

  // Confirm input array was not mutated
  assert.equal(receivables[0].day, 25);

  assertAdjustedPlacementPreservesBuffer(input, "zeroInflow");
  assertAdjustedPlacementPreservesBuffer(input, "withReceivables");
});

test("accepts up to 50 valid receivables including zero-amount placeholder and rejects 51", () => {
  const fifty: ReceivableItem[] = Array.from({ length: 50 }, (_, i) => ({
    id: `rec-${i + 1}`,
    label: `Invoice #${i + 1}`,
    day: (i % 30) + 1,
    amount: i === 0 ? "0" : "1.0000001",
  }));
  const ok = forecastCashFlow({ ...base, receivables: fifty });
  assert.equal(ok.withReceivables.totalInflows, 49n * 10_000_001n);

  const fiftyOne = [...fifty, { id: "rec-51", label: "Overflow item", day: 15, amount: "1" }];
  assert.throws(() => forecastCashFlow({ ...base, receivables: fiftyOne }), /Maximum 50/);
});

test("fail-closed validation rejects malformed, negative, out-of-range, or overflow inputs", () => {
  assert.throws(() => forecastCashFlow(null as unknown as ForecastInputs));
  assert.throws(() => forecastCashFlow([] as unknown as ForecastInputs));

  for (const badAmount of [
    "",
    "-1",
    "-0.01",
    "Infinity",
    "NaN",
    "1e5",
    "0.00000001",
    " 4",
    "4 ",
    "1,20",
    "00",
    "01",
    ".5",
    "5.",
    "1000000000000", // 13 whole digits (> 12)
  ]) {
    assert.throws(() => forecastCashFlow({ ...base, cash: badAmount }));
    assert.throws(() => forecastCashFlow({ ...base, fee: badAmount }));
    assert.throws(() =>
      forecastCashFlow({
        ...base,
        receivables: [{ id: "r1", label: "Client", day: 10, amount: badAmount }],
      }),
    );
  }

  for (const badPct of ["", "-1", "100.01", "0.001", "101", "00", " 5", "NaN"]) {
    assert.throws(() => forecastCashFlow({ ...base, rate: badPct }));
    assert.throws(() => forecastCashFlow({ ...base, discount: badPct }));
  }

  // Reconcile reserve validation
  assert.throws(() => forecastCashFlow({ ...base, reconcileImmediateStroops: -1n }));
  assert.throws(() => forecastCashFlow({ ...base, reconcileImmediateStroops: MAX_I128 + 1n }));
  assert.throws(() =>
    forecastCashFlow({ ...base, reconcileImmediateStroops: 800000 as unknown as bigint }),
  );

  // Receivable item structure, day, id, and label bounds
  assert.throws(() =>
    forecastCashFlow({ ...base, receivables: "none" as unknown as ReceivableItem[] }),
  );
  for (const badDay of [0, -1, 31, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() =>
      forecastCashFlow({
        ...base,
        receivables: [{ id: "r1", label: "Client", day: badDay, amount: "100" }],
      }),
    );
  }
  assert.throws(() =>
    forecastCashFlow({
      ...base,
      receivables: [{ id: "   ", label: "Client", day: 10, amount: "100" }],
    }),
  );
  assert.throws(() =>
    forecastCashFlow({
      ...base,
      receivables: [{ id: "r1", label: "   ", day: 10, amount: "100" }],
    }),
  );
  assert.throws(() =>
    forecastCashFlow({
      ...base,
      receivables: [{ id: "r1", label: "A".repeat(81), day: 10, amount: "100" }],
    }),
  );

  // 80-char trimmed label succeeds
  const maxLabelOk = forecastCashFlow({
    ...base,
    receivables: [{ id: "r1", label: ` ${"A".repeat(80)} `, day: 10, amount: "100" }],
  });
  assert.equal(maxLabelOk.withReceivables.rows.find((r) => r.kind === "inflow")?.label.length, 80);
});

test("parseForecastError names the offending field so the UI can explain it in EN or TR", () => {
  const messageFor = (patch: Partial<Inputs>, receivables: ReceivableItem[] = []) => {
    try {
      forecastCashFlow({ ...base, ...patch, receivables });
    } catch (err) {
      return parseForecastError((err as Error).message);
    }
    return null;
  };
  assert.deepEqual(messageFor({ agents: "abc" }), { field: "agents", row: null, kind: "amount" });
  assert.deepEqual(messageFor({ rate: "101" }), { field: "rate", row: null, kind: "percent" });
  assert.deepEqual(messageFor({}, [{ id: "a", label: "Client", day: 31, amount: "1" }]), {
    field: "day",
    row: 0,
    kind: "day",
  });
  assert.deepEqual(messageFor({}, [{ id: "a", label: "Client", day: 3, amount: "x" }]), {
    field: "amount",
    row: 0,
    kind: "amount",
  });
  assert.equal(parseForecastError("Something else"), null);
});
