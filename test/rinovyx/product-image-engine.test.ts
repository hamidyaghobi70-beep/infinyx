import { describe, expect, it, vi } from "vitest";
import {
  normalizeProductImage,
  readSupportedSourceWebpDimensions,
  isStructurallyValidCanonicalWebp,
  ProductImageProcessingBusyError,
  ProductImageRejectedError,
  type DecodedImageMetadata,
  type ImageCodec,
  type ImageCodecPipeline
} from "../../src/rinovyx/images/product-image-engine.js";

function canonicalWebp(width = 800, height = 600): Buffer {
  const bytes = Buffer.alloc(26);
  const encodedWidth = width - 1;
  const encodedHeight = height - 1;
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(18, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8L", 12, "ascii");
  bytes.writeUInt32LE(5, 16);
  bytes[20] = 0x2f;
  bytes[21] = encodedWidth & 0xff;
  bytes[22] = ((encodedWidth >> 8) & 0x3f) | ((encodedHeight & 0x03) << 6);
  bytes[23] = (encodedHeight >> 2) & 0xff;
  bytes[24] = (encodedHeight >> 10) & 0x0f;
  return bytes;
}

function codecFor(metadataQueue: DecodedImageMetadata[], output = canonicalWebp(
  metadataQueue[1]?.width ?? 800,
  metadataQueue[1]?.height ?? 600
)) {
  const calls: Array<{ method: string; args?: unknown }> = [];
  const pipeline: ImageCodecPipeline = {
    metadata: vi.fn(async () => { calls.push({ method: "metadata" }); return metadataQueue.shift() ?? { format: "webp", width: 800, height: 600 }; }),
    timeout: vi.fn((args) => { calls.push({ method: "timeout", args }); return pipeline; }),
    rotate: vi.fn(() => { calls.push({ method: "rotate" }); return pipeline; }),
    resize: vi.fn((args) => { calls.push({ method: "resize", args }); return pipeline; }),
    webp: vi.fn((args) => { calls.push({ method: "webp", args }); return pipeline; }),
    toBuffer: vi.fn(async () => output)
  };
  const codec = vi.fn((_input: Buffer, _options: Parameters<ImageCodec>[1]) => pipeline) as ImageCodec;
  return { codec, pipeline, calls };
}

describe("RINOVYX canonical product image engine", () => {
  it("accepts valid metadata-bearing WebP sources while rejecting animation and malformed chunks", () => {
    const chunk = (type: string, payload: Buffer): Buffer => {
      const header = Buffer.alloc(8);
      header.write(type, 0, "ascii");
      header.writeUInt32LE(payload.length, 4);
      return Buffer.concat([header, payload, payload.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
    };
    const extended = Buffer.alloc(10);
    extended[0] = 0x2c;
    extended.writeUIntLE(799, 4, 3);
    extended.writeUIntLE(599, 7, 3);
    const lossless = canonicalWebp().subarray(20, 25);
    const body = Buffer.concat([
      Buffer.from("WEBP", "ascii"),
      chunk("VP8X", extended),
      chunk("ICCP", Buffer.from([1])),
      chunk("VP8L", lossless),
      chunk("EXIF", Buffer.from([2])),
      chunk("XMP ", Buffer.from([3]))
    ]);
    const source = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), body]);
    source.writeUInt32LE(source.length - 8, 4);

    expect(readSupportedSourceWebpDimensions(source)).toEqual({ width: 800, height: 600 });
    expect(isStructurallyValidCanonicalWebp(source)).toBe(false);

    const animated = Buffer.from(source);
    animated[20] = 0x2e;
    expect(readSupportedSourceWebpDimensions(animated)).toBeNull();

    const malformed = Buffer.from(source);
    malformed.writeUInt32LE(0xffff, 16);
    expect(readSupportedSourceWebpDimensions(malformed)).toBeNull();
  });

  it("validates VP8X reserved bytes and lossy/lossless alpha chunk consistency", () => {
    const chunk = (type: string, payload: Buffer): Buffer => {
      const header = Buffer.alloc(8);
      header.write(type, 0, "ascii");
      header.writeUInt32LE(payload.length, 4);
      return Buffer.concat([header, payload, payload.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
    };
    const source = (flags: number, imageChunk: Buffer, alphaChunk?: Buffer, reservedByte = 0): Buffer => {
      const extended = Buffer.alloc(10);
      extended[0] = flags;
      extended[1] = reservedByte;
      extended.writeUIntLE(799, 4, 3);
      extended.writeUIntLE(599, 7, 3);
      const body = Buffer.concat([
        Buffer.from("WEBP", "ascii"),
        chunk("VP8X", extended),
        ...(alphaChunk ? [alphaChunk] : []),
        imageChunk
      ]);
      const result = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), body]);
      result.writeUInt32LE(result.length - 8, 4);
      return result;
    };
    const vp8Payload = Buffer.alloc(10);
    vp8Payload[0] = 0x10; // VP8 keyframe with show_frame set.
    vp8Payload.write("9d012a", 3, "hex");
    vp8Payload.writeUInt16LE(800, 6);
    vp8Payload.writeUInt16LE(600, 8);
    const vp8 = chunk("VP8 ", vp8Payload);
    const vp8lPayload = canonicalWebp().subarray(20, 25);
    const vp8l = chunk("VP8L", vp8lPayload);
    const alphaVp8lPayload = Buffer.from(vp8lPayload);
    alphaVp8lPayload[4] = alphaVp8lPayload[4]! | 0x10;
    const alphaVp8l = chunk("VP8L", alphaVp8lPayload);
    const alph = chunk("ALPH", Buffer.from([0, 0]));
    const compressedAlph = chunk("ALPH", Buffer.from([0x01, 0]));

    expect(readSupportedSourceWebpDimensions(source(0, vp8l))).toEqual({ width: 800, height: 600 });
    expect(readSupportedSourceWebpDimensions(source(0x10, alphaVp8l))).toEqual({ width: 800, height: 600 });
    expect(readSupportedSourceWebpDimensions(source(0x10, vp8, alph))).toEqual({ width: 800, height: 600 });
    expect(readSupportedSourceWebpDimensions(source(0x10, vp8, compressedAlph))).toEqual({ width: 800, height: 600 });
    expect(readSupportedSourceWebpDimensions(source(0x10, vp8l))).toBeNull();
    expect(readSupportedSourceWebpDimensions(source(0, alphaVp8l))).toBeNull();
    expect(readSupportedSourceWebpDimensions(source(0, vp8, alph))).toBeNull();
    expect(readSupportedSourceWebpDimensions(source(0x10, vp8))).toBeNull();
    const interFrame = Buffer.from(vp8);
    interFrame[8] = 0x11;
    expect(readSupportedSourceWebpDimensions(source(0, interFrame))).toBeNull();
    const hiddenKeyFrame = Buffer.from(vp8);
    hiddenKeyFrame[8] = 0;
    expect(readSupportedSourceWebpDimensions(source(0, hiddenKeyFrame))).toBeNull();
    const reservedVp8Profile = Buffer.from(vp8);
    reservedVp8Profile[8] = 0x18; // show_frame plus reserved profile version 4.
    expect(readSupportedSourceWebpDimensions(source(0, reservedVp8Profile))).toBeNull();
    const oversizedFirstPartition = Buffer.from(vp8);
    oversizedFirstPartition[9] = 0xff;
    oversizedFirstPartition[10] = 0xff;
    expect(readSupportedSourceWebpDimensions(source(0, oversizedFirstPartition))).toBeNull();
    expect(readSupportedSourceWebpDimensions(source(0x10, vp8l, alph))).toBeNull();
    expect(readSupportedSourceWebpDimensions(source(0, vp8l, undefined, 1))).toBeNull();

    const invalidLosslessVersion = source(0, vp8l);
    invalidLosslessVersion[42] = 0x20;
    expect(readSupportedSourceWebpDimensions(invalidLosslessVersion)).toBeNull();
    expect(readSupportedSourceWebpDimensions(source(0x10, vp8, chunk("ALPH", Buffer.from([0xc0, 0]))))).toBeNull();
    expect(readSupportedSourceWebpDimensions(source(0x10, vp8, chunk("ALPH", Buffer.from([0x02, 0]))))).toBeNull();
    expect(readSupportedSourceWebpDimensions(source(0x10, vp8, chunk("ALPH", Buffer.from([0x03, 0]))))).toBeNull();
    expect(readSupportedSourceWebpDimensions(source(0x10, vp8, chunk("ALPH", Buffer.alloc(0))))).toBeNull();
    expect(isStructurallyValidCanonicalWebp(source(0x10, vp8, alph))).toBe(true);
    expect(isStructurallyValidCanonicalWebp(source(0x10, vp8, compressedAlph))).toBe(true);
    expect(isStructurallyValidCanonicalWebp(source(0x10, vp8, chunk("ALPH", Buffer.from([0x02, 0]))))).toBe(false);

    const mismatchedCanvas = source(0, vp8l);
    mismatchedCanvas[24] = 0;
    expect(readSupportedSourceWebpDimensions(mismatchedCanvas)).toBeNull();
    const mismatchedBitstream = source(0, vp8l);
    mismatchedBitstream[39] = mismatchedBitstream[39]! ^ 1;
    expect(readSupportedSourceWebpDimensions(mismatchedBitstream)).toBeNull();

    const alphaFlagMismatch = source(0, alphaVp8l);
    expect(readSupportedSourceWebpDimensions(alphaFlagMismatch)).toBeNull();

    const outOfOrderBody = Buffer.concat([
      Buffer.from("WEBP", "ascii"),
      chunk("VP8X", Buffer.from([0x30, 0, 0, 0, 0x1f, 0x03, 0, 0x57, 0x02, 0])),
      alph,
      chunk("ICCP", Buffer.from([1])),
      vp8
    ]);
    const outOfOrder = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), outOfOrderBody]);
    outOfOrder.writeUInt32LE(outOfOrder.length - 8, 4);
    expect(readSupportedSourceWebpDimensions(outOfOrder)).toBeNull();

    const canonicalExtended = source(0, vp8l);
    expect(isStructurallyValidCanonicalWebp(canonicalExtended)).toBe(true);
    const canonicalDimensionMismatch = source(0, vp8l);
    canonicalDimensionMismatch[24] = 0;
    expect(isStructurallyValidCanonicalWebp(canonicalDimensionMismatch)).toBe(false);
    const canonicalAlphaMismatch = source(0, alphaVp8l);
    expect(isStructurallyValidCanonicalWebp(canonicalAlphaMismatch)).toBe(false);
    const canonicalAlpha = source(0x10, alphaVp8l);
    expect(isStructurallyValidCanonicalWebp(canonicalAlpha)).toBe(true);
    const canonicalLossy = source(0, vp8);
    expect(isStructurallyValidCanonicalWebp(canonicalLossy)).toBe(true);
    canonicalLossy[38] = 0x11;
    expect(isStructurallyValidCanonicalWebp(canonicalLossy)).toBe(false);
    const canonicalReservedProfile = source(0, vp8);
    canonicalReservedProfile[38] = 0x18;
    expect(isStructurallyValidCanonicalWebp(canonicalReservedProfile)).toBe(false);
    const canonicalOversizedPartition = source(0, vp8);
    canonicalOversizedPartition[39] = 0xff;
    canonicalOversizedPartition[40] = 0xff;
    expect(isStructurallyValidCanonicalWebp(canonicalOversizedPartition)).toBe(false);
  });

  it("decodes, rotates, bounds and re-encodes a JPEG as canonical WebP", async () => {
    const { codec, pipeline, calls } = codecFor([
      { format: "jpeg", width: 4_000, height: 3_000, pages: 1 },
      { format: "webp", width: 2_048, height: 1_536, pages: 1 }
    ]);
    const result = await normalizeProductImage(Buffer.from("jpeg-input"), codec);

    expect(result.contentType).toBe("image/webp");
    expect(result.extension).toBe("webp");
    expect(result.width).toBe(2_048);
    expect(result.height).toBe(1_536);
    expect(result.byteSize).toBe(result.bytes.length);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(calls.map((call) => call.method)).toEqual(["timeout", "metadata", "rotate", "resize", "webp", "timeout", "metadata"]);
    expect(calls[0]?.args).toEqual({ seconds: 15 });
    expect(calls[5]?.args).toEqual({ seconds: 15 });
    expect(pipeline.toBuffer).toHaveBeenCalledOnce();
    expect(codec).toHaveBeenCalledWith(expect.any(Buffer), expect.objectContaining({
      failOn: "warning",
      limitInputPixels: 40_000_000,
      animated: true
    }));
  });

  it("rejects empty and oversized source buffers before invoking the decoder", async () => {
    const { codec } = codecFor([]);
    await expect(normalizeProductImage(Buffer.alloc(0), codec)).rejects.toMatchObject({
      reason: "empty_input"
    });
    await expect(normalizeProductImage(Buffer.alloc(5 * 1024 * 1024 + 1), codec)).rejects.toMatchObject({
      reason: "input_too_large"
    });
    expect(codec).not.toHaveBeenCalled();
  });

  it("rejects unsupported decoded formats even when the upload extension might look valid", async () => {
    const { codec } = codecFor([{ format: "svg", width: 10, height: 10 }]);
    await expect(normalizeProductImage(Buffer.from("payload"), codec)).rejects.toMatchObject({
      reason: "unsupported_format"
    });
  });

  it("rejects pixel bombs and malformed dimensions", async () => {
    const pixelBomb = codecFor([{ format: "png", width: 10_000, height: 10_000 }]);
    await expect(normalizeProductImage(Buffer.from("payload"), pixelBomb.codec)).rejects.toMatchObject({
      reason: "pixel_limit_exceeded"
    });

    const malformed = codecFor([{ format: "png", width: 0, height: 10 }]);
    await expect(normalizeProductImage(Buffer.from("payload"), malformed.codec)).rejects.toMatchObject({
      reason: "invalid_dimensions"
    });
  });

  it("rejects animated and multi-page image inputs", async () => {
    const animated = codecFor([{ format: "webp", width: 100, height: 100, pages: 3, isAnimated: true }]);
    await expect(normalizeProductImage(Buffer.from("payload"), animated.codec)).rejects.toMatchObject({
      reason: "animated_image"
    });
  });

  it("classifies decoder-native timeouts distinctly", async () => {
    const { codec, pipeline } = codecFor([
      { format: "jpeg", width: 100, height: 100 }
    ]);
    vi.mocked(pipeline.toBuffer).mockRejectedValueOnce(new Error("Vips operation timeout"));
    await expect(normalizeProductImage(Buffer.from("payload"), codec)).rejects.toMatchObject({
      reason: "native_decoder_timeout"
    });
  });


  it("classifies metadata parsing timeouts distinctly", async () => {
    const { codec, pipeline } = codecFor([]);
    vi.mocked(pipeline.metadata).mockRejectedValueOnce(new Error("Vips metadata timeout"));
    await expect(normalizeProductImage(Buffer.from("payload"), codec)).rejects.toMatchObject({
      reason: "native_decoder_timeout"
    });
  });

  it("rejects canonical outputs above the storage ceiling", async () => {
    const hugeOutput = Buffer.alloc(5 * 1024 * 1024 + 1);
    const { codec } = codecFor([{ format: "png", width: 100, height: 100 }], hugeOutput);
    await expect(normalizeProductImage(Buffer.from("payload"), codec)).rejects.toMatchObject({
      reason: "output_too_large"
    });
  });

  it("rejects a WebP encoder result that violates the canonical output dimensions", async () => {
    const { codec } = codecFor([
      { format: "png", width: 5_000, height: 5_000 },
      { format: "webp", width: 4_096, height: 2_048 }
    ]);
    await expect(normalizeProductImage(Buffer.from("payload"), codec)).rejects.toMatchObject({
      reason: "decode_failed"
    });
  });

  it("rejects non-canonical trailing and duplicate image chunks", async () => {
    const trailing = Buffer.concat([canonicalWebp(), Buffer.from("JUNK\0\0\0\0", "binary")]);
    trailing.writeUInt32LE(trailing.length - 8, 4);
    const trailingCodec = codecFor([
      { format: "png", width: 100, height: 100 },
      { format: "webp", width: 100, height: 100 }
    ], trailing);
    await expect(normalizeProductImage(Buffer.from("payload"), trailingCodec.codec)).rejects.toMatchObject({
      reason: "decode_failed"
    });

    const duplicate = Buffer.concat([canonicalWebp(), Buffer.from("VP8L\x05\0\0\0/\0\0\0\0\0", "binary")]);
    duplicate.writeUInt32LE(duplicate.length - 8, 4);
    const duplicateCodec = codecFor([
      { format: "png", width: 100, height: 100 },
      { format: "webp", width: 100, height: 100 }
    ], duplicate);
    await expect(normalizeProductImage(Buffer.from("payload"), duplicateCodec.codec)).rejects.toMatchObject({
      reason: "decode_failed"
    });
  });

  it("rejects a WebP bitstream whose encoded dimensions disagree with decoder metadata", async () => {
    const mismatched = codecFor([
      { format: "png", width: 100, height: 100 },
      { format: "webp", width: 101, height: 100 }
    ], canonicalWebp(100, 100));
    await expect(normalizeProductImage(Buffer.from("payload"), mismatched.codec)).rejects.toMatchObject({
      reason: "decode_failed"
    });
  });

  it("rejects non-zero RIFF padding bytes", async () => {
    const invalidPadding = canonicalWebp();
    invalidPadding[25] = 0xff;
    const malformed = codecFor([
      { format: "png", width: 800, height: 600 },
      { format: "webp", width: 800, height: 600 }
    ], invalidPadding);
    await expect(normalizeProductImage(Buffer.from("payload"), malformed.codec)).rejects.toMatchObject({
      reason: "decode_failed"
    });
  });

  it("rejects malformed RIFF chunk lengths and animated WebP flags", async () => {
    const malformedLength = canonicalWebp();
    malformedLength.writeUInt32LE(0xffff, 16);
    const malformed = codecFor([
      { format: "png", width: 100, height: 100 },
      { format: "webp", width: 100, height: 100 }
    ], malformedLength);
    await expect(normalizeProductImage(Buffer.from("payload"), malformed.codec)).rejects.toMatchObject({
      reason: "decode_failed"
    });

    const animated = Buffer.alloc(44);
    animated.write("RIFF", 0, "ascii");
    animated.writeUInt32LE(36, 4);
    animated.write("WEBP", 8, "ascii");
    animated.write("VP8X", 12, "ascii");
    animated.writeUInt32LE(10, 16);
    animated[20] = 0x02;
    animated.write("VP8L", 30, "ascii");
    animated.writeUInt32LE(5, 34);
    animated[38] = 0x2f;
    const animatedCodec = codecFor([
      { format: "png", width: 100, height: 100 },
      { format: "webp", width: 100, height: 100 }
    ], animated);
    await expect(normalizeProductImage(Buffer.from("payload"), animatedCodec.codec)).rejects.toMatchObject({
      reason: "decode_failed"
    });
  });

  it("rejects a canonical output that reports animation even when its page count is one", async () => {
    const { codec } = codecFor([
      { format: "png", width: 100, height: 100, pages: 1 },
      { format: "webp", width: 100, height: 100, pages: 1, isAnimated: true }
    ]);
    await expect(normalizeProductImage(Buffer.from("payload"), codec)).rejects.toMatchObject({
      reason: "decode_failed"
    });
  });

  it("bounds concurrent native decodes and releases capacity after completion", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });

    const delayedCodec = (): ImageCodec => {
      let factoryCalls = 0;
      const codec = vi.fn((_input: Buffer, _options: Parameters<ImageCodec>[1]) => {
        factoryCalls += 1;
        const isSourceDecode = factoryCalls === 1;
        const pipeline: ImageCodecPipeline = {
          metadata: vi.fn(async () => {
            if (isSourceDecode) {
              await gate;
              return { format: "png", width: 10, height: 10 };
            }
            return { format: "webp", width: 800, height: 600 };
          }),
          timeout: vi.fn(() => pipeline),
          rotate: vi.fn(() => pipeline),
          resize: vi.fn(() => pipeline),
          webp: vi.fn(() => pipeline),
          toBuffer: vi.fn(async () => canonicalWebp())
        };
        return pipeline;
      }) as ImageCodec;
      return codec;
    };

    const firstWork = normalizeProductImage(Buffer.from("first"), delayedCodec());
    const secondWork = normalizeProductImage(Buffer.from("second"), delayedCodec());
    await expect(normalizeProductImage(Buffer.from("third"), codecFor([]).codec))
      .rejects.toBeInstanceOf(ProductImageProcessingBusyError);

    release();
    await expect(Promise.all([firstWork, secondWork])).resolves.toHaveLength(2);
    await expect(normalizeProductImage(Buffer.from("after-release"), codecFor([
      { format: "png", width: 10, height: 10 }
    ]).codec)).resolves.toMatchObject({ contentType: "image/webp" });
  });

  it("fails closed when the decoder reports corrupt content", async () => {
    const codec = vi.fn(() => {
      throw new Error("corrupt input");
    }) as unknown as ImageCodec;
    await expect(normalizeProductImage(Buffer.from("payload"), codec)).rejects.toBeInstanceOf(
      ProductImageRejectedError
    );
  });
});
