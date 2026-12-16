import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const RINOVYX_IMAGE_LIMITS = Object.freeze({
  maxConcurrentProcessing: 2,
  maxInputBytes: 5 * 1024 * 1024,
  maxOutputBytes: 5 * 1024 * 1024,
  maxInputPixels: 40_000_000,
  maxDimension: 10_000,
  maxOutputWidth: 2_048,
  maxOutputHeight: 2_048,
  libvipsTimeoutMs: 15_000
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
    | "decode_failed" | "output_too_large" | "native_decoder_timeout") {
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

/** Read dimensions from the already-validated canonical WebP bitstream. */
export function readCanonicalWebpDimensions(bytes: Buffer): { readonly width: number; readonly height: number } | null {
  if (!isStructurallyValidCanonicalWebp(bytes)) return null;
  const firstChunk = bytes.toString("ascii", 12, 16);
  if (firstChunk === "VP8X") {
    return {
      width: 1 + bytes.readUIntLE(24, 3),
      height: 1 + bytes.readUIntLE(27, 3)
    };
  }
  if (firstChunk === "VP8L") {
    const b1 = bytes[21]!;
    const b2 = bytes[22]!;
    const b3 = bytes[23]!;
    const b4 = bytes[24]!;
    return {
      width: 1 + (((b2 & 0x3f) << 8) | b1),
      height: 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6))
    };
  }
  if (firstChunk === "VP8 ") {
    return {
      width: bytes.readUInt16LE(26) & 0x3fff,
      height: bytes.readUInt16LE(28) & 0x3fff
    };
  }
  return null;
}

/**
 * Validate a seller-supplied WebP container without requiring canonical output.
 * Real-world WebP sources may contain ICC, EXIF, or XMP chunks; the decoder
 * strips those during re-encoding. Animation and unknown chunks remain rejected.
 */
