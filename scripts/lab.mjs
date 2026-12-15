import { readFileSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const manifestPath = resolve(root, "test/lab/platform/scenarios.json");
const entries = JSON.parse(readFileSync(manifestPath, "utf8"));
const groups = new Set(["smoke", "security", "fault", "persistence", "commerce", "persona", "full-system"]);

function validEntry(entry) {
  if (!entry || !/^[a-z0-9][a-z0-9-]{1,63}$/u.test(entry.id) ||
      !groups.has(entry.group) || typeof entry.description !== "string" ||
      typeof entry.file !== "string" || isAbsolute(entry.file)) return false;
  const file = resolve(root, entry.file);
  const rel = relative(resolve(root, "test/lab"), file);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !file.endsWith(".test.ts")) return false;
  try {
    const canonicalFile = realpathSync(file);
    const canonicalRoot = realpathSync(resolve(root, "test/lab"));
    const canonicalRel = relative(canonicalRoot, canonicalFile);
    return canonicalRel !== "" && canonicalRel !== ".." &&
      !canonicalRel.startsWith(`..${sep}`) && !isAbsolute(canonicalRel);
  } catch {
    return false;
  }
}

const manifestValid = Array.isArray(entries) &&
  entries.every(validEntry) &&
  new Set(entries.map((entry) => entry.id)).size === entries.length;
const [command, value] = process.argv.slice(2);

if (!manifestValid) {
  process.stderr.write("RINOVYX lab scenario manifest is invalid.\n");
  process.exitCode = 2;
} else if (command === "list") {
  if (value !== undefined && !groups.has(value)) {
    process.stderr.write(`Unknown lab group: ${value}\n`);
    process.exitCode = 2;
  } else {
    const selected = entries.filter((entry) => value === undefined || entry.group === value);
    for (const entry of selected) {
      process.stdout.write(`[${entry.group}] ${entry.id} — ${entry.description}\n`);
    }
    process.exitCode = 0;
  }
} else if (command === "run") {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]{1,63}$/u.test(value)) {
    process.stderr.write("Usage: npm run lab:scenario -- <scenario-id>\n");
    process.exitCode = 2;
  } else {
    const entry = entries.find((candidate) => candidate.id === value);
    if (!entry) {
      process.stderr.write(`Unknown lab scenario: ${value}\n`);
      process.exitCode = 2;
    } else {
      const vitestCli = resolve(root, "node_modules/vitest/vitest.mjs");
      const safeEnvironment = Object.fromEntries(
        ["PATH", "HOME", "USERPROFILE", "TMP", "TEMP", "SystemRoot", "WINDIR", "LANG", "LC_ALL", "TZ", "CI"]
          .filter((key) => process.env[key] !== undefined)
          .map((key) => [key, process.env[key]])
      );
      const result = spawnSync(process.execPath, [vitestCli, "run", entry.file], {
        cwd: root,
        env: safeEnvironment,
        shell: false,
        stdio: "inherit"
      });
      if (result.error) {
        process.stderr.write(`Could not start lab scenario: ${result.error.message}\n`);
        process.exitCode = 1;
      } else {
        process.exitCode = result.status ?? 1;
      }
    }
  }
} else {
  process.stderr.write("Usage: node scripts/lab.mjs <list [group] | run <scenario-id>>\n");
  process.exitCode = 2;
}
