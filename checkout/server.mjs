import http from "node:http";
import { pathToFileURL } from "node:url";
import { createCheckoutService } from "./service.mjs";

export const DEFAULT_CHECKOUT_HOST = "127.0.0.1";
export const DEFAULT_CHECKOUT_PORT = 4021;
const MAX_BODY_BYTES = 64 * 1024;

const ALLOWED_LOOPBACK_ORIGIN_RE =
  /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i;

/**
 * Validates that a bind host is strictly IPv4 loopback (127.0.0.1).
 * @param {string} host
 */
export function assertLoopbackBindHost(host) {
  if (host !== "127.0.0.1") {
    throw new Error(
      `REFUSED_NON_LOOPBACK_HOST: Checkout server must bind strictly to 127.0.0.1 (got "${String(host)}").`,
    );
  }
}

/**
 * Validates that an HTTP Origin header belongs strictly to a loopback origin.
 * @param {string | undefined} origin
 * @returns {boolean}
 */
export function isAllowedLoopbackOrigin(origin) {
  if (typeof origin !== "string" || origin.length === 0) return false;
  const match = ALLOWED_LOOPBACK_ORIGIN_RE.exec(origin);
  if (!match) return false;
  if (match[1] !== undefined) {
    const portNum = Number(match[1]);
    if (!Number.isSafeInteger(portNum) || portNum < 1 || portNum > 65535) {
      return false;
    }
  }
  return true;
}

/**
 * Validates Host header against loopback hostnames to guard against DNS rebinding.
 * @param {string | undefined} hostHeader
 * @returns {boolean}
 */
export function isAllowedLoopbackHostHeader(hostHeader) {
  if (typeof hostHeader !== "string" || hostHeader.length === 0) return false;
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(hostHeader.trim());
}

function parsePort(rawPort) {
  if (rawPort === undefined || rawPort === "") return DEFAULT_CHECKOUT_PORT;
  const num = Number(rawPort);
  if (!Number.isSafeInteger(num) || num < 0 || num > 65535) {
    throw new Error(`INVALID_CHECKOUT_PORT: Expected integer 0..65535, got "${String(rawPort)}".`);
  }
  return num;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on("data", (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request payload exceeds 64 KB limit."), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("Malformed JSON request body."), { statusCode: 400 }));
      }
    });

    req.on("error", (err) => {
      reject(Object.assign(err, { statusCode: 400 }));
    });
  });
}

function applyCommonHeaders(res, origin, extraHeaders = {}) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  if (origin && isAllowedLoopbackOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Expose-Headers", "Content-Security-Policy");
    res.setHeader("Access-Control-Max-Age", "600");
  }
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
}

