/* global TextEncoder */
import { formatStroopsToDecimal } from "../sandbox/policy-engine.mjs";

function stripDisallowedControlChars(str) {
  let out = "";
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      continue;
    }
    out += str[i];
  }
  return out;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Computes lowercase hex SHA-256 over UTF-8 text synchronously in browser & Node.
 * Matches FIPS 180-4 / Node crypto identically without async race conditions.
 * @param {string} text
 * @returns {string}
 */
export function sha256HexUtf8(text) {
  const bytes = new TextEncoder().encode(String(text ?? ""));
  const bitLen = BigInt(bytes.length) * 8n;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const dv = new DataView(padded.buffer);
  dv.setUint32(paddedLen - 8, Number((bitLen >> 32n) & 0xffffffffn), false);
  dv.setUint32(paddedLen - 4, Number(bitLen & 0xffffffffn), false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = dv.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((val) => val.toString(16).padStart(8, "0"))
    .join("");
  return out;
}

/**
 * Escapes XML special characters and strips control bytes.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeXml(value) {
  return stripDisallowedControlChars(String(value ?? ""))
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Fixed-template SVG/XML structural & security guard for local generated artifacts.
 * Rejects truncated markup, non-SVG roots, unbalanced/mismatched/unclosed XML tags,
 * script tags, inline event handlers, and foreignObject.
 * Scoped specifically to our deterministic SVG templates (not a general-purpose HTML parser).
 * @param {unknown} svgMarkup
 * @returns {{ ok: true } | { ok: false; reason: string }}
 */
export function validateSvgArtifactMarkup(svgMarkup) {
  if (typeof svgMarkup !== "string") {
    return Object.freeze({ ok: false, reason: "SVG payload must be a string." });
  }
  const trimmed = svgMarkup.trim();
  if (!trimmed.startsWith("<svg") || !trimmed.endsWith("</svg>")) {
    return Object.freeze({ ok: false, reason: "Payload must open with <svg and close cleanly with </svg>." });
  }
  if (
    !trimmed.includes('xmlns="http://www.w3.org/2000/svg"') &&
    !trimmed.includes("xmlns='http://www.w3.org/2000/svg'")
  ) {
    return Object.freeze({ ok: false, reason: "Missing canonical SVG namespace xmlns." });
  }
  const openCount = (trimmed.match(/<svg(?:\s|>)/g) || []).length;
  const closeCount = (trimmed.match(/<\/svg>/g) || []).length;
  if (openCount !== 1 || closeCount !== 1) {
    return Object.freeze({ ok: false, reason: "SVG root element count is unbalanced or nested." });
  }
  if (/<script\b|<foreignObject\b|<iframe\b|javascript\s*:|\bon[a-z]+\s*=/i.test(trimmed)) {
    return Object.freeze({ ok: false, reason: "Disallowed active script, iframe, foreignObject, or event handler detected." });
  }

  // Strict XML tag-stack verification for deterministic templates
  const stack = [];
  let cursor = 0;
  while (cursor < trimmed.length) {
    const lt = trimmed.indexOf("<", cursor);
    if (lt === -1) break;
    const gt = trimmed.indexOf(">", lt + 1);
    if (gt === -1) {
      return Object.freeze({ ok: false, reason: "Malformed XML tag: missing closing '>'." });
    }
    const nextLt = trimmed.indexOf("<", lt + 1);
    if (nextLt !== -1 && nextLt < gt) {
      return Object.freeze({ ok: false, reason: "Malformed XML syntax: nested '<' inside tag." });
    }
    const inner = trimmed.slice(lt + 1, gt).trim();
    if (!inner || inner.startsWith("!") || inner.startsWith("?")) {
      cursor = gt + 1;
      continue;
    }
    if (inner.startsWith("/")) {
      const closeName = inner.slice(1).trim();
      const top = stack.pop();
      if (!closeName || top !== closeName) {
        return Object.freeze({
          ok: false,
          reason: `Malformed XML closing tag </${closeName}> (expected </${top ?? "none"}>).`,
        });
      }
    } else {
      const selfClosing = inner.endsWith("/");
      const tagBody = selfClosing ? inner.slice(0, -1).trim() : inner;
      const nameMatch = /^([A-Za-z_][A-Za-z0-9:_-]*)(?:\s|$)/.exec(tagBody);
      if (!nameMatch) {
        return Object.freeze({ ok: false, reason: `Malformed XML opening tag <${tagBody.slice(0, 24)}>.` });
      }
      if (!selfClosing) {
        stack.push(nameMatch[1]);
      }
    }
    cursor = gt + 1;
  }
  if (stack.length !== 0) {
    return Object.freeze({ ok: false, reason: `Unclosed XML tag(s): ${stack.join(", ")}.` });
  }

  return Object.freeze({ ok: true });
}

/**
 * Builds verified Artifact #1: Secondary Worker (f402-vision -> f402-vendor-vision, 0.10 USDC).
 * @param {{ jobId?: string; invoiceId?: string; amountStroops?: string; vendorAlias?: string }} [context]
 * @returns {string}
 */
export function buildSecondaryDeliverableSvg(context = {}) {
  const amountDisplay =
    typeof context.amountStroops === "string" && /^\d+$/.test(context.amountStroops)
      ? `${formatStroopsToDecimal(BigInt(context.amountStroops))} USDC`
      : "0.10 USDC";
  const jobLabel = escapeXml(String(context.jobId ?? "rescue_job_b").slice(0, 24));
  const invLabel = escapeXml(String(context.invoiceId ?? "b2000000").slice(0, 12));
  const vendorLabel = escapeXml(String(context.vendorAlias ?? "f402-vendor-vision").slice(0, 28));

  const bars = [
    { label: "Funded", display: "1.00", height: 184, color: "#0A2E40" },
    { label: "Pay A Unknown", display: "0.12", height: 22, color: "#8F5400" },
    { label: "Pay B Delivered", display: "0.10", height: 19, color: "#1B6B4A" },
    { label: "Remaining Active", display: "0.78", height: 144, color: "#17435A" },
  ];

  const barMarkup = bars
    .map((bar, idx) => {
      const x = 92 + idx * 155;
      const y = 328 - bar.height;
      return [
        `<rect x="${x}" y="${y}" width="84" height="${bar.height}" rx="8" fill="${bar.color}" />`,
        `<text x="${x + 42}" y="${y - 8}" text-anchor="middle" class="val">${escapeXml(bar.display)}</text>`,
        `<text x="${x + 42}" y="352" text-anchor="middle" class="lbl">${escapeXml(bar.label)}</text>`,
      ].join("");
    })
    .join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 440" width="760" height="440" role="img" aria-label="Secondary Vision Deliverable Audit Chart">`,
    `<style>.t{font:800 20px system-ui,sans-serif;fill:#0A2E40}.sub{font:500 12px system-ui,sans-serif;fill:#34505E}.val{font:700 13px monospace;fill:#0A2E40}.lbl{font:600 12px system-ui,sans-serif;fill:#34505E}.pill{font:700 11px monospace;fill:#1B6B4A}</style>`,
    `<rect width="760" height="440" rx="20" fill="#FFFFFF" stroke="#D7DACF" stroke-width="2" />`,
    `<rect x="24" y="22" width="712" height="72" rx="14" fill="#F3F4EE" stroke="#D7DACF" />`,
    `<text x="44" y="52" class="t">Deliverable #1 · Secondary Vision Telemetry</text>`,
    `<text x="44" y="74" class="sub">Vendor: ${vendorLabel} · Settled ${escapeXml(amountDisplay)} · Invoice ${invLabel}...</text>`,
    `<rect x="530" y="38" width="184" height="32" rx="16" fill="#E5F5EC" stroke="#1B6B4A" />`,
    `<text x="622" y="58" text-anchor="middle" class="pill">VERIFIED ARTIFACT #1</text>`,
    `<line x1="60" y1="328" x2="700" y2="328" stroke="#0A2E40" stroke-width="2" />`,
    `<line x1="60" y1="144" x2="700" y2="144" stroke="#D7DACF" stroke-dasharray="4 4" />`,
    barMarkup,
    `<rect x="24" y="378" width="712" height="40" rx="10" fill="#F0F1EB" />`,
    `<text x="42" y="403" class="sub">Job ${jobLabel} · Payment A (0.12) stays Paid-Delivery-Unknown; zero duplicate retry charged.</text>`,
    `</svg>`,
  ].join("");
}

