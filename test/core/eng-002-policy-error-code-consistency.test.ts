import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

async function collectTextFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return collectTextFiles(path);
    if (entry.isFile() && /\.(?:ts|md)$/.test(entry.name)) return [path];
    return [];
  }));
  return nested.flat();
}

describe("ENG-002 Case 57 policy drain error-code consistency", () => {
  it("uses the normative policy drain timeout spelling and keeps shutdown failure distinct", async () => {
    const root = process.cwd();
    const files = [
      ...(await collectTextFiles(join(root, "src"))),
      ...(await collectTextFiles(join(root, "test"))),
      ...(await collectTextFiles(join(root, "docs")))
    ];
    const contents = await Promise.all(files.map((file) => readFile(file, "utf8")));
    const corpus = contents.join("\n");
    expect(corpus).toContain('"POLICY_EVALUATION_DRAIN_TIMEOUT"');
    expect(corpus).toContain('"POLICY_SHUTDOWN_FAILED"');
    expect(corpus).toMatch(/POLICY_EVALUATION_DRAIN_TIMEOUT/);
    expect(corpus).toMatch(/POLICY_SHUTDOWN_FAILED/);
    const variants = corpus.match(/POLICY_EVALUATION_DRAIN_[A-Z_]+/g) ?? [];
    expect(new Set(variants)).toEqual(new Set(["POLICY_EVALUATION_DRAIN_TIMEOUT"]));
    expect(corpus).not.toContain("POLICY_EVALUATOR_DRAIN_TIMEOUT");
    expect(corpus).not.toContain("POLICY_EVALUATION_TIMEOUT");
  });
});