export function readSupportedSourceWebpDimensions(bytes: Buffer): { readonly width: number; readonly height: number } | null {
  if (!Buffer.isBuffer(bytes) || bytes.length < 20 ||
      bytes.subarray(0, 4).toString("ascii") !== "RIFF" ||
      bytes.readUInt32LE(4) !== bytes.length - 8 ||
      bytes.subarray(8, 12).toString("ascii") !== "WEBP") return null;

  let offset = 12;
  let firstChunk = true;
  let extended = false;
  let imageSeen = false;
  let alphaSeen = false;
  let iccSeen = false;
  let exifSeen = false;
  let xmpSeen = false;
  let flags = 0;
  let width = 0;
  let height = 0;

  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) return null;
    const type = bytes.toString("ascii", offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + length;
    const paddedEnd = payloadEnd + (length & 1);
    if (payloadEnd > bytes.length || paddedEnd > bytes.length ||
        ((length & 1) !== 0 && bytes[payloadEnd] !== 0)) return null;

    if (type === "VP8X") {
      if (!firstChunk || extended || imageSeen || length !== 10) return null;
      flags = bytes[payloadStart]!;
      // Animation, reserved feature bits, and all three reserved bytes are unsupported.
      if ((flags & 0xc3) !== 0 ||
          bytes[payloadStart + 1] !== 0 ||
          bytes[payloadStart + 2] !== 0 ||
          bytes[payloadStart + 3] !== 0) return null;
      width = 1 + bytes.readUIntLE(payloadStart + 4, 3);
      height = 1 + bytes.readUIntLE(payloadStart + 7, 3);
      extended = true;
    } else if (type === "ALPH") {
      if (!extended || alphaSeen || imageSeen || length < 2 ||
          (flags & 0x10) === 0 || (bytes[payloadStart]! & 0xc3) !== 0) return null;
      alphaSeen = true;
    } else if (type === "VP8 ") {
      const frameTag = bytes[payloadStart]! |
        (bytes[payloadStart + 1]! << 8) |
        (bytes[payloadStart + 2]! << 16);
      if (imageSeen || length < 10 ||
          (frameTag & 0x11) !== 0x10 ||
          ((frameTag >>> 1) & 0x7) > 3 ||
          ((frameTag >>> 5) & 0x7ffff) > length - 10 ||
          bytes.toString("hex", payloadStart + 3, payloadStart + 6) !== "9d012a" ||
          (extended && (((flags & 0x10) !== 0) !== alphaSeen))) return null;
      const imageWidth = bytes.readUInt16LE(payloadStart + 6) & 0x3fff;
      const imageHeight = bytes.readUInt16LE(payloadStart + 8) & 0x3fff;
      if (imageWidth < 1 || imageHeight < 1 ||
          (extended && (imageWidth !== width || imageHeight !== height))) return null;
      if (!extended) {
        width = imageWidth;
        height = imageHeight;
      }
      imageSeen = true;
    } else if (type === "VP8L") {
      // VP8L carries alpha in its own bitstream; it must not be paired with ALPH.
      if (imageSeen || alphaSeen || length < 5 || bytes[payloadStart] !== 0x2f ||
          (bytes[payloadStart + 4]! & 0xe0) !== 0) return null;
      const b1 = bytes[payloadStart + 1]!;
      const b2 = bytes[payloadStart + 2]!;
      const b3 = bytes[payloadStart + 3]!;
      const b4 = bytes[payloadStart + 4]!;
      const imageWidth = 1 + (((b2 & 0x3f) << 8) | b1);
      const imageHeight = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
      if (extended &&
          (imageWidth !== width || imageHeight !== height ||
           (((flags & 0x10) !== 0) !== ((b4 & 0x10) !== 0)))) return null;
      if (!extended) {
        width = imageWidth;
        height = imageHeight;
      }
      imageSeen = true;
    } else if (type === "ICCP") {
      if (!extended || iccSeen || alphaSeen || imageSeen || length === 0 ||
          (flags & 0x20) === 0) return null;
      iccSeen = true;
    } else if (type === "EXIF") {
      if (!extended || exifSeen || !imageSeen || length === 0 || (flags & 0x08) === 0) return null;
      exifSeen = true;
    } else if (type === "XMP ") {
      if (!extended || xmpSeen || !imageSeen || length === 0 || (flags & 0x04) === 0) return null;
      xmpSeen = true;
    } else {
      return null;
    }

    offset = paddedEnd;
    firstChunk = false;
  }

  if (offset !== bytes.length || !imageSeen || width < 1 || height < 1) return null;
  if (extended &&
      (((flags & 0x20) !== 0) !== iccSeen ||
       ((flags & 0x08) !== 0) !== exifSeen ||
       ((flags & 0x04) !== 0) !== xmpSeen)) return null;
  return { width, height };
}

