import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  normalizeProductImage,
  readSupportedSourceWebpDimensions,
  type ImageCodec,
  type ImageCodecPipeline
} from "../../src/rinovyx/images/product-image-engine.js";

const sharpCodec: ImageCodec = ((input, options) =>
  sharp(input, options) as unknown as ImageCodecPipeline
) as ImageCodec;

describe("RINOVYX image engine — native sharp integration", () => {
  it("normalizes a real transparent PNG and preserves its alpha channel", async () => {
    const source = await sharp({
      create: {
        width: 96,
        height: 48,
        channels: 4,
        background: { r: 240, g: 80, b: 20, alpha: 0.35 }
      }
    }).png().toBuffer();

    const normalized = await normalizeProductImage(source, sharpCodec);
    const metadata = await sharp(normalized.bytes).metadata();

    expect(normalized.contentType).toBe("image/webp");
    expect(metadata.format).toBe("webp");
    expect(metadata.width).toBe(96);
    expect(metadata.height).toBe(48);
    expect(metadata.hasAlpha).toBe(true);
    expect(normalized.sha256).toBeTruthy();
    expect(normalized.byteSize).toBe(normalized.bytes.length);
  });

  it("applies EXIF orientation and strips source metadata during canonical encoding", async () => {
    const source = await sharp({
      create: {
        width: 40,
        height: 20,
        channels: 3,
        background: { r: 30, g: 90, b: 160 }
      }
    }).jpeg().withMetadata({ orientation: 6 }).toBuffer();

    const sourceMetadata = await sharp(source).metadata();
    expect(sourceMetadata.orientation).toBe(6);

    const normalized = await normalizeProductImage(source, sharpCodec);
    const outputMetadata = await sharp(normalized.bytes).metadata();

    expect(outputMetadata.format).toBe("webp");
    expect(outputMetadata.width).toBe(20);
    expect(outputMetadata.height).toBe(40);
    expect(outputMetadata.orientation).toBeUndefined();
    expect(outputMetadata.exif).toBeUndefined();
    expect(outputMetadata.xmp).toBeUndefined();
  });

  it("accepts each supported source format and emits bounded canonical WebP", async () => {
    const formats = ["jpeg", "png", "webp"] as const;
    for (const format of formats) {
      const source = await sharp({
        create: {
          width: 120,
          height: 80,
          channels: 3,
          background: { r: 12, g: 90, b: 210 }
        }
      })[format]().toBuffer();

      const normalized = await normalizeProductImage(source, sharpCodec);
      const output = await sharp(normalized.bytes).metadata();
      expect(output.format).toBe("webp");
      expect(output.width).toBe(120);
      expect(output.height).toBe(80);
      expect(normalized.byteSize).toBeLessThanOrEqual(5 * 1024 * 1024);
    }
  });

  it("accepts a real metadata-bearing WebP source and strips metadata from canonical output", async () => {
    const source = await sharp({
      create: {
        width: 64,
        height: 48,
        channels: 3,
        background: { r: 45, g: 100, b: 175 }
      }
    }).webp().withMetadata({ orientation: 1 }).toBuffer();

    const sourceMetadata = await sharp(source).metadata();
    expect(sourceMetadata.format).toBe("webp");
    expect(sourceMetadata.exif ?? sourceMetadata.icc).toBeTruthy();
    expect(readSupportedSourceWebpDimensions(source)).toEqual({ width: 64, height: 48 });

    const normalized = await normalizeProductImage(source, sharpCodec);
    const outputMetadata = await sharp(normalized.bytes).metadata();
    expect(outputMetadata.format).toBe("webp");
    expect(outputMetadata.exif).toBeUndefined();
    expect(outputMetadata.icc).toBeUndefined();
    expect(outputMetadata.xmp).toBeUndefined();
  });

  it("rejects a native-decoded image exceeding the 40-megapixel ceiling", async () => {
    const oversized = await sharp({
      create: {
        width: 7_000,
        height: 7_000,
        channels: 3,
        background: { r: 4, g: 8, b: 12 }
      }
    }).png().toBuffer();

    expect(oversized.length).toBeLessThan(5 * 1024 * 1024);
    await expect(normalizeProductImage(oversized, sharpCodec))
      .rejects.toMatchObject({ reason: "pixel_limit_exceeded" });
  });

  it("fails closed for truncated image data using the native decoder", async () => {
    const valid = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 3,
        background: { r: 1, g: 2, b: 3 }
      }
    }).png().toBuffer();

    await expect(normalizeProductImage(valid.subarray(0, 24), sharpCodec))
      .rejects.toMatchObject({ reason: "decode_failed" });
  });
});
