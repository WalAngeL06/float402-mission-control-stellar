import crypto from "node:crypto";
import fs from "node:fs";
import { createCheckoutService as createCoreService } from "../web/src/lib/checkout/checkout-service.mjs";

export {
  DEFAULT_CHART_PRICE_STROOPS,
  SESSION_PERSISTENCE,
  SETTLEMENT_MODE,
  X402_COMPLIANT,
  detectForgedClientProof,
} from "../web/src/lib/checkout/checkout-service.mjs";

function loadJsonRelative(relPath) {
  return JSON.parse(fs.readFileSync(new URL(relPath, import.meta.url), "utf8"));
}

/**
 * Node entry of the checkout engine shared with the hosted in-browser simulation.
 * @param {{ renderChart?: (datasetId: string, context?: object) => Promise<string> | string; nowFn?: () => number | bigint }} [options]
 */
export function createCheckoutService(options = {}) {
  return createCoreService({
    ...options,
    actorsConfig: loadJsonRelative("../config/testnet-actors.json"),
    contractId: loadJsonRelative("../web/src/data/testnet-run.json").contractId,
    randomHex: (bytes) => crypto.randomBytes(bytes).toString("hex"),
    sha256Hex: (text) => crypto.createHash("sha256").update(text).digest("hex"),
  });
}
