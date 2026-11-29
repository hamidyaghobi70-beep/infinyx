import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../../src/core/authenticated-principal.ts", import.meta.url), "utf8");

function regexFromSourceLine(line, marker) {
  const markerIndex = line.indexOf(marker);
  assert.notEqual(markerIndex, -1, `Expected regex marker ${marker}`);
  const start = line.indexOf("/", markerIndex + marker.length);
  const end = line.indexOf("/", start + 1);
  assert.ok(start >= 0 && end > start, "Expected a complete regex literal");
  return new RegExp(line.slice(start + 1, end));
}

const bearerLine = source.split("\n").find((line) => line.includes("header?.match("));
const controlLine = source.split("\n").find((line) => line.startsWith("function validClaim("));
assert.ok(bearerLine, "Bearer authorization validation must exist");
assert.match(bearerLine, /verifyToken\(match\[1\]!\)/, "Only the captured token must reach verifyToken");
assert.ok(controlLine, "Claim validation must exist");

const bearerPattern = regexFromSourceLine(bearerLine, "header?.match(");
const controlPattern = regexFromSourceLine(controlLine, "&& !");

test("Bearer credentials follow the RFC 6750 b64token grammar", () => {
  for (const value of [
    "Bearer abc",
    "bearer abc",
    "bEaReR abc",
    "Bearer  abc",
    "Bearer   abc.def_123-~+/==",
    "Bearer abc=",
  ]) {
    const match = bearerPattern.exec(value);
    assert.ok(match, `Expected valid Bearer credentials: ${JSON.stringify(value)}`);
    assert.equal(match[1], value.slice(value.indexOf(" ") + (value.slice(value.indexOf(" ")).match(/^ +/)?.[0].length ?? 0)));
  }

  for (const value of [
    "Bearer ",
    "Bearer  ",
    "Bearer\tabc",
    "Bearer\nabc",
    "Bearer abc def",
    "Bearer abc\tdef",
    "Bearer abc\ndef",
    "Bearer abc\n",
    "Bearer abc\r\n",
    "Bearer abc ",
    "Bearer abc:def",
    "Bearer abc!def",
    "Bearer abc=def",
    "Bearer =abc",
    "Bearer abc==def",
    "Bearer abc\u0000def",
    "Bearer abc\u0080def",
    "Basic abc",
    "Bearer abc\u0000",
    "Bearer abc\u0080",
  ]) {
    assert.equal(bearerPattern.test(value), false, JSON.stringify(value));
  }
});

test("claim control-character pattern rejects C0, DEL and C1 controls", () => {
  for (const codePoint of [0x00, 0x01, 0x1f, 0x7f, 0x80, 0x9f]) {
    assert.equal(controlPattern.test(String.fromCodePoint(codePoint)), true, codePoint.toString(16));
  }
  for (const value of ["alice", "tenant-123", "name with spaces", "é"]) {
    assert.equal(controlPattern.test(value), false, value);
  }
});