/** Validate the complete RIFF chunk envelope before trusting or persisting WebP bytes. */
export function isStructurallyValidCanonicalWebp(bytes: Buffer): boolean {
  if (!Buffer.isBuffer(bytes) || bytes.length < 20 ||
      bytes.subarray(0, 4).toString("ascii") !== "RIFF" ||
      bytes.readUInt32LE(4) !== bytes.length - 8 ||
      bytes.subarray(8, 12).toString("ascii") !== "WEBP") return false;

  let offset = 12;
  let imageChunkSeen = false;
  let firstChunk = true;
  let extendedHeaderSeen = false;
  let alphaChunkSeen = false;
  let canvasWidth = 0;
  let canvasHeight = 0;
  let imageWidth = 0;
  let imageHeight = 0;
  let imageHasAlpha = false;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) return false;
    const type = bytes.toString("ascii", offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + length;
    const paddedEnd = payloadEnd + (length & 1);
    if (payloadEnd > bytes.length || paddedEnd > bytes.length ||
        ((length & 1) !== 0 && bytes[payloadEnd] !== 0)) return false;

    if (type === "VP8X") {
      // Canonical output may carry alpha, but never metadata, animation, or reserved bits.
      if (!firstChunk || extendedHeaderSeen || length !== 10 ||
          (bytes[payloadStart]! & 0xef) !== 0 ||
          bytes[payloadStart + 1] !== 0 ||
          bytes[payloadStart + 2] !== 0 ||
          bytes[payloadStart + 3] !== 0) return false;
      canvasWidth = 1 + bytes.readUIntLE(payloadStart + 4, 3);
      canvasHeight = 1 + bytes.readUIntLE(payloadStart + 7, 3);
      extendedHeaderSeen = true;
    } else if (type === "ALPH") {
      if (!extendedHeaderSeen || alphaChunkSeen || imageChunkSeen || length < 2 ||
          (bytes[20]! & 0x10) === 0 || (bytes[payloadStart]! & 0xc3) !== 0) return false;
      alphaChunkSeen = true;
    } else if (type === "VP8 ") {
      const frameTag = bytes[payloadStart]! |
        (bytes[payloadStart + 1]! << 8) |
        (bytes[payloadStart + 2]! << 16);
      if (imageChunkSeen || length < 10 ||
          (frameTag & 0x11) !== 0x10 ||
          ((frameTag >>> 1) & 0x7) > 3 ||
          ((frameTag >>> 5) & 0x7ffff) > length - 10 ||
          bytes.toString("hex", payloadStart + 3, payloadStart + 6) !== "9d012a" ||
          (extendedHeaderSeen && (((bytes[20]! & 0x10) !== 0) !== alphaChunkSeen))) return false;
      imageWidth = bytes.readUInt16LE(payloadStart + 6) & 0x3fff;
      imageHeight = bytes.readUInt16LE(payloadStart + 8) & 0x3fff;
      if (imageWidth < 1 || imageHeight < 1) return false;
      imageChunkSeen = true;
    } else if (type === "VP8L") {
      if (imageChunkSeen || alphaChunkSeen || length < 5 || bytes[payloadStart] !== 0x2f ||
          (bytes[payloadStart + 4]! & 0xe0) !== 0) return false;
      const b1 = bytes[payloadStart + 1]!;
      const b2 = bytes[payloadStart + 2]!;
      const b3 = bytes[payloadStart + 3]!;
      const b4 = bytes[payloadStart + 4]!;
      imageWidth = 1 + (((b2 & 0x3f) << 8) | b1);
      imageHeight = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
      imageHasAlpha = (b4 & 0x10) !== 0;
      imageChunkSeen = true;
    } else {
      // The canonical encoder strips metadata; reject unknown, duplicate,
      // animation, and trailing chunks instead of silently accepting them.
      return false;
    }

    offset = paddedEnd;
    firstChunk = false;
  }
  return offset === bytes.length && imageChunkSeen &&
    (!extendedHeaderSeen ||
      (imageWidth === canvasWidth && imageHeight === canvasHeight &&
       (((bytes[20]! & 0x10) !== 0) === (alphaChunkSeen || imageHasAlpha))));
}

function rejectionForDecoderError(error: unknown): ProductImageRejectedError {
  if (error instanceof Error && /timeout/iu.test(error.message)) {
    return new ProductImageRejectedError("native_decoder_timeout");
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
    }).timeout({ seconds: RINOVYX_IMAGE_LIMITS.libvipsTimeoutMs / 1_000 });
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
  const outputContainerDimensions = readCanonicalWebpDimensions(output);
  if (!outputContainerDimensions) throw new ProductImageRejectedError("decode_failed");

  // Re-read the canonical output to bind persisted dimensions to the bytes actually stored.
  let outputMetadata: DecodedImageMetadata;
  try {
    outputMetadata = await codec(output, {
      failOn: "warning",
      limitInputPixels: RINOVYX_IMAGE_LIMITS.maxInputPixels,
      animated: true,
      sequentialRead: true
    }).timeout({ seconds: RINOVYX_IMAGE_LIMITS.libvipsTimeoutMs / 1_000 }).metadata();
  } catch (error) {
    throw rejectionForDecoderError(error);
  }
  if (outputMetadata.format !== "webp" ||
      !validDimensions(outputMetadata.width, outputMetadata.height) ||
      outputMetadata.width! > RINOVYX_IMAGE_LIMITS.maxOutputWidth ||
      outputMetadata.height! > RINOVYX_IMAGE_LIMITS.maxOutputHeight ||
      outputContainerDimensions.width !== outputMetadata.width ||
      outputContainerDimensions.height !== outputMetadata.height ||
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


export async function normalizeProductImageInWorker(input: Buffer): Promise<CanonicalProductImage> {
  if (!process.connected || typeof process.send !== "function") {
    throw new Error("RINOVYX_IMAGE_WORKER_IPC_REQUIRED");
  }
  return normalizeProductImageWithCodec(input, loadSharpCodec());
}

type WorkerResponse =
  | { readonly ok: true; readonly bytesBase64: string; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly reason: ProductImageRejectedError["reason"] };

function isWorkerResponse(value: unknown): value is WorkerResponse {
  if (!value || typeof value !== "object" || !("ok" in value)) return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.ok === true) {
    return typeof candidate.bytesBase64 === "string" &&
      Number.isSafeInteger(candidate.width) && Number.isSafeInteger(candidate.height);
  }
  return candidate.ok === false && typeof candidate.reason === "string" &&
    ["empty_input", "input_too_large", "unsupported_format", "invalid_dimensions",
      "pixel_limit_exceeded", "animated_image", "decode_failed", "output_too_large",
      "native_decoder_timeout"].includes(candidate.reason);
}

