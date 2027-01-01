import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCanonicalLifecycleManifest, PARITY_ACTORS, PARITY_TIMESTAMPS } from "./parity-vectors.mjs";
import { calculate, missionBudget, readPlanInputs, type Inputs } from "./treasury.ts";

const base = { cash:"50000", agents:"5000", payroll:"20000", invoice:"10000", buffer:"5000", shock:"8000", rate:"4", fee:"5", discount:"1" };
test("frozen pool, day 30 gap and discount", () => {
  const p = calculate(base);
  assert.equal(p.ceiling, 99950000000n);
  assert.equal(p.gap, 30000000000n);
  assert.equal(p.adjusted, 19950000000n);
  assert.equal(p.firstMiss, 30);
  assert.equal(p.net, 278602739n);
  assert.equal(p.saving, 1000000000n);
});
test("cash deficit and no placement incur no fee", () => {
  const p = calculate({...base,cash:"20000"});
  assert.equal(p.firstMiss,14);
  assert.equal(p.ceiling,0n);
  assert.equal(p.net,0n);
});
test("one base unit survives and fees can erase yield", () => {
  const p = calculate({...base,cash:"40005.0000001",rate:"0",shock:"0"});
  assert.equal(p.ceiling,1n);
  assert.equal(p.net,-50000000n);
  assert.equal(p.firstMiss, null);
});
test("upfront fee cannot consume the buffer", () => {
  const p=calculate({...base,shock:"5000"});
  assert.equal(p.rows.at(-1)?.liquid,0n);
  assert.equal(p.upfront,50000000n);
  assert.equal(calculate({...base,cash:"40005"}).upfront,0n);
});
test("reject ambiguous values", () => {
  for (const cash of ["","-1","Infinity","1e5","0.00000001"," 4","1,20"]) assert.throws(()=>calculate({...base,cash}));
  for (const rate of ["100.01","0.001","-1"]) assert.throws(()=>calculate({...base,rate}));
});
test("replay a new sandbox plan and reserve its full ceiling", () => {
  const {expectedStateAnchor, ...raw} = buildCanonicalLifecycleManifest();
  const plan = {...raw, initialTimestamp:PARITY_TIMESTAMPS.nowStart.toString()};
  assert.equal(missionBudget(plan,PARITY_ACTORS), "1.00");
  assert.throws(()=>missionBudget({...plan,budget:"1000000000000"},PARITY_ACTORS));
  for (const change of [{expectedStateAnchor},{assetContractId:PARITY_ACTORS.contractId},{contractId:PARITY_ACTORS.assetContractId},{budget:"0.01"},{operations:[...plan.operations,...plan.operations]}])
    assert.throws(()=>missionBudget({...plan,...change},PARITY_ACTORS));
});

test("an imported budget is never re-read with Turkish thousands grouping", () => {
  const typed: Inputs = {
    cash: "60.000", agents: "1.234", payroll: "0", invoice: "0", buffer: "0",
    shock: "0", rate: "0", fee: "0", discount: "0",
  };
  // Typed by a person in Turkish: 1.234 means one thousand two hundred thirty-four.
  assert.equal(readPlanInputs(typed, "tr", false).agents, "1234");
  // Imported from a mission file: 1.234 is a decimal amount and must stay 1.234 USDC.
  const imported = readPlanInputs(typed, "tr", true);
  assert.equal(imported.agents, "1.234");
  assert.equal(imported.cash, "60000");
  assert.equal(calculate(imported).committed, 12_340_000n);
});
