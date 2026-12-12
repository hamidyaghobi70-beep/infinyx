import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "migrations");
const entries = readdirSync(migrationsDir, { withFileTypes: true });
const files = entries
  .filter((entry) => entry.isFile() && entry.name.endsWith(".cjs"))
  .map((entry) => entry.name)
  .sort((a, b) => a.localeCompare(b, "en"));

let failed = false;
const prefixes = new Map();

for (const entry of entries) {
  if (!entry.isFile() || !entry.name.endsWith(".cjs")) {
    console.error(`Unexpected entry in migrations directory: ${entry.name}`);
    failed = true;
  }
}

if (files.length === 0) {
  console.error("No migration files found.");
  process.exit(1);
}

for (const file of files) {
  const match = /^([0-9]{3})_[a-z0-9_]+[.]cjs$/i.exec(file);
  if (!match) {
    console.error(`Invalid migration filename: ${file}`);
    failed = true;
    continue;
  }

  const prefix = match[1];
  const previous = prefixes.get(prefix);
  if (previous) {
    console.error(`Duplicate migration prefix ${prefix}: ${previous}, ${file}`);
    failed = true;
  } else {
    prefixes.set(prefix, file);
  }

  const filePath = path.join(migrationsDir, file);
  const result = spawnSync(process.execPath, ["--check", filePath], {
    cwd: root,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    console.error(`Syntax check failed: ${file}`);
    if (result.stdout) process.stderr.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    failed = true;
  }
}

const ordered = [...prefixes.keys()].map(Number);
if (ordered.some((value, index) => index > 0 && value <= ordered[index - 1])) {
  console.error("Migration prefixes must be strictly increasing.");
  failed = true;
}

if (failed) process.exit(1);
console.log(`Validated ${files.length} migration files; all prefixes are unique and syntax checks passed.`);
