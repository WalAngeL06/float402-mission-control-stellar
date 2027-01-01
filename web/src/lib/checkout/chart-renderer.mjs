import { formatStroopsToDecimal } from "../sandbox/policy-engine.mjs";

// Control characters are matched on purpose: they are not allowed in XML.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Escapes XML special characters and strips disallowed control characters.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeXml(value) {
  const raw = String(value ?? "").replace(CONTROL_CHARS_RE, "");
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Built-in deterministic datasets rendered purely offline with zero external fetches.
 */
export const BUILT_IN_DATASETS = Object.freeze({
  "q4-agent-spend": Object.freeze({
    id: "q4-agent-spend",
    title: "Q4 Agent Budget Allocation & Spend",
    subtitle: "Scoped MissionVault v2 treasury bars (USDC, 7 decimals)",
    unitLabel: "USDC",
    series: Object.freeze([
      Object.freeze({ label: "Research Cap", value: 0.4, display: "0.40", tone: "#0A2E40" }),
      Object.freeze({ label: "Research Spent", value: 0.2, display: "0.20", tone: "#1B6B4A" }),
      Object.freeze({ label: "Vision Cap", value: 0.3, display: "0.30", tone: "#17435A" }),
      Object.freeze({ label: "Vision Spent", value: 0.1, display: "0.10", tone: "#8F5400" }),
      Object.freeze({ label: "Refunded Reserve", value: 0.7, display: "0.70", tone: "#C9F158" }),
    ]),
  }),
  "q4-vendor-mix": Object.freeze({
    id: "q4-vendor-mix",
    title: "Q4 Approved Vendor Settlement Mix",
    subtitle: "Owner-whitelisted vendor share across Testnet MissionVault v2",
    unitLabel: "USDC",
    series: Object.freeze([
      Object.freeze({ label: "Vendor Research", value: 0.2, display: "0.20", tone: "#0A2E40" }),
      Object.freeze({ label: "Vendor Vision", value: 0.1, display: "0.10", tone: "#1B6B4A" }),
      Object.freeze({ label: "Unspent Reclaimed", value: 0.7, display: "0.70", tone: "#C9F158" }),
      Object.freeze({ label: "Blocked Probes", value: 0.0, display: "0.00", tone: "#C42B23" }),
    ]),
  }),
});

/**
 * Checks whether a datasetId exists in the built-in catalog.
 * @param {unknown} datasetId
 * @returns {datasetId is keyof typeof BUILT_IN_DATASETS}
 */
export function isSupportedDataset(datasetId) {
  return typeof datasetId === "string" && Object.hasOwn(BUILT_IN_DATASETS, datasetId);
}

/**
 * Lists built-in datasets without exposing internal mutable objects.
 */
export function listDatasets() {
  return Object.values(BUILT_IN_DATASETS).map((ds) => ({
    id: ds.id,
    title: ds.title,
    subtitle: ds.subtitle,
    unitLabel: ds.unitLabel,
  }));
}

/**
 * Generates a deterministic pure SVG bar chart from a built-in dataset.
 * Strictly XML-escapes every interpolated attribute and text node; zero external fetches.
 * @param {string} datasetId
 * @param {{ jobId?: string; invoiceId?: string; amountStroops?: string; vendorAlias?: string; currency?: string }} [context]
 * @returns {string}
 */
