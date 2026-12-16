import { createRequire } from "node:module";
import { createHash } from "node:crypto";

export const RINOVYX_IMAGE_LIMITS = Object.freeze({
  maxConcurrentProcessing: 2,
  maxInputBytes: 5 * 1024 * 1024,
  maxOutputBytes: 5 * 1024 * 1024,
  maxInputPixels: 40_000_000,
  maxDimension: 10_000,
  maxOutputWidth: 2_048,
  maxOutputHeight: 2_048,
  processingTimeoutMs: 15_000
});

export type SupportedSourceFormat = "jpeg" | "png" | "webp";

export interface DecodedImageMetadata {
  readonly format?: string;
  readonly width?: number;
  readonly height?: number;
  readonly pages?: number;
  readonly pageHeight?: number;
  readonly isAnimated?: boolean;
}

export interface ImageCodecPipeline {
  metadata(): Promise<DecodedImageMetadata>;
  timeout(options: { seconds: number }): ImageCodecPipeline;
  rotate(): ImageCodecPipeline;
  resize(options: { width: number; height: number; fit: "inside"; withoutEnlargement: true }): ImageCodecPipeline;
  webp(options: { quality: number; effort: number; smartSubsample: boolean }): ImageCodecPipeline;
  toBuffer(): Promise<Buffer>;
}

export interface ImageCodec {
  (input: Buffer, options: {
    failOn: "warning";
    limitInputPixels: number;
    animated: true;
    sequentialRead: true;
  }): ImageCodecPipeline;
}

export interface CanonicalProductImage {
  readonly bytes: Buffer;
  readonly contentType: "image/webp";
  readonly extension: "webp";
  readonly width: number;
  readonly height: number;
  readonly byteSize: number;
  readonly sha256: string;
}

let activeImageProcessing = 0;

export class ProductImageProcessingBusyError extends Error {
  constructor() {
    super("RINOVYX image processing capacity is temporarily exhausted.");
    this.name = "ProductImageProcessingBusyError";
  }
}

export class ProductImageRejectedError extends Error {
  constructor(readonly reason:
    | "empty_input" | "input_too_large" | "unsupported_format"
    | "invalid_dimensions" | "pixel_limit_exceeded" | "animated_image"
    | "decode_failed" | "output_too_large" | "processing_timeout") {
    super(`Product image rejected: ${reason}`);
    this.name = "ProductImageRejectedError";
  }
}

function isSupportedFormat(format: string | undefined): format is SupportedSourceFormat {
  return format === "jpeg" || format === "png" || format === "webp";
}

function validDimensions(width: number | undefined, height: number | undefined): width is number {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) &&
    width! > 0 && height! > 0 &&
    width! <= RINOVYX_IMAGE_LIMITS.maxDimension &&
    height! <= RINOVYX_IMAGE_LIMITS.maxDimension &&
    width! * height! <= RINOVYX_IMAGE_LIMITS.maxInputPixels;
}


function rejectionForDecoderError(error: unknown): ProductImageRejectedError {
  if (error instanceof Error && /timeout/iu.test(error.message)) {
    return new ProductImageRejectedError("processing_timeout");
  }
  if (error instanceof Error && /(pixel limit|exceeds? (?:the )?pixel|too many pixels)/iu.test(error.message)) {
    return new ProductImageRejectedError("pixel_limit_exceeded");
  }
  return new ProductImageRejectedError("decode_failed");
}

function loadSharpCodec(): ImageCodec {
  const require = createRequire(import.meta.url);
  let sharp: unknown;
  try {
    sharp = require("sharp");
  } catch {
    throw new Error("RINOVYX_IMAGE_ENGINE_DEPENDENCY_MISSING: install the pinned sharp runtime package.");
  }
  if (typeof sharp !== "function") {
    throw new Error("RINOVYX_IMAGE_ENGINE_DEPENDENCY_INVALID: sharp did not expose a callable factory.");
  }
  return sharp as ImageCodec;
}

/**
 * Converts untrusted seller uploads into a single canonical WebP object.
 * The decoder is injected for deterministic tests; production defaults to sharp.
 */
