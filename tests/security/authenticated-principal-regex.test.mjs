import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(
  new URL("../../src/core/authenticated-principal.ts", import.meta.url),
  "utf8",
);

test("Bearer authorization parser rejects whitespace inside the token", () => {
  const match = source.match(/if \(!header \|\| (\/\^Bearer \[\^\\s\]\+\$\/)\.test\(header\)\)/);
  assert.ok(match, "expected strict Bearer token validation in auth middleware");
  const patternSource = match[1].slice(1, -1);
  const pattern = new RegExp(patternSource);

  assert.equal(pattern.test("Bearer valid-token"), true);
  assert.equal(pattern.test("Bearer token with-space"), false);
  assert.equal(pattern.test("Bearer "), false);
  assert.equal(pattern.test("Basic valid-token"), false);
});
