import type { ActorInfo, ActorKey } from "../stellar/evidence.ts";
import { createCheckoutService } from "./checkout-service.mjs";
import { isLoopbackBrowserHostname } from "./checkout-state.ts";
import { sha256Hex } from "./sha256.ts";

export type CheckoutFetch = (path: string, init?: RequestInit) => Promise<Response>;

export type BrowserCheckoutConfig = {
  contractId: string;
  assetContractId: string;
  assetSymbol: string;
  actors: Record<ActorKey, ActorInfo>;
};

type EngineResult = { status: number; body: unknown };

/** The parts of the shared JavaScript engine this adapter calls; the engine validates every body. */
type CheckoutEngine = {
  getHealth(): EngineResult;
  getState(recoverJobId: string | null): EngineResult;
  createChartQuote(body: unknown): EngineResult;
  authorizeJob(jobId: string, body: unknown): Promise<EngineResult>;
  getJob(jobId: string): EngineResult;
  getJobArtifact(jobId: string): EngineResult & { contentType: string; csp?: string };
  advanceClock(body: unknown): Promise<EngineResult>;
  revokeGrant(body: unknown): Promise<EngineResult>;
  revokePair(body: unknown): Promise<EngineResult>;
  resetSession(): Promise<EngineResult>;
};

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function parseBody(init?: RequestInit): unknown {
  const raw = typeof init?.body === "string" ? init.body.trim() : "";
  return raw ? JSON.parse(raw) : {};
}

/**
 * Runs the same engine as `npm run demo:agent-checkout` in this tab and answers with the same HTTP
 * statuses. Nothing leaves the page: no server, no network, no keys, no real funds.
 */
export function createBrowserCheckout(config: BrowserCheckoutConfig): CheckoutFetch {
  const service = createCheckoutService({
    actorsConfig: {
      asset: { contractId: config.assetContractId, symbol: config.assetSymbol, decimals: 7 },
      actors: config.actors,
    },
    contractId: config.contractId,
    randomHex,
    sha256Hex,
  }) as unknown as CheckoutEngine;

  const json = ({ status, body }: EngineResult) => Response.json(body, { status });

  return async (path, init) => {
    const method = init?.method ?? "GET";
    const url = new URL(path, "http://in-browser.invalid");
    const route = `${method} ${url.pathname}`;

    let body: unknown;
    try {
      body = method === "POST" ? parseBody(init) : undefined;
    } catch {
      return json({
        status: 400,
        body: { ok: false, error: "BAD_REQUEST", message: "Malformed JSON request body.", debited: false },
      });
    }

    if (route === "GET /api/health") return json(service.getHealth());
    if (route === "GET /api/state") return json(service.getState(url.searchParams.get("recoverJob")));
    if (route === "POST /api/jobs/chart") return json(service.createChartQuote(body));
    if (route === "POST /api/policy/advance-clock") return json(await service.advanceClock(body));
    if (route === "POST /api/policy/revoke-grant") return json(await service.revokeGrant(body));
    if (route === "POST /api/policy/revoke-pair") return json(await service.revokePair(body));
    if (route === "POST /api/policy/reset") return json(await service.resetSession());

    const job = /^\/api\/jobs\/([A-Za-z0-9_-]{1,64})(\/authorize|\/artifact\.svg)?$/.exec(url.pathname);
    if (job && method === "POST" && job[2] === "/authorize") {
      return json(await service.authorizeJob(job[1], body));
    }
    if (job && method === "GET" && !job[2]) return json(service.getJob(job[1]));
    if (job && method === "GET" && job[2] === "/artifact.svg") {
      const artifact = service.getJobArtifact(job[1]);
      return new Response(String(artifact.body), {
        status: artifact.status,
        headers: {
          "Content-Type": artifact.contentType,
          ...(artifact.csp ? { "Content-Security-Policy": artifact.csp } : {}),
        },
      });
    }
    return json({
      status: 404,
      body: { ok: false, error: "NOT_FOUND", message: `No route for ${method} ${url.pathname}` },
    });
  };
}

/**
 * Hosted pages always use the in-browser engine and can never reach a visitor's local server.
 * Loopback pages always use the real local server and never fall back to the simulation silently.
 */
export function selectCheckoutFetch(
  hostname: string,
  loopbackBaseUrl: string,
  config: BrowserCheckoutConfig,
): CheckoutFetch {
  return isLoopbackBrowserHostname(hostname)
    ? (path, init) => fetch(`${loopbackBaseUrl}${path}`, init)
    : createBrowserCheckout(config);
}
