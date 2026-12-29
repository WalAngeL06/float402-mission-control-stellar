import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_TESTNET_RPC_URL,
  LOCAL_PLANNER_ERRORS,
  formatStroopsToDecimal,
  planMission,
} from "./index.mjs";

const USAGE_EXAMPLE = "npm run sdk:plan -- --manifest sdk/examples/mission-v2-inspect.json --json";

function printUsage(stream = process.stderr) {
  stream.write(
    [
      "Usage: node sdk/cli.mjs --manifest <path> [--rpc-url <url>] [--offline] [--json]",
      "",
      "Example:",
      `  ${USAGE_EXAMPLE}`,
      "",
      "Options:",
      "  --manifest <path>   Path to MissionVault JSON manifest (required)",
      `  --rpc-url <url>     Soroban Testnet RPC URL (default: ${DEFAULT_TESTNET_RPC_URL})`,
      "  --offline           Skip live RPC inspect/simulation and run local preflight only",
      "  --no-sim            Inspect live state without simulating per-operation XDRs",
      "  --strict-manifest   Exit non-zero if manifest validation returns LOCAL_MALFORMED_MANIFEST",
      "  --json              Emit machine-readable JSON output",
      "  --help, -h          Show usage",
      "",
    ].join("\n"),
  );
}

function parseCliArgs(argv) {
  const opts = {
    manifestPath: null,
    rpcUrl: DEFAULT_TESTNET_RPC_URL,
    offline: false,
    simulateTransactions: true,
    strictManifest: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--offline") {
      opts.offline = true;
    } else if (arg === "--no-sim") {
      opts.simulateTransactions = false;
    } else if (arg === "--strict-manifest") {
      opts.strictManifest = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--manifest") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("Missing path after --manifest.");
      }
      opts.manifestPath = next;
      i += 1;
    } else if (arg === "--rpc-url") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("Missing URL after --rpc-url.");
      }
      opts.rpcUrl = next;
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return opts;
}

function formatStroopsSafe(stroopsStr) {
  if (stroopsStr === undefined || stroopsStr === null) return "n/a";
  try {
    return `${formatStroopsToDecimal(BigInt(stroopsStr))} USDC (${stroopsStr} stroops)`;
  } catch {
    return String(stroopsStr);
  }
}

