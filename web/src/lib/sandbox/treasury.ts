import { formatStroopsToDecimal, parseDecimalToStroops, simulateMissionPlan, validateMissionManifest } from "./policy-engine.mjs";
import { containsSecretShapedValue } from "./sandbox-export.mjs";
import { normalizeAmountInput, type Lang } from "../i18n.ts";

export type Inputs = Record<"cash"|"agents"|"payroll"|"invoice"|"buffer"|"shock"|"rate"|"fee"|"discount",string>;

export function missionBudget(raw: unknown, ids: {contractId:string;assetContractId:string}) {
  const invalid = new Error("Use a new, valid Float402 Testnet plan without a live anchor or rejected steps.");
  if (!raw || typeof raw !== "object" || "expectedStateAnchor" in raw || containsSecretShapedValue(raw)) throw invalid;
  const v = validateMissionManifest(raw);
  if (!v.ok || v.manifest.contractId !== ids.contractId || v.manifest.assetContractId !== ids.assetContractId) throw invalid;
  const replay = simulateMissionPlan(raw);
  if (!replay.ok || !replay.steps.length || replay.steps.some(step => !step.ok || !step.invariantOk)) throw invalid;
  const budget=formatStroopsToDecimal(v.manifest.budgetStroops);
  amount(budget);
  return budget;
}

function amount(value:string) {
  if (!/^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(value)) throw new Error("Enter positive amounts or zero, up to 12 digits and 7 decimals.");
  return parseDecimalToStroops(value);
}
function bps(value:string) {
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value) || amount(value)>1000000000n)
    throw new Error("Use a percentage from 0 to 100 with up to two decimals.");
  return amount(value)/100000n;
}
const positive = (x:bigint)=>x>0n?x:0n;

export function calculate(x:Inputs) {
  const cash=amount(x.cash), agents=amount(x.agents), payroll=amount(x.payroll);
  const invoice=amount(x.invoice), buffer=amount(x.buffer), shock=amount(x.shock);
  const rate=bps(x.rate), fee=amount(x.fee), discount=bps(x.discount);
  const committed=agents+payroll+invoice;
  const ceiling=positive(cash-committed-buffer-fee);
  const adjusted=positive(cash-committed-buffer-shock-fee);
  const upfront=ceiling>0n?fee:0n;
  let liquid=cash-ceiling-upfront;
  const rows=([
    [0,"Agent budget",agents],[7,"Unexpected bill",shock],
    [14,"Payroll",payroll],[30,"Supplier invoice",invoice]
  ] as const).map(([day,label,due])=>{
    liquid-=due;
    return {day,label,due,liquid};
  });
  const gross=(principal:bigint)=>principal*rate*30n/3650000n;
  const net=(principal:bigint)=>principal?gross(principal)-fee:0n;
  return {cash,committed,buffer,ceiling,adjusted,upfront,rows,firstMiss:rows.find(r=>r.due>0n && r.liquid<0n)?.day??null,
    gap:positive(-liquid),unavoidable:positive(committed+shock-cash),net:net(ceiling),adjustedNet:net(adjusted),
    saving:invoice*discount/10000n, reserveGap:positive(committed+shock+buffer-cash)};
}

/**
 * Reads typed plan fields with the page's number grouping. An imported mission budget is already a
 * canonical decimal ("1.234" = 1.234 USDC) and must not be re-read as Turkish thousands.
 */
export function readPlanInputs(x: Inputs, lang: Lang, budgetImported: boolean): Inputs {
  return Object.fromEntries(
    Object.entries(x).map(([key, raw]) => [
      key,
      key === "agents" && budgetImported ? raw : normalizeAmountInput(raw, lang),
    ]),
  ) as Inputs;
}
