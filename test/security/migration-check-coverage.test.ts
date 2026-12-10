import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const migrationDirectory = resolve(repositoryRoot, "migrations");
const packageJson = JSON.parse(readFileSync(resolve(repositoryRoot, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};
const migrationCheckCommand = packageJson.scripts["db:migrate:check"];

describe("database migration syntax-check coverage", () => {
  it("includes every checked-in CommonJS migration file", () => {
    const migrationFiles = readdirSync(migrationDirectory).filter(file => file.endsWith(".cjs"));
    expect(migrationFiles.length).toBeGreaterThan(0);

    for (const file of migrationFiles) {
      expect(migrationCheckCommand, `db:migrate:check is missing migrations/${file}`)
        .toContain(`migrations/${file}`);
    }
  });
});