function formatHumanOutput(plan) {
  const lines = [];
  lines.push("Float402 Mission SDK Planner");
  lines.push(`Contract: ${plan.contractId ?? "n/a"} | Network: ${plan.networkPassphrase ?? "n/a"}`);
  lines.push(
    `Mode: ${plan.offline ? "OFFLINE (local_preflight only)" : "ONLINE (live RPC + local_preflight)"}`,
  );
  lines.push("");

  lines.push("[1] On-Chain State (onChainState)");
  if (!plan.onChainState) {
    lines.push("  null (offline or skipped)");
  } else if (!plan.onChainState.ok) {
    lines.push(
      `  ERROR (${plan.onChainState.errorKind}): ${plan.onChainState.localErrorCode ?? ""} ${plan.onChainState.message}`,
    );
  } else {
    const st = plan.onChainState.status;
    const rangeStr = plan.onChainState.ledgerRange
      ? `${plan.onChainState.ledgerRange.min ?? "n/a"}..${plan.onChainState.ledgerRange.max ?? "n/a"}`
      : String(plan.onChainState.latestLedger);
    lines.push(
      `  Latest Ledger: ${plan.onChainState.latestLedger} (range: ${rangeStr}, atomic: ${String(plan.onChainState.atomicLedgerRead)})`,
    );
    lines.push(
      `  Observed UTC: ${plan.onChainState.observedAtUtc ?? "n/a"} | closeTime: ${plan.onChainState.ledgerCloseTime ?? "UNVERIFIED"} (source: ${plan.onChainState.timeSource ?? "n/a"}, timeVerified: ${String(plan.onChainState.timeVerified)})`,
    );
    lines.push(
      `  Status: ${st.status} | Grants: ${plan.onChainState.grants.length} | Approved Pairs: ${plan.onChainState.approvedPairs.length} | Invariant OK: ${plan.onChainState.invariantOk}`,
    );
    lines.push(
      `  Funded: ${formatStroopsSafe(st.fundedStroops)} | Spent: ${formatStroopsSafe(st.spentStroops)} | Unlocked: ${formatStroopsSafe(st.unlockedStroops)} | Refunded: ${formatStroopsSafe(st.refundedStroops)}`,
    );
    lines.push(`  SAC Balance(vault): ${formatStroopsSafe(plan.onChainState.vaultSacBalanceStroops)}`);
  }
  lines.push("");

  lines.push("[2] Local Preflight (localPreflight)");
  const lp = plan.localPreflight;
  lines.push(
    `  Layer: ${lp.layer} | ok: ${lp.ok} | Succeeded: ${lp.summary.succeededCount}/${lp.summary.totalOperations} | Invariant OK: ${lp.summary.invariantOk}`,
  );
  if (lp.anchorCheck) {
    lines.push(
      `  State Anchor Check: ${lp.anchorCheck.ok ? "PASS" : `FAIL (${lp.anchorCheck.reasons.join("; ")})`}`,
    );
  }
  if (!lp.ok && lp.localErrorCode) {
    lines.push(`  Preflight Error (${lp.localErrorCode}): ${lp.message}`);
  }
  for (const step of lp.steps ?? []) {
    const outcome = step.ok
      ? "OK"
      : step.errorKind === "contract_rule"
        ? `Contract #${step.contractError.code} (${step.contractError.name})`
        : `Local (${step.localErrorCode})`;
    lines.push(`  - [${step.index}] ${step.opId ?? step.action} (${step.action}): ${outcome}`);
  }
  lines.push("");

  lines.push("[3] RPC Simulations (rpcSimulations)");
  if (!plan.rpcSimulations) {
    lines.push("  null (offline or simulateTransactions: false)");
  } else {
    lines.push(
      `  Layer: ${plan.rpcSimulations.layer} | Mode: ${plan.rpcSimulations.executionMode ?? "independent_single_tx_probes"} | batchExecutable: ${String(plan.rpcSimulations.batchExecutable ?? false)} | replanAfterEachTx: ${String(plan.rpcSimulations.replanRequiredAfterEachSubmission ?? true)}`,
    );
    lines.push(`  Disclaimer: ${plan.rpcSimulations.simulationDisclaimer}`);
    for (const sim of plan.rpcSimulations.operations) {
      const xdrState = `rawXdr=${Boolean(sim.rawUnsignedXdr)}, preparedXdr=${Boolean(sim.preparedUnsignedXdr)}, signableReady=${sim.signableReady}`;
      const statusLabel = sim.simulationOk
        ? `SIM_OK (fee=${sim.minResourceFee ?? "null"}, auth=${JSON.stringify(sim.requiredAuthAddresses)}, ${xdrState})`
        : sim.contractError
          ? `SIM_REJECTED Contract #${sim.contractError.code} (${sim.contractError.name}) [fee=null, auth=null, ${xdrState}]`
          : `SIM_FAILED (${sim.errorKind ?? "error"}): ${sim.localErrorCode ?? sim.message}`;
      lines.push(`  - [${sim.index}] ${sim.opId ?? sim.action} (${sim.action}): ${statusLabel}`);
    }
  }
  lines.push("");

  lines.push(
    `[4] Unsupported in Local Engine (${plan.unsupportedLocalErrors.length}): ${plan.unsupportedLocalErrors.map((e) => `#${e.code} ${e.name}`).join(", ")}`,
  );
  return `${lines.join("\n")}\n`;
}

export async function runCli(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n\n`);
    printUsage(process.stderr);
    return 1;
  }

  if (opts.help) {
    printUsage(process.stdout);
    return 0;
  }

  if (!opts.manifestPath) {
    process.stderr.write("Error: --manifest <path> is required.\n\n");
    printUsage(process.stderr);
    return 1;
  }

  const resolvedPath = path.resolve(process.cwd(), opts.manifestPath);
  let rawText;
  try {
    rawText = fs.readFileSync(resolvedPath, "utf8");
  } catch (err) {
    const message = `Failed to read manifest at ${resolvedPath}: ${err instanceof Error ? err.message : String(err)}`;
    if (opts.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            ok: false,
            errorKind: "local_planner",
            localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            contractError: null,
            message,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      process.stderr.write(`${message}\n`);
    }
    return 1;
  }

  let rawManifest;
  try {
    rawManifest = JSON.parse(rawText);
  } catch (err) {
    const message = `Manifest JSON parse error: ${err instanceof Error ? err.message : String(err)}`;
    if (opts.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            ok: false,
            errorKind: "local_planner",
            localErrorCode: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
            contractError: null,
            message,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      process.stderr.write(`${message}\n`);
    }
    return 1;
  }

  const plan = await planMission(rawManifest, {
    rpcUrl: opts.rpcUrl,
    offline: opts.offline,
    simulateTransactions: opts.simulateTransactions,
  });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  } else {
    process.stdout.write(formatHumanOutput(plan));
  }

  const strictLocalErrors = new Set([
    LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE,
    LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP,
    LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
    LOCAL_PLANNER_ERRORS.LOCAL_ARITHMETIC_OVERFLOW,
  ]);
  if (strictLocalErrors.has(plan.localPreflight?.localErrorCode)) {
    return 1;
  }

  if (
    opts.strictManifest &&
    (plan.localPreflight?.validationErrors?.length > 0 ||
      plan.localPreflight?.localErrorCode === LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST)
  ) {
    return 1;
  }

  if (
    !opts.offline &&
    (!plan.onChainState || !plan.onChainState.ok || !plan.onChainState.timeVerified)
  ) {
    return 1;
  }

  return 0;
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  runCli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
