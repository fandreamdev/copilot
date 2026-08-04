import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" })
  .split(/\r?\n/)
  .filter(Boolean)
  .filter((file) => !file.startsWith("apps/desktop/src-tauri/icons/"));

const rules = [
  ["OpenAI-style key", new RegExp(["s", "k", "-[A-Za-z0-9_-]{20,}"].join(""), "g")],
  ["private key", new RegExp(["BEGIN ", "PRIVATE KEY"].join(""), "g")],
  ["authorization bearer", new RegExp(["Authorization", ":\\s*Bearer\\s+[A-Za-z0-9._-]{12,}"].join(""), "gi")]
];

const findings = [];
for (const file of files) {
  let content;
  try { content = readFileSync(file, "utf8"); } catch { continue; }
  for (const [name, pattern] of rules) {
    pattern.lastIndex = 0;
    if (pattern.test(content)) findings.push(`${file}: ${name}`);
  }
}

if (findings.length) {
  console.error(findings.join("\n"));
  process.exit(1);
}
console.log(`Secret scan passed (${files.length} files).`);

