import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { fork, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  normalizeProductImage,
  ProductImageProcessingBusyError,
  ProductImageRejectedError
} from "../../dist/rinovyx/images/product-image-engine.js";

async function sourceImage() {
  return sharp({
    create: {
      width: 128,
      height: 96,
      channels: 4,
      background: { r: 30, g: 120, b: 210, alpha: 0.6 }
    }
  }).png().toBuffer();
}

test("isolated runtime exposes the same Sharp decode and WebP encoder as the parent", async () => {
  const input = await sourceImage();
  const workerEnvironment = Object.fromEntries(
    [
      "PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME",
      "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LD_LIBRARY_PATH",
      "DYLD_LIBRARY_PATH", "NODE_ENV"
    ]
      .filter(key => process.env[key])
      .map(key => [key, process.env[key]])
  );
  workerEnvironment.VIPS_CONCURRENCY = "1";
  const script = [
    "const sharp = require('sharp');",
    "const input = Buffer.from(process.argv[1], 'base64');",
    "sharp(input, { failOn: 'warning', limitInputPixels: 40000000, animated: true, sequentialRead: true })",
    "  .timeout({ seconds: 15 }).metadata()",
    "  .then(() => sharp(input).rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })",
    "    .webp({ quality: 84, effort: 5, smartSubsample: true }).toBuffer())",
    "  .then(output => sharp(output, { failOn: 'warning', limitInputPixels: 40000000, animated: true, sequentialRead: true }).metadata())",
    "  .then(metadata => process.stdout.write(JSON.stringify(metadata)))",
    "  .catch(error => { console.error(error?.stack ?? String(error)); process.exitCode = 1; });"
  ].join("\\n");
  const child = spawnSync(process.execPath, ["-e", script, input.toString("base64")], {
    cwd: process.cwd(),
    env: workerEnvironment,
    encoding: "utf8",
    timeout: 20_000
  });
  assert.equal(child.status, 0, `isolated Sharp diagnostic failed (status=${child.status}, signal=${child.signal}): ${child.stderr}`);
  const metadata = JSON.parse(child.stdout);
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, 128);
  assert.equal(metadata.height, 96);
});

test("production image path runs Sharp in a disposable child process and returns canonical WebP", async () => {
  const result = await normalizeProductImage(await sourceImage());
  const metadata = await sharp(result.bytes).metadata();

  assert.equal(result.contentType, "image/webp");
  assert.equal(result.extension, "webp");
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, 128);
  assert.equal(metadata.height, 96);
  assert.equal(metadata.hasAlpha, true);
  assert.equal(result.byteSize, result.bytes.length);
  assert.match(result.sha256, /^[a-f0-9]{64}$/u);
});

test("production worker rejects malformed bytes and releases its process slot", async () => {
  await assert.rejects(
    normalizeProductImage(Buffer.from("not-an-image")),
    error => error instanceof ProductImageRejectedError && error.reason === "decode_failed"
  );

  const result = await normalizeProductImage(await sourceImage());
  assert.equal(result.contentType, "image/webp");
});

test("worker rejects malformed Base64 characters at the IPC boundary", {
  timeout: 5_000
}, async () => {
  const workerPath = fileURLToPath(new URL("../../dist/rinovyx/images/product-image-worker.js", import.meta.url));
  const workerEnvironment = Object.fromEntries(
    [
      "PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME",
      "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LD_LIBRARY_PATH",
      "DYLD_LIBRARY_PATH", "NODE_ENV"
    ]
      .filter(key => process.env[key])
      .map(key => [key, process.env[key]])
  );
  workerEnvironment.VIPS_CONCURRENCY = "1";
  const child = fork(workerPath, [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "advanced",
    env: workerEnvironment
  });
  try {
    const response = await new Promise((resolve, reject) => {
      child.once("message", resolve);
      child.once("error", reject);
      child.send({ inputBase64: "!!!!" }, error => {
        if (error) reject(error);
      });
    });
    assert.deepEqual(response, { ok: false, reason: "decode_failed" });
    const exited = new Promise((resolve, reject) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
      child.once("error", reject);
    });
    child.send({ acknowledge: true }, error => {
      if (error) child.kill("SIGKILL");
    });
    assert.deepEqual(await exited, { code: 0, signal: null });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
});

