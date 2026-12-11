import { createHash } from "node:crypto";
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

// This is a narrowly pinned source-level exception, not permission to execute
// migrations. The two distinct migration IDs share numeric prefix 030.
// Their exact Git blob hashes are pinned so a content change fails closed.
const approvedPrefixCollisions = new Map([
  [
    "030",
    [
      {
        name: "030_rinovyx_daily_settlement_ledger.cjs",
        blobSha: "20ede2166c70322b6c087a02e16d743278896a5e",
      },
      {
        name: "030_rinovyx_lead_conversion_tracking.cjs",
        blobSha: "a71e9dd72a9e957c1a97a496e04f972953ebbf86",
      },
    ],
  ],
]);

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

const prefixes = new Map();

for (const file of files) {
  const match = /^([0-9]{3})_[a-z0-9_]+[.]cjs$/i.exec(file);
  if (!match) {
    console.error(`Invalid migration filename: ${file}`);
    failed = true;
    continue;
  }

  const prefix = match[1];
  const group = prefixes.get(prefix) ?? [];
  group.push(file);
  prefixes.set(prefix, group);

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

for (const [prefix, group] of prefixes) {
  if (group.length < 2) continue;

  const approved = approvedPrefixCollisions.get(prefix);
  const expectedNames = approved?.map((item) => item.name) ?? [];
  const actualNames = [...group].sort((a, b) => a.localeCompare(b, "en"));

  if (
    !approved ||
    actualNames.length !== expectedNames.length ||
    actualNames.some((name, index) => name !== expectedNames[index])
  ) {
    console.error(`Unapproved duplicate migration prefix ${prefix}: ${actualNames.join(", ")}`);
    failed = true;
    continue;
  }

  for (const expected of approved) {
    // Git may check out LF blobs as CRLF on Windows (core.autocrlf).
    // Normalize checkout line endings before reproducing the committed Git blob hash.
    const source = readFileSync(path.join(migrationsDir, expected.name), "utf8").replace(/\r\n/g, "\n");
    const bytes = Buffer.from(source, "utf8");
    const actualBlobSha = createHash("sha1")
      .update(Buffer.from(`blob ${bytes.length}`))
      .update(Buffer.from([0]))
      .update(bytes)
      .digest("hex");

    if (actualBlobSha !== expected.blobSha) {
      console.error(
        `Pinned migration content changed: ${expected.name} (expected ${expected.blobSha}, got ${actualBlobSha})`
      );
      failed = true;
    }
  }

  console.log(
    `Accepted pinned prefix collision ${prefix} in deterministic filename order: ${actualNames.join(", ")}. This does not verify any database migration history.`
  );
}

if (failed) process.exit(1);
console.log(`Validated ${files.length} migration files; syntax checks passed and all duplicate prefixes are either absent or explicitly pinned.`);
