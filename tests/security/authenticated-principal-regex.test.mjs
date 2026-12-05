import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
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
assert.match(source, /verifyToken\(match\[1\]!\)/, "Only the captured token must reach verifyToken");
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


test("Bearer middleware passes only the extracted token to the verifier", () => {
  const moduleUrl = new URL("../../src/core/authenticated-principal.ts", import.meta.url).href;
  const script = String.raw`
    import assert from "node:assert/strict";
    const { createBearerAuthMiddleware } = await import(process.argv[1]);
    const expectedPrincipal = Object.freeze({ subject: "user-1", tenantId: "tenant-1" });
    const seenTokens = [];
    let nextCalls = 0;
    let statusCode;
    let responseBody;
    const response = {
      locals: {},
      status(code) { statusCode = code; return this; },
      json(body) { responseBody = body; return this; },
    };
    const middleware = createBearerAuthMiddleware((token) => {
      seenTokens.push(token);
      return expectedPrincipal;
    });
    middleware(
      { header(name) { assert.equal(name, "authorization"); return "bEaReR   abc.def_123-~+/=="; } },
      response,
      () => { nextCalls += 1; },
    );
    assert.deepEqual(seenTokens, ["abc.def_123-~+/=="]);
    assert.equal(nextCalls, 1);
    assert.equal(response.locals.authenticatedPrincipal, expectedPrincipal);
    assert.equal(statusCode, undefined);
    assert.equal(responseBody, undefined);

    let rejectedVerifierCalls = 0;
    let rejectedNextCalls = 0;
    const rejectedResponse = {
      locals: {},
      status(code) { statusCode = code; return this; },
      json(body) { responseBody = body; return this; },
    };
    createBearerAuthMiddleware(() => { rejectedVerifierCalls += 1; throw new Error("invalid token"); })(
      { header() { return "Bearer invalid-token"; } },
      rejectedResponse,
      () => { rejectedNextCalls += 1; },
    );
    assert.equal(rejectedVerifierCalls, 1);
    assert.equal(rejectedNextCalls, 0);
    assert.equal(statusCode, 401);
    assert.deepEqual(responseBody, { error: "unauthorized" });

    let malformedVerifierCalls = 0;
    let malformedStatus;
    const malformedResponse = {
      locals: {},
      status(code) { malformedStatus = code; return this; },
      json() { return this; },
    };
    createBearerAuthMiddleware(() => { malformedVerifierCalls += 1; return expectedPrincipal; })(
      { header() { return "Bearer abc def"; } },
      malformedResponse,
      () => { throw new Error("next must not run"); },
    );
    assert.equal(malformedVerifierCalls, 0);
    assert.equal(malformedStatus, 401);

    let missingVerifierCalls = 0;
    let missingStatus;
    const missingResponse = {
      locals: {},
      status(code) { missingStatus = code; return this; },
      json() { return this; },
    };
    createBearerAuthMiddleware(() => { missingVerifierCalls += 1; return expectedPrincipal; })(
      { header() { return undefined; } },
      missingResponse,
      () => { throw new Error("next must not run"); },
    );
    assert.equal(missingVerifierCalls, 0);
    assert.equal(missingStatus, 401);
  `;
  const result = spawnSync(process.execPath, [
    "--experimental-strip-types",
    "--input-type=module",
    "-e",
    script,
    moduleUrl,
  ], { encoding: "utf8" });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
