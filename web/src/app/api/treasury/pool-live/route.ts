import {
  inspectLivePoolCached,
  type PoolTargetId,
} from "../../../../lib/stellar/pool-live.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Worst case is two attempts of two 6s steps (DeFindex discovery + vault probes).
export const maxDuration = 30;

const ALLOWED_TARGETS = new Set<PoolTargetId>([
  "blend-testnet-v2",
  "defindex-testnet",
]);
const ALLOWED_PARAMS = new Set(["target", "simulate"]);
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function jsonError(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: NO_STORE_HEADERS });
}

let running = 0;

export async function GET(request: Request): Promise<Response> {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return jsonError(403, "Cross-site requests are not allowed.");
  }

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return jsonError(400, "Invalid request URL.");
  }

  for (const key of url.searchParams.keys()) {
    if (!ALLOWED_PARAMS.has(key)) {
      return jsonError(400, "Unexpected query parameter.");
    }
  }

  const targetValues = url.searchParams.getAll("target");
  if (targetValues.length > 1) {
    return jsonError(400, "Duplicate target parameter.");
  }
  const rawTarget = targetValues[0] ?? "blend-testnet-v2";
  if (!ALLOWED_TARGETS.has(rawTarget as PoolTargetId)) {
    return jsonError(400, "Unsupported pool target.");
  }
  const target = rawTarget as PoolTargetId;

  const simValues = url.searchParams.getAll("simulate");
  if (simValues.length > 1) {
    return jsonError(400, "Duplicate simulate parameter.");
  }
  const rawSimulate = simValues[0] ?? "0";
  if (rawSimulate !== "0" && rawSimulate !== "1") {
    return jsonError(400, "Invalid simulate parameter.");
  }
  const includeSimulation = rawSimulate === "1";

  if (running >= 4) {
    return jsonError(429, "Too many concurrent pool inspections.");
  }

  running++;
  try {
    const snapshot = await inspectLivePoolCached({
      target,
      includeSimulation,
    });
    return Response.json(snapshot, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch {
    return jsonError(503, "Live pool inspection unavailable.");
  } finally {
    running--;
  }
}