function canonicalImageFromWorker(response: Extract<WorkerResponse, { ok: true }>): CanonicalProductImage {
  // Bound the encoded payload before regex evaluation or allocation. The
  // decoded-length check below handles the final Base64 quantum precisely.
  const maxEncodedLength = Math.ceil(RINOVYX_IMAGE_LIMITS.maxOutputBytes / 3) * 4;
  if (response.bytesBase64.length > maxEncodedLength ||
      response.bytesBase64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}$/u.test(response.bytesBase64)) {
    throw new ProductImageRejectedError("decode_failed");
  }
  const bytes = Buffer.from(response.bytesBase64, "base64");
  if (bytes.toString("base64") !== response.bytesBase64 ||
      bytes.length > RINOVYX_IMAGE_LIMITS.maxOutputBytes ||
      !isStructurallyValidCanonicalWebp(bytes) ||
      !Number.isSafeInteger(response.width) || !Number.isSafeInteger(response.height) ||
      response.width <= 0 || response.height <= 0 ||
      response.width > RINOVYX_IMAGE_LIMITS.maxOutputWidth ||
      response.height > RINOVYX_IMAGE_LIMITS.maxOutputHeight) {
    throw new ProductImageRejectedError("decode_failed");
  }
  const dimensions = readCanonicalWebpDimensions(bytes);
  if (!dimensions || dimensions.width !== response.width || dimensions.height !== response.height) {
    throw new ProductImageRejectedError("decode_failed");
  }
  return Object.freeze({
    bytes,
    contentType: "image/webp",
    extension: "webp",
    width: response.width,
    height: response.height,
    byteSize: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex")
  });
}

/**
 * Production decoding runs in a disposable child process. The wall-clock timer
 * begins before process startup and covers metadata parsing, decode, encode and
 * IPC. A timed-out process keeps its capacity slot until its OS process has
 * actually closed; this prevents abandoned native work from bypassing the cap.
 */
