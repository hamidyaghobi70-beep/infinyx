import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  normalizeProductImage,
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