/**
 * Builds verified Artifact #2: Backup Failover Deliverable (f402-research -> f402-vendor-vision, 0.10 USDC).
 * @param {{ jobId?: string; invoiceId?: string; amountStroops?: string; vendorAlias?: string }} [context]
 * @returns {string}
 */
export function buildBackupDeliverableSvg(context = {}) {
  const amountDisplay =
    typeof context.amountStroops === "string" && /^\d+$/.test(context.amountStroops)
      ? `${formatStroopsToDecimal(BigInt(context.amountStroops))} USDC`
      : "0.10 USDC";
  const jobLabel = escapeXml(String(context.jobId ?? "rescue_job_c").slice(0, 24));
  const invLabel = escapeXml(String(context.invoiceId ?? "c3000000").slice(0, 12));
  const vendorLabel = escapeXml(String(context.vendorAlias ?? "f402-vendor-vision").slice(0, 28));

  const segments = [
    { label: "Pay A", amount: "0.12", x: 52, width: 82, fill: "#8F5400", text: "#FFFFFF" },
    { label: "Pay B (#1)", amount: "0.10", x: 138, width: 68, fill: "#1B6B4A", text: "#FFFFFF" },
    { label: "Backup (#2)", amount: "0.10", x: 210, width: 68, fill: "#0A2E40", text: "#C9F158" },
    { label: "Projected Reclaimable (0.68 USDC)", amount: "0.68", x: 282, width: 426, fill: "#C9F158", text: "#0A2E40" },
  ];

  const barMarkup = segments
    .map((seg) =>
      [
        `<rect x="${seg.x}" y="176" width="${seg.width}" height="74" rx="10" fill="${seg.fill}" stroke="#0A2E40" stroke-width="1.5" />`,
        `<text x="${seg.x + seg.width / 2}" y="218" text-anchor="middle" style="font:800 14px monospace;fill:${seg.text}">${escapeXml(seg.amount)}</text>`,
        `<text x="${seg.x + seg.width / 2}" y="274" text-anchor="middle" class="lbl">${escapeXml(seg.label)}</text>`,
      ].join(""),
    )
    .join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 440" width="760" height="440" role="img" aria-label="Backup Failover Deliverable and Projected Treasury Reclaim">`,
    `<style>.t{font:800 20px system-ui,sans-serif;fill:#0A2E40}.sub{font:500 12px system-ui,sans-serif;fill:#34505E}.lbl{font:600 11px system-ui,sans-serif;fill:#34505E}.pill{font:700 11px monospace;fill:#0A2E40}</style>`,
    `<rect width="760" height="440" rx="20" fill="#FFFFFF" stroke="#D7DACF" stroke-width="2" />`,
    `<rect x="24" y="22" width="712" height="72" rx="14" fill="#F3F4EE" stroke="#D7DACF" />`,
    `<text x="44" y="52" class="t">Deliverable #2 · Vendor/Delivery-Path Failover</text>`,
    `<text x="44" y="74" class="sub">Vendor: ${vendorLabel} · Settled ${escapeXml(amountDisplay)} · Invoice ${invLabel}... · Grant backup_rescue</text>`,
    `<rect x="520" y="38" width="194" height="32" rx="16" fill="#C9F158" stroke="#0A2E40" />`,
    `<text x="617" y="58" text-anchor="middle" class="pill">TEMPLATE ARTIFACT #2</text>`,
    `<text x="52" y="148" class="sub">1.00 USDC Partition at Stage 8: 0.32 Total Spent + 0.68 Projected Reclaimable (Owner Close Pending)</text>`,
    barMarkup,
    `<rect x="24" y="316" width="712" height="98" rx="14" fill="#F0F1EB" stroke="#D7DACF" />`,
    `<text x="44" y="346" class="t" style="font-size:15px">Stage 8 Snapshot vs Stage 9 Close Provenance</text>`,
    `<text x="44" y="370" class="sub">Job ${jobLabel} · Actual Refund at Stage 8: 0.00 USDC (Realized 0.68 Close Reported Separately at Stage 9)</text>`,
    `<text x="44" y="392" class="sub">Local Generated Template SVG · Same f402-research Signer -> f402-vendor-vision; Not External/On-Chain Proof</text>`,
    `</svg>`,
  ].join("");
}