function normalizeProductImageIsolated(input: Buffer): Promise<CanonicalProductImage> {
  let child: ChildProcess | undefined;
  let rejectOnDeadline: ((error: Error) => void) | undefined;
  const deadline = setTimeout(() => {
    rejectOnDeadline?.(new ProductImageRejectedError("native_decoder_timeout"));
    child?.kill("SIGKILL");
  }, RINOVYX_IMAGE_LIMITS.libvipsTimeoutMs);

  try {
    const colocatedWorkerPath = fileURLToPath(new URL("./product-image-worker.js", import.meta.url));
    const builtWorkerPath = resolve(process.cwd(), "dist/rinovyx/images/product-image-worker.js");
    const workerPath = existsSync(colocatedWorkerPath)
      ? colocatedWorkerPath
      : existsSync(builtWorkerPath)
        ? builtWorkerPath
        : null;
    if (!workerPath) throw new Error("RINOVYX_IMAGE_WORKER_ARTIFACT_MISSING");

    const workerEnvironment: NodeJS.ProcessEnv = { VIPS_CONCURRENCY: "1" };
    for (const key of [
      "PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME",
      "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LD_LIBRARY_PATH",
      "DYLD_LIBRARY_PATH", "NODE_ENV"
    ]) {
      const value = process.env[key];
      if (value) workerEnvironment[key] = value;
    }
    child = fork(workerPath, [], {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      serialization: "advanced",
      execArgv: [],
      env: workerEnvironment
    });
  } catch {
    clearTimeout(deadline);
    activeImageProcessing -= 1;
    return Promise.reject(new Error("RINOVYX_IMAGE_WORKER_START_FAILED"));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let responseReceived = false;
    let processClosed = false;
    let closeCode: number | null = null;
    let response: unknown;
    const finish = (error?: Error, image?: CanonicalProductImage): void => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (error) reject(error);
      else if (image) resolve(image);
      else reject(new ProductImageRejectedError("decode_failed"));
    };
    const finalizeAfterHandshake = (): void => {
      if (settled || !responseReceived || !processClosed) return;
      if (closeCode !== 0 || !isWorkerResponse(response)) {
        finish(new ProductImageRejectedError("decode_failed"));
        return;
      }
      if (!response.ok) {
        finish(new ProductImageRejectedError(response.reason));
        return;
      }
      try {
        finish(undefined, canonicalImageFromWorker(response));
      } catch (error) {
        finish(error instanceof Error ? error : new ProductImageRejectedError("decode_failed"));
      }
    };
    rejectOnDeadline = error => finish(error);

    child!.once("message", message => {
      if (responseReceived) {
        child!.kill("SIGKILL");
        return;
      }
      response = message;
      responseReceived = true;
      // The worker stays alive until it receives this acknowledgement. That
      // makes IPC delivery explicit before the parent waits for process close.
      try {
        child!.send({ acknowledge: true }, error => {
          if (error) {
            finish(new Error("RINOVYX_IMAGE_WORKER_ACK_FAILED", { cause: error }));
            child!.kill("SIGKILL");
          }
        });
      } catch (error) {
        finish(new Error("RINOVYX_IMAGE_WORKER_ACK_FAILED", {
          cause: error instanceof Error ? error : undefined
        }));
        child!.kill("SIGKILL");
      }
      finalizeAfterHandshake();
    });
    child!.once("error", error => {
      finish(new Error("RINOVYX_IMAGE_WORKER_FAILED", { cause: error }));
      child!.kill("SIGKILL");
    });
    child!.once("close", code => {
      clearTimeout(deadline);
      activeImageProcessing -= 1;
      processClosed = true;
      closeCode = code;
      finalizeAfterHandshake();
      if (!responseReceived && !settled) {
        finish(new ProductImageRejectedError("decode_failed"));
      }
    });

    try {
      child!.send({ inputBase64: input.toString("base64") }, error => {
        if (error) {
          finish(new Error("RINOVYX_IMAGE_WORKER_IPC_FAILED", { cause: error }));
          child!.kill("SIGKILL");
        }
      });
    } catch (error) {
      finish(new Error("RINOVYX_IMAGE_WORKER_IPC_FAILED", {
        cause: error instanceof Error ? error : undefined
      }));
      child!.kill("SIGKILL");
    }
  });
}

/**
 * Bounds decoder concurrency per application process. Injected codecs are a
 * deterministic test seam; production always uses a killable child process.
 */
export async function normalizeProductImage(
  input: Buffer,
  codec?: ImageCodec
): Promise<CanonicalProductImage> {
  if (!Buffer.isBuffer(input) || input.length === 0) {
    throw new ProductImageRejectedError("empty_input");
  }
  if (input.length > RINOVYX_IMAGE_LIMITS.maxInputBytes) {
    throw new ProductImageRejectedError("input_too_large");
  }
  if (activeImageProcessing >= RINOVYX_IMAGE_LIMITS.maxConcurrentProcessing) {
    throw new ProductImageProcessingBusyError();
  }
  activeImageProcessing += 1;
  if (codec) {
    try {
      return await normalizeProductImageWithCodec(input, codec);
    } finally {
      activeImageProcessing -= 1;
    }
  }
  return normalizeProductImageIsolated(input);
}