function sendJson(res, statusCode, payload, origin, extraHeaders = {}) {
  const json = JSON.stringify(payload);
  applyCommonHeaders(res, origin, {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.writeHead(statusCode);
  res.end(json);
}

/**
 * Creates the loopback-only HTTP server for Float402 Agent Service Checkout.
 * @param {{ host?: string; port?: number; service?: ReturnType<typeof createCheckoutService> }} [options]
 */
export function createCheckoutServer(options = {}) {
  const host = options.host ?? process.env.CHECKOUT_HOST ?? DEFAULT_CHECKOUT_HOST;
  assertLoopbackBindHost(host);
  const port = options.port !== undefined ? parsePort(options.port) : parsePort(process.env.CHECKOUT_PORT);
  const service = options.service ?? createCheckoutService();

  const server = http.createServer(async (req, res) => {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;

    if (req.headers.host && !isAllowedLoopbackHostHeader(req.headers.host)) {
      sendJson(
        res,
        403,
        { ok: false, error: "FORBIDDEN_HOST", message: "Non-loopback Host header rejected." },
        undefined,
      );
      return;
    }

    if (origin !== undefined && !isAllowedLoopbackOrigin(origin)) {
      sendJson(
        res,
        403,
        { ok: false, error: "FORBIDDEN_ORIGIN", message: "Non-loopback Origin rejected." },
        undefined,
      );
      return;
    }

    if (req.method === "OPTIONS") {
      applyCommonHeaders(res, origin);
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", `http://${host}`);
    const pathname = url.pathname;

    try {
      if (req.method === "GET" && pathname === "/api/health") {
        const result = service.getHealth();
        sendJson(res, result.status, result.body, origin);
        return;
      }

      if (req.method === "GET" && pathname === "/api/state") {
        const result = service.getState(url.searchParams.get("recoverJob"));
        sendJson(res, result.status, result.body, origin);
        return;
      }

      if (req.method === "POST" && pathname === "/api/jobs/chart") {
        const body = await readJsonBody(req);
        const result = service.createChartQuote(body);
        sendJson(res, result.status, result.body, origin);
        return;
      }

      const authMatch = /^\/api\/jobs\/([A-Za-z0-9_-]{1,64})\/authorize$/.exec(pathname);
      if (req.method === "POST" && authMatch) {
        const body = await readJsonBody(req);
        const result = await service.authorizeJob(authMatch[1], body);
        sendJson(res, result.status, result.body, origin);
        return;
      }

      const jobMatch = /^\/api\/jobs\/([A-Za-z0-9_-]{1,64})$/.exec(pathname);
      if (req.method === "GET" && jobMatch) {
        const result = service.getJob(jobMatch[1]);
        sendJson(res, result.status, result.body, origin);
        return;
      }

      const artifactMatch = /^\/api\/jobs\/([A-Za-z0-9_-]{1,64})\/artifact\.svg$/.exec(pathname);
      if (req.method === "GET" && artifactMatch) {
        const result = service.getJobArtifact(artifactMatch[1]);
        const headers = {
          "Content-Type": result.contentType,
          ...(result.csp ? { "Content-Security-Policy": result.csp } : {}),
        };
        applyCommonHeaders(res, origin, headers);
        res.writeHead(result.status);
        res.end(result.body);
        return;
      }

      if (req.method === "POST" && pathname === "/api/policy/advance-clock") {
        const body = await readJsonBody(req);
        const result = await service.advanceClock(body);
        sendJson(res, result.status, result.body, origin);
        return;
      }

      if (req.method === "POST" && pathname === "/api/policy/revoke-grant") {
        const body = await readJsonBody(req);
        const result = await service.revokeGrant(body);
        sendJson(res, result.status, result.body, origin);
        return;
      }

      if (req.method === "POST" && pathname === "/api/policy/revoke-pair") {
        const body = await readJsonBody(req);
        const result = await service.revokePair(body);
        sendJson(res, result.status, result.body, origin);
        return;
      }

      if (req.method === "POST" && pathname === "/api/policy/reset") {
        const result = await service.resetSession();
        sendJson(res, result.status, result.body, origin);
        return;
      }

      sendJson(
        res,
        404,
        { ok: false, error: "NOT_FOUND", message: `No route for ${req.method} ${pathname}` },
        origin,
      );
    } catch (err) {
      const statusCode =
        err && typeof err === "object" && "statusCode" in err && typeof err.statusCode === "number"
          ? err.statusCode
          : 500;
      sendJson(
        res,
        statusCode,
        {
          ok: false,
          error: statusCode === 400 ? "BAD_REQUEST" : statusCode === 413 ? "PAYLOAD_TOO_LARGE" : "INTERNAL_ERROR",
          message: err instanceof Error ? err.message : "Unexpected server error.",
          debited: false,
        },
        origin,
      );
    }
  });

  function start() {
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.removeListener("error", reject);
        const addr = server.address();
        const boundPort = addr && typeof addr === "object" ? addr.port : port;
        resolve({
          host,
          port: boundPort,
          baseUrl: `http://${host}:${boundPort}`,
          close: () =>
            new Promise((resClose, rejClose) => {
              server.close((closeErr) => (closeErr ? rejClose(closeErr) : resClose()));
            }),
        });
      });
    });
  }

  return { server, service, host, port, start };
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const srv = createCheckoutServer();
  srv
    .start()
    .then((info) => {
      console.log(
        `Float402 Agent Checkout Demo listening strictly on ${info.baseUrl} (local_policy_simulation_only, in_memory_ephemeral_session, x402Compliant=false)`,
      );
    })
    .catch((err) => {
      console.error(`Failed to start checkout server: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
