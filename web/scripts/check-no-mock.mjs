import fs from "node:fs";
import path from "node:path";

const WEB_SRC = path.resolve(import.meta.dirname, "..", "src");

function walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      files.push(...walk(full));
    } else if (/\.(ts|tsx|js|mjs|json|css)$/.test(e.name)) {
      files.push(full);
    }
  }
  return files;
}

const universalForbidden = [
  { name: "Stellar secret key (S...)", regex: /\bS[A-Z2-7]{55}\b/ },
  { name: "viem import or EVM helper", regex: /\bfrom\s+["']viem/i },
  { name: "Placeholder TODO/FAKE markers", regex: /PLACEHOLDER|FAKE_HASH|TODO_TX/ },
];

const nonTestForbidden = [
  { name: "EVM 0x-prefixed address/hash", regex: /\b0x[0-9a-fA-F]{40,64}\b/ },
];

const files = walk(WEB_SRC);
const violations = [];

for (const file of files) {
  const rel = path.relative(WEB_SRC, file);
  const content = fs.readFileSync(file, "utf8");
  for (const pat of universalForbidden) {
    if (pat.regex.test(content)) {
      violations.push(`${rel}: matched ${pat.name}`);
    }
  }
  if (!rel.endsWith(".test.ts") && !rel.endsWith(".test.tsx")) {
    for (const pat of nonTestForbidden) {
      if (pat.regex.test(content)) {
        violations.push(`${rel}: matched ${pat.name}`);
      }
    }
  }
}

if (violations.length > 0) {
  console.error("check-no-mock FAILED:\n" + violations.join("\n"));
  process.exit(1);
}

console.log(`check-no-mock PASS: scanned ${files.length} files in web/src (0 secrets, 0 EVM/viem, 0 placeholders).`);
