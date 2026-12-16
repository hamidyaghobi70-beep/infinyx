import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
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
