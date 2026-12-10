import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "migrations");
const files = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".cjs"))
  .sort((a, b) => a.localeCompare(b, "en"));

if (files.length === 0) {
  console.error("No migration files found.");
  process.exit(1);
}

const prefixes = new Map();
let failed = false;

for (const file of files) {
  const match = /^(\d{3})_[a-z0-9_]+\.cjs$/i.exec(file);
  if (!match) {
    console.error(`Invalid migration filename: ${file}`);
    failed = true;
    continue;
  }

  const prefix = match[1];
  const group = prefixes.get(prefix) ?? [];
  group.push(file);
  prefixes.set(prefix, group);

  const result = spawnSync(process.execPath, ["--check", path.join(migrationsDir, file)], {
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

for (const [prefix, group] of prefixes) {
  if (group.length > 1) {
    console.error(`Duplicate migration prefix ${prefix}: ${group.join(", ")}`);
    failed = true;
  }
}

if (failed) process.exit(1);
console.log(`Validated ${files.length} migration files; syntax checks passed and numeric prefixes are unique.`);