test("worker rejects valid-alphabet Base64 with non-canonical trailing bits", {
  timeout: 5_000
}, async () => {
  const workerPath = fileURLToPath(new URL("../../dist/rinovyx/images/product-image-worker.js", import.meta.url));
  const workerEnvironment = Object.fromEntries(
    [
      "PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME",
      "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LD_LIBRARY_PATH",
      "DYLD_LIBRARY_PATH", "NODE_ENV"
    ]
      .filter(key => process.env[key])
      .map(key => [key, process.env[key]])
  );
  workerEnvironment.VIPS_CONCURRENCY = "1";
  const child = fork(workerPath, [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "advanced",
    env: workerEnvironment
  });
  try {
    // "Zh==" decodes permissively to the same byte as canonical "Zg==".
    // Re-encoding must expose and reject the non-zero unused trailing bits.
    const response = await new Promise((resolve, reject) => {
      child.once("message", resolve);
      child.once("error", reject);
      child.send({ inputBase64: "Zh==" }, error => {
        if (error) reject(error);
      });
    });
    assert.deepEqual(response, { ok: false, reason: "decode_failed" });
    const exited = new Promise((resolve, reject) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
      child.once("error", reject);
    });
    child.send({ acknowledge: true }, error => {
      if (error) child.kill("SIGKILL");
    });
    assert.deepEqual(await exited, { code: 0, signal: null });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
});

test("worker rejects a canonical Base64 payload whose decoded bytes exceed the input limit", {
  timeout: 10_000
}, async () => {
  const workerPath = fileURLToPath(new URL("../../dist/rinovyx/images/product-image-worker.js", import.meta.url));
  const workerEnvironment = Object.fromEntries(
    [
      "PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME",
      "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LD_LIBRARY_PATH",
      "DYLD_LIBRARY_PATH", "NODE_ENV"
    ]
      .filter(key => process.env[key])
      .map(key => [key, process.env[key]])
  );
  workerEnvironment.VIPS_CONCURRENCY = "1";
  const child = fork(workerPath, [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "advanced",
    env: workerEnvironment
  });
  try {
    // This is canonical Base64 and sits exactly at the encoded-length ceiling,
    // but decodes to one byte more than the permitted 5 MiB input.
    const maxEncodedLength = Math.ceil((5 * 1024 * 1024) / 3) * 4;
    const response = await new Promise((resolve, reject) => {
      child.once("message", resolve);
      child.once("error", reject);
      child.send({ inputBase64: "A".repeat(maxEncodedLength) }, error => {
        if (error) reject(error);
      });
    });
    assert.deepEqual(response, { ok: false, reason: "input_too_large" });
    const exited = new Promise((resolve, reject) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
      child.once("error", reject);
    });
    child.send({ acknowledge: true }, error => {
      if (error) child.kill("SIGKILL");
    });
    assert.deepEqual(await exited, { code: 0, signal: null });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
});

test("worker exits if its parent disconnects after response delivery but before acknowledgement", {
  timeout: 5_000
}, async () => {
  const workerPath = fileURLToPath(new URL("../../dist/rinovyx/images/product-image-worker.js", import.meta.url));
  const workerEnvironment = Object.fromEntries(
    [
      "PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME",
      "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LD_LIBRARY_PATH",
      "DYLD_LIBRARY_PATH", "NODE_ENV"
    ]
      .filter(key => process.env[key])
      .map(key => [key, process.env[key]])
  );
  workerEnvironment.VIPS_CONCURRENCY = "1";
  const child = fork(workerPath, [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "advanced",
    env: workerEnvironment
  });
  try {
    const image = await sourceImage();
    const response = await new Promise((resolve, reject) => {
      child.once("message", resolve);
      child.once("error", reject);
      child.send({ inputBase64: image.toString("base64") }, error => {
        if (error) reject(error);
      });
    });
    assert.equal(response?.ok, true);
    const exited = new Promise((resolve, reject) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
      child.once("error", reject);
    });
    child.disconnect();
    assert.deepEqual(await exited, { code: 1, signal: null });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
});

test("production worker enforces the two-process admission limit", async () => {
  const source = await sourceImage();
  const first = normalizeProductImage(source);
  const second = normalizeProductImage(source);

  await assert.rejects(
    normalizeProductImage(source),
    error => error instanceof ProductImageProcessingBusyError
  );

  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(firstResult.contentType, "image/webp");
  assert.equal(secondResult.contentType, "image/webp");
});