async function normalizeProductImageWithCodec(
  input: Buffer,
  codec: ImageCodec
): Promise<CanonicalProductImage> {
  if (!Buffer.isBuffer(input) || input.length === 0) {
    throw new ProductImageRejectedError("empty_input");
  }
  if (input.length > RINOVYX_IMAGE_LIMITS.maxInputBytes) {
    throw new ProductImageRejectedError("input_too_large");
  }

  let pipeline: ImageCodecPipeline;
  let metadata: DecodedImageMetadata;
  try {
    pipeline = codec(input, {
      failOn: "warning",
      limitInputPixels: RINOVYX_IMAGE_LIMITS.maxInputPixels,
      animated: true,
      sequentialRead: true
    }).timeout({ seconds: RINOVYX_IMAGE_LIMITS.processingTimeoutMs / 1_000 });
    metadata = await pipeline.metadata();
  } catch (error) {
    throw rejectionForDecoderError(error);
  }

  if (!isSupportedFormat(metadata.format)) {
    throw new ProductImageRejectedError("unsupported_format");
  }
  if (!validDimensions(metadata.width, metadata.height)) {
    const pixels = (metadata.width ?? 0) * (metadata.height ?? 0);
    throw new ProductImageRejectedError(
      pixels > RINOVYX_IMAGE_LIMITS.maxInputPixels ? "pixel_limit_exceeded" : "invalid_dimensions"
    );
  }
  if ((metadata.pages ?? 1) !== 1 || metadata.isAnimated === true) {
    throw new ProductImageRejectedError("animated_image");
  }

  let output: Buffer;
  try {
    output = await pipeline
      .rotate()
      .resize({
        width: RINOVYX_IMAGE_LIMITS.maxOutputWidth,
        height: RINOVYX_IMAGE_LIMITS.maxOutputHeight,
        fit: "inside",
        withoutEnlargement: true
      })
      .webp({ quality: 84, effort: 5, smartSubsample: true })
      .toBuffer();
  } catch (error) {
    if (error instanceof ProductImageRejectedError) throw error;
    throw rejectionForDecoderError(error);
  }

  if (!Buffer.isBuffer(output) || output.length === 0) {
    throw new ProductImageRejectedError("decode_failed");
  }
  if (output.length > RINOVYX_IMAGE_LIMITS.maxOutputBytes) {
    throw new ProductImageRejectedError("output_too_large");
  }

  // Re-read the canonical output to bind persisted dimensions to the bytes actually stored.
  let outputMetadata: DecodedImageMetadata;
  try {
    outputMetadata = await codec(output, {
      failOn: "warning",
      limitInputPixels: RINOVYX_IMAGE_LIMITS.maxInputPixels,
      animated: true,
      sequentialRead: true
    }).timeout({ seconds: RINOVYX_IMAGE_LIMITS.processingTimeoutMs / 1_000 }).metadata();
  } catch (error) {
    throw rejectionForDecoderError(error);
  }
  if (outputMetadata.format !== "webp" ||
      !validDimensions(outputMetadata.width, outputMetadata.height) ||
      outputMetadata.width! > RINOVYX_IMAGE_LIMITS.maxOutputWidth ||
      outputMetadata.height! > RINOVYX_IMAGE_LIMITS.maxOutputHeight ||
      (outputMetadata.pages ?? 1) !== 1 || outputMetadata.isAnimated === true) {
    throw new ProductImageRejectedError("decode_failed");
  }

  return Object.freeze({
    bytes: output,
    contentType: "image/webp",
    extension: "webp",
    width: outputMetadata.width!,
    height: outputMetadata.height!,
    byteSize: output.length,
    sha256: createHash("sha256").update(output).digest("hex")
  });
}


/**
 * Bounds native decoder concurrency per application process. Image decoding can
 * temporarily expand a small upload into a large pixel buffer, so reject excess
 * work instead of allowing an unbounded queue to exhaust process memory.
 */
export async function normalizeProductImage(
  input: Buffer,
  codec?: ImageCodec
): Promise<CanonicalProductImage> {
  if (activeImageProcessing >= RINOVYX_IMAGE_LIMITS.maxConcurrentProcessing) {
    throw new ProductImageProcessingBusyError();
  }
  activeImageProcessing += 1;
  try {
    return await normalizeProductImageWithCodec(input, codec ?? loadSharpCodec());
  } finally {
    activeImageProcessing -= 1;
  }
}
