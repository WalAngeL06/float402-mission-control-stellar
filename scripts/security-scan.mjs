import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");

const EXCLUDED_DIR_REASONS = new Map([
  [".git", "Git object database (scanned separately via git rev-list --all in gitHistory)"],
  ["node_modules", "Third-party npm packages"],
  ["target", "Rust/Cargo build cache directory (off-workspace on build host)"],
]);

// Split personal/legacy tokens so this scanner scans itself with zero exemptions.
const TOK_WIN_USERS = ["C:[\\\\/]", "Users[\\\\/]"].join("");
const TOK_MAC_HOME = ["/Users/", "machine"].join("");
const TOK_COORD_A = ["AI-", "Merkez"].join("");
const TOK_COORD_B = ["AI-", "Sync"].join("");
const TOK_NAME = ["Ser", "dar"].join("");
const TOK_HOST = ["mac-", "mini"].join("");
const TOK_LEGACY_1 = ["Ava", "lanche"].join("");
const TOK_LEGACY_2 = ["Fu", "ji"].join("");
const TOK_LEGACY_3 = ["Snow", "trace"].join("");
const TOK_LEGACY_4 = ["Build\\s*", "Games"].join("");
const TOK_LEGACY_5 = ["av", "ax"].join("");

const SECRET_RULES = [
  { name: "Stellar Secret Key (S...)", regex: /\bS[A-Z2-7]{55}\b/g },
  { name: "Private Key PEM Header", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g },
  { name: "GitHub Token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g },
  { name: "Google API Key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: "AWS Access Key ID", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "OpenAI / Provider Secret Key", regex: /\bsk-[A-Za-z0-9]{20,}\b/g },
  { name: "Slack Token", regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g },
  {
    name: "Mnemonic Seed Phrase Assignment",
    regex: /\b(?:MNEMONIC|SEED_PHRASE)\s*[:=]\s*["']?[a-z]+(?:\s+[a-z]+){11,23}["']?/gi,
  },
  {
    name: "EVM 64-hex Private Key Assignment",
    regex: /\bPRIVATE_KEY\s*[:=]\s*["']?(?:0x)?[0-9a-fA-F]{64}["']?/g,
  },
];

const HYGIENE_RULES = [
  {
    name: "Personal Windows User Path",
    regex: new RegExp(`${TOK_WIN_USERS}[^\\s"'\`]+`, "gi"),
  },
  {
    name: "Personal macOS Home Path",
    regex: new RegExp(`${TOK_MAC_HOME}\\b`, "g"),
  },
  {
    name: "Internal Coordination Marker",
    regex: new RegExp(`\\b(?:${TOK_COORD_A}|${TOK_COORD_B})\\b`, "gi"),
  },
  {
    name: "Personal Name Reference",
    regex: new RegExp(`\\b${TOK_NAME}\\b`, "gi"),
  },
  {
    name: "Personal Workstation Alias",
    regex: new RegExp(`\\b${TOK_HOST}\\b`, "g"),
  },
  {
    name: "Legacy Hackathon / Chain Reference",
    regex: new RegExp(
      `\\b(?:${TOK_LEGACY_1}|${TOK_LEGACY_2}|${TOK_LEGACY_3}|${TOK_LEGACY_4}|${TOK_LEGACY_5})\\b`,
      "gi",
    ),
  },
  {
    name: "Legacy EVM Package Import (viem)",
    regex: /\b(?:import|from)\s+["']viem\b|\brequire\(\s*["']viem\b/i,
  },
];

export { SECRET_RULES, HYGIENE_RULES, FORBIDDEN_FILES, isForbiddenFile, scanWorkspace, scanGitHistory };

const FORBIDDEN_FILES = [
  /^\.env(?:\..+)?$/i,
  /\.secret$/i,
  /\.key$/i,
  /\.pem$/i,
  /^\.stellar-keys(?:\/|$)/i,
  /^coord(?:\/|$)/i,
];

function isForbiddenFile(relPath) {
  const normalized = relPath.replace(/\\/g, "/");
  if (normalized === ".env.example" || normalized === "web/.env.example") return false;
  const base = path.posix.basename(normalized);
  return FORBIDDEN_FILES.some((rx) => rx.test(normalized) || rx.test(base));
}

function walkWorkspace(dir, files = [], exclusionsAudited = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, "/");
    if (entry.isDirectory() && EXCLUDED_DIR_REASONS.has(entry.name)) {
      exclusionsAudited.push({
        path: rel,
        reason: EXCLUDED_DIR_REASONS.get(entry.name),
      });
      continue;
    }
    if (entry.isDirectory()) {
      walkWorkspace(full, files, exclusionsAudited);
    } else {
      files.push({ full, rel });
    }
  }
  return { files, exclusionsAudited };
}

function scanBuffer(scope, buf, rules, findings, extraMeta = {}) {
  const utf8Text = buf.toString("utf8");
  const hasNull = buf.includes(0);
  const latin1Text = hasNull ? buf.toString("latin1") : null;

  for (const rule of rules) {
    rule.regex.lastIndex = 0;
    let matched = rule.regex.test(utf8Text);
    if (!matched && latin1Text !== null) {
      rule.regex.lastIndex = 0;
      matched = rule.regex.test(latin1Text);
    }
    if (matched) {
      findings.push({ scope, rule: rule.name, ...extraMeta, value: "[REDACTED]" });
    }
  }
}

function scanString(scope, text, rules, findings, extraMeta = {}) {
  for (const rule of rules) {
    rule.regex.lastIndex = 0;
    if (rule.regex.test(text)) {
      findings.push({ scope, rule: rule.name, ...extraMeta, value: "[REDACTED]" });
    }
  }
}

function scanWorkspace() {
  const secretFindings = [];
  const forbiddenFileFindings = [];
  const hygieneFindings = [];

  const { files, exclusionsAudited } = walkWorkspace(ROOT);
  exclusionsAudited.sort((a, b) => a.path.localeCompare(b.path));

  let webNextFilesScanned = 0;
  let binaryFilesScanned = 0;

  for (const { full, rel } of files) {
    if (rel.startsWith("web/.next/")) {
      webNextFilesScanned += 1;
    }
    if (isForbiddenFile(rel)) {
      forbiddenFileFindings.push({ scope: `workspace:${rel}`, rule: "Forbidden Secret/Config File" });
    }
    const buf = fs.readFileSync(full);
    if (buf.includes(0)) {
      binaryFilesScanned += 1;
    }
    scanBuffer(`workspace:${rel}`, buf, SECRET_RULES, secretFindings);
    scanBuffer(`workspace:${rel}`, buf, HYGIENE_RULES, hygieneFindings);
  }

  const statusOut = execFileSync("git", ["status", "--porcelain", "--ignored"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  for (const line of statusOut.split(/\r?\n/).filter(Boolean)) {
    const filePart = line.slice(3).replace(/\\/g, "/");
    if (isForbiddenFile(filePart)) {
      forbiddenFileFindings.push({
        scope: `git-status:${filePart}`,
        rule: "Forbidden File Present on Disk",
      });
    }
  }

  const clean =
    secretFindings.length === 0 &&
    forbiddenFileFindings.length === 0 &&
    hygieneFindings.length === 0;

  return {
    clean,
    filesScanned: files.length,
    webNextFilesScanned,
    binaryFilesScanned,
    exclusionsAudited,
    secretFindingsCount: secretFindings.length,
    forbiddenFileFindingsCount: forbiddenFileFindings.length,
    hygieneFindingsCount: hygieneFindings.length,
    secretFindings,
    forbiddenFileFindings,
    hygieneFindings,
  };
}

function scanGitHistory() {
  const secretFindings = [];
  const forbiddenFileFindings = [];
  const hygieneFindings = [];

  const refsRaw = execFileSync("git", ["show-ref"], { cwd: ROOT, encoding: "utf8" })
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  const refs = refsRaw.map((line) => {
    const [oid, ref] = line.trim().split(/\s+/);
    return { oid, ref };
  });

  const revs = execFileSync("git", ["rev-list", "--all"], { cwd: ROOT, encoding: "utf8" })
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);

  // Cache blob scan results by blob OID so shared unchanged blobs across commits are scanned once
  const blobScanCache = new Map();
  const commitSummary = new Map();

  for (const rev of revs) {
    const short = rev.slice(0, 7);
    const perCommit = {
      secretHits: 0,
      forbiddenHits: 0,
      hygieneHits: 0,
      rules: new Set(),
    };

    const meta = execFileSync(
      "git",
      ["show", "-s", "--format=%an%n%ae%n%cn%n%ce%n%s%n%b", rev],
      { cwd: ROOT, encoding: "utf8" },
    );

    const metaSecBefore = secretFindings.length;
    scanString(`git-commit-meta:${short}`, meta, SECRET_RULES, secretFindings, { commit: short });
    perCommit.secretHits += secretFindings.length - metaSecBefore;

    const metaHygBefore = hygieneFindings.length;
    scanString(`git-commit-meta:${short}`, meta, HYGIENE_RULES, hygieneFindings, { commit: short });
    for (let i = metaHygBefore; i < hygieneFindings.length; i++) {
      perCommit.hygieneHits += 1;
      perCommit.rules.add(hygieneFindings[i].rule);
    }

    // Scan every tree entry (file path/name + blob content) at this commit
    const treeLines = execFileSync("git", ["ls-tree", "-r", rev], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 25 * 1024 * 1024,
    })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);

    for (const line of treeLines) {
      const tabIdx = line.indexOf("\t");
      if (tabIdx === -1) continue;
      const header = line.slice(0, tabIdx).split(/\s+/);
      const oid = header[2];
      const filePath = line.slice(tabIdx + 1).replace(/\\/g, "/");

      if (isForbiddenFile(filePath)) {
        forbiddenFileFindings.push({
          scope: `git-path:${short}:${filePath}`,
          rule: "Forbidden Secret/Config Filename in History",
          commit: short,
        });
        perCommit.forbiddenHits += 1;
        perCommit.rules.add("Forbidden Secret/Config Filename in History");
      }

      const pathSecBefore = secretFindings.length;
      scanString(`git-path:${short}:${filePath}`, filePath, SECRET_RULES, secretFindings, {
        commit: short,
      });
      perCommit.secretHits += secretFindings.length - pathSecBefore;

      const pathHygBefore = hygieneFindings.length;
      scanString(`git-path:${short}:${filePath}`, filePath, HYGIENE_RULES, hygieneFindings, {
        commit: short,
      });
      for (let i = pathHygBefore; i < hygieneFindings.length; i++) {
        perCommit.hygieneHits += 1;
        perCommit.rules.add(hygieneFindings[i].rule);
      }

      let cached = blobScanCache.get(oid);
      if (!cached) {
        const blobBuf = execFileSync("git", ["cat-file", "blob", oid], {
          cwd: ROOT,
          maxBuffer: 25 * 1024 * 1024,
        });
        const blobSec = [];
        const blobHyg = [];
        scanBuffer("blob", blobBuf, SECRET_RULES, blobSec);
        scanBuffer("blob", blobBuf, HYGIENE_RULES, blobHyg);
        cached = {
          secretRules: blobSec.map((f) => f.rule),
          hygieneRules: blobHyg.map((f) => f.rule),
        };
        blobScanCache.set(oid, cached);
      }

      for (const ruleName of cached.secretRules) {
        secretFindings.push({
          scope: `git-blob:${short}:${filePath}`,
          rule: ruleName,
          commit: short,
          blob: oid.slice(0, 7),
          value: "[REDACTED]",
        });
        perCommit.secretHits += 1;
        perCommit.rules.add(ruleName);
      }
      for (const ruleName of cached.hygieneRules) {
        hygieneFindings.push({
          scope: `git-blob:${short}:${filePath}`,
          rule: ruleName,
          commit: short,
          blob: oid.slice(0, 7),
          value: "[REDACTED]",
        });
        perCommit.hygieneHits += 1;
        perCommit.rules.add(ruleName);
      }
    }

    commitSummary.set(rev, perCommit);
  }

  const dirtyRefs = [];
  for (const { ref, oid } of refs) {
    const reachable = execFileSync("git", ["rev-list", ref], { cwd: ROOT, encoding: "utf8" })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);

    let dirtyCommits = 0;
    let secretHits = 0;
    let forbiddenHits = 0;
    let hygieneHits = 0;
    const rulesMatched = new Set();

    for (const c of reachable) {
      const info = commitSummary.get(c);
      if (!info) continue;
      if (info.secretHits > 0 || info.forbiddenHits > 0 || info.hygieneHits > 0) {
        dirtyCommits += 1;
      }
      secretHits += info.secretHits;
      forbiddenHits += info.forbiddenHits;
      hygieneHits += info.hygieneHits;
      for (const r of info.rules) rulesMatched.add(r);
    }

    if (dirtyCommits > 0) {
      dirtyRefs.push({
        ref,
        tipCommit: oid.slice(0, 7),
        commitsScanned: reachable.length,
        dirtyCommits,
        secretHits,
        forbiddenHits,
        hygieneHits,
        rulesMatched: Array.from(rulesMatched).sort(),
      });
    }
  }

  const publishSafeRawHistory =
    secretFindings.length === 0 &&
    forbiddenFileFindings.length === 0 &&
    hygieneFindings.length === 0;

  return {
    commitsScanned: revs.length,
    uniqueBlobsScanned: blobScanCache.size,
    refsScanned: refs.length,
    publishSafeRawHistory,
    dirtyRefsCount: dirtyRefs.length,
    dirtyRefs,
    remediationNote: publishSafeRawHistory
      ? "All git refs are clean for raw publication."
      : "Uncleaned git refs contain pre-cleanup author/hygiene/legacy references; NEVER push raw refs publicly without squash or clean orphan export.",
    secretFindingsCount: secretFindings.length,
    forbiddenFileFindingsCount: forbiddenFileFindings.length,
    hygieneFindingsCount: hygieneFindings.length,
    secretFindings,
    forbiddenFileFindings,
    hygieneFindings,
  };
}

function main() {
  const workspace = scanWorkspace();
  const gitHistory = scanGitHistory();

  const pass = workspace.clean && gitHistory.secretFindingsCount === 0;

  const report = {
    scannedAtUtc: new Date().toISOString(),
    pass,
    exclusionsAudited: workspace.exclusionsAudited,
    workspace,
    gitHistory,
  };

  console.log(JSON.stringify(report, null, 2));

  if (!pass) {
    process.exit(1);
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main();
}