/**
 * Generates and verifies a deterministic SVG rescue deliverable with SHA-256 checksum & data URI.
 * @param {"secondary_audit_chart" | "backup_failover_chart"} kind
 * @param {{ jobId?: string; invoiceId?: string; amountStroops?: string; vendorAlias?: string }} [context]
 */
export function createVerifiedRescueArtifact(kind, context = {}) {
  const svgMarkup =
    kind === "secondary_audit_chart"
      ? buildSecondaryDeliverableSvg(context)
      : buildBackupDeliverableSvg(context);

  const check = validateSvgArtifactMarkup(svgMarkup);
  if (!check.ok) {
    throw new Error(`RESCUE_ARTIFACT_INVALID: ${check.reason}`);
  }

  const bytes = new TextEncoder().encode(svgMarkup).byteLength;
  const sha256Hex = sha256HexUtf8(svgMarkup);
  const title =
    kind === "secondary_audit_chart"
      ? "Artifact #1 · Secondary Vision Deliverable (0.10 USDC)"
      : "Artifact #2 · Vendor/Delivery-Path Failover Deliverable (0.10 USDC)";

  return Object.freeze({
    artifactId:
      kind === "secondary_audit_chart"
        ? "secondary-vision-audit-chart"
        : "backup-rescue-report-chart",
    artifactScope: "local_generated_template_only",
    kind,
    title,
    mimeType: "image/svg+xml",
    svgMarkup,
    byteLength: bytes,
    sha256Hex,
    verified: true,
    dataUri: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`,
  });
}