export function renderChartSvg(datasetId, context = {}) {
  if (!isSupportedDataset(datasetId)) {
    throw new Error(`UNKNOWN_DATASET: Unsupported datasetId "${String(datasetId)}".`);
  }

  const ds = BUILT_IN_DATASETS[datasetId];
  const width = 760;
  const height = 440;
  const plotLeft = 72;
  const plotRight = 716;
  const plotTop = 108;
  const plotBottom = 342;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;

  const maxValue = Math.max(
    0.8,
    ...ds.series.map((item) => item.value),
  );

  const count = ds.series.length;
  const slotWidth = plotWidth / count;
  const barWidth = Math.min(78, Math.floor(slotWidth * 0.56));

  let amountDisplay = "0.12 USDC";
  if (typeof context.amountStroops === "string" && /^\d+$/.test(context.amountStroops)) {
    const currency = context.currency ? String(context.currency) : "USDC";
    amountDisplay = `${formatStroopsToDecimal(BigInt(context.amountStroops))} ${currency}`;
  }

  const shortJob = context.jobId ? String(context.jobId).slice(0, 14) : "preview";
  const shortInvoice = context.invoiceId ? String(context.invoiceId).slice(0, 8) : "local";
  const vendorAlias = context.vendorAlias ? String(context.vendorAlias).slice(0, 24) : "f402-vendor-research";

  const gridTicks = [0, 0.2, 0.4, 0.6, 0.8];
  const gridMarkup = gridTicks
    .map((tick) => {
      const ratio = tick / maxValue;
      const y = (plotBottom - ratio * plotHeight).toFixed(1);
      return [
        `<line x1="${plotLeft}" y1="${y}" x2="${plotRight}" y2="${y}" stroke="#D7DACF" stroke-width="1" stroke-dasharray="${tick === 0 ? "" : "4 4"}" />`,
        `<text x="${plotLeft - 10}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end" class="axis-lbl">${escapeXml(tick.toFixed(1))}</text>`,
      ].join("");
    })
    .join("\n    ");

  const barsMarkup = ds.series
    .map((item, idx) => {
      const barH = Math.max(4, (item.value / maxValue) * plotHeight);
      const x = plotLeft + idx * slotWidth + (slotWidth - barWidth) / 2;
      const y = plotBottom - barH;
      const labelX = x + barWidth / 2;
      const valueY = Math.max(plotTop + 14, y - 8);
      const strokeColor = item.tone === "#C9F158" ? "#0A2E40" : item.tone;
      return [
        `<g class="bar-group">`,
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth}" height="${barH.toFixed(1)}" rx="6" fill="${escapeXml(item.tone)}" stroke="${escapeXml(strokeColor)}" stroke-width="1.5" />`,
        `<text x="${labelX.toFixed(1)}" y="${valueY.toFixed(1)}" text-anchor="middle" class="bar-val">${escapeXml(item.display)} ${escapeXml(ds.unitLabel)}</text>`,
        `<text x="${labelX.toFixed(1)}" y="${plotBottom + 22}" text-anchor="middle" class="bar-lbl">${escapeXml(item.label)}</text>`,
        `</g>`,
      ].join("");
    })
    .join("\n    ");

  const titleText = `${ds.title} (${ds.id})`;
  const descText = `${ds.subtitle}. Simulated checkout artifact for ${vendorAlias}, billed ${amountDisplay}.`;

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="chart-title chart-desc">`,
    `  <title id="chart-title">${escapeXml(titleText)}</title>`,
    `  <desc id="chart-desc">${escapeXml(descText)}</desc>`,
    `  <style>`,
    `    .bg { fill: #F3F4EE; }`,
    `    .card { fill: #FFFFFF; stroke: #D7DACF; stroke-width: 1.5; }`,
    `    .title { font: 700 20px system-ui, -apple-system, sans-serif; fill: #0A2E40; }`,
    `    .sub { font: 500 12.5px system-ui, -apple-system, sans-serif; fill: #34505E; }`,
    `    .badge-bg { fill: #EEF8CC; stroke: #1B6B4A; stroke-width: 1; }`,
    `    .badge-txt { font: 700 10.5px ui-monospace, Consolas, monospace; fill: #1B6B4A; }`,
    `    .axis-lbl { font: 600 11px ui-monospace, Consolas, monospace; fill: #566973; }`,
    `    .bar-val { font: 700 11.5px ui-monospace, Consolas, monospace; fill: #0A2E40; }`,
    `    .bar-lbl { font: 600 11.5px system-ui, -apple-system, sans-serif; fill: #0A2E40; }`,
    `    .foot { font: 500 9px ui-monospace, Consolas, monospace; fill: #566973; }`,
    `  </style>`,
    `  <rect class="bg" x="0" y="0" width="${width}" height="${height}" />`,
    `  <rect class="card" x="16" y="16" width="${width - 32}" height="${height - 32}" rx="18" />`,
    `  <text x="40" y="52" class="title">${escapeXml(ds.title)}</text>`,
    `  <text x="40" y="74" class="sub">${escapeXml(ds.subtitle)}</text>`,
    `  <rect class="badge-bg" x="518" y="34" width="202" height="26" rx="13" />`,
    `  <text x="619" y="51" text-anchor="middle" class="badge-txt">SIMULATED ARTIFACT · ${escapeXml(amountDisplay)}</text>`,
    `  <line x1="${plotLeft}" y1="${plotTop}" x2="${plotLeft}" y2="${plotBottom}" stroke="#BFC5B7" stroke-width="1.5" />`,
    `  ${gridMarkup}`,
    `  ${barsMarkup}`,
    `  <rect x="36" y="380" width="${width - 72}" height="30" rx="8" fill="#F0F1EB" stroke="#D7DACF" stroke-width="1" />`,
    `  <text x="${width / 2}" y="398" text-anchor="middle" class="foot">dataset=${escapeXml(ds.id)} · job=${escapeXml(shortJob)} · inv=${escapeXml(shortInvoice)} · vendor=${escapeXml(vendorAlias)} · local_policy_simulation_only</text>`,
    `</svg>`,
  ].join("\n");
}
