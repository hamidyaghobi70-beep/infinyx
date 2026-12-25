import { createHash, randomUUID } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import express, { Router, type Request, type Response as ExpressResponse, type RequestHandler, type ErrorRequestHandler } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { RINOVYX_COMMISSION_POLICY_V10_VERSION } from "../core/rinovyx-commission-terms.js";
import { BuyerContactEncryptionConfigurationError, decryptBuyerContactField, encryptBuyerContactField } from "../security/rinovyx-buyer-contact-encryption.js";
import { recordRinovyxSellerActivity } from "../core/rinovyx-seller-activity-evidence.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import {
  MerchantSuspendedError,
  TenantAuthorizationError,
  TenantPersistenceError
} from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import { getActiveProductLimit } from "../subscriptions/product-capacity.js";
import { isValidRinovyxStorefrontSlug } from "../core/rinovyx-storefront-host.js";
import { createPrivateObjectStorage, readPrivateObjectStorageConfig } from "../storage/private-object-storage.js";
import { isRinovyxProductCategoryCode } from "../core/rinovyx-product-categories.js";
import type {
  RinovyxSellerProductCreate,
  RinovyxSellerProductUpdate,
  RinovyxSellerStoreCapabilityPort,
  RinovyxSellerStoreProfileUpdateField,
  RinovyxStorefrontPublishResult
} from "../core/rinovyx-seller-store-capability.js";
import { RinovyxSellerStoreCapabilityUnavailableError } from "../core/rinovyx-seller-store-capability.js";
import {
  encryptSellerReceivingDetails,
  normalizeAndValidateSellerReceivingDetails,
  SellerBankDetailsEncryptionConfigurationError,
  type SellerReceivingMethod,
  type NormalizedSellerReceivingDetails
} from "../security/rinovyx-seller-bank-details-encryption.js";

interface StoreProfileRow {
  readonly id: string;
  readonly name: string;
  readonly business_description: string | null;
  readonly business_city: string | null;
  readonly business_delivery_address_ciphertext: string | null;
  readonly public_business_email: string | null;
  readonly public_business_phone: string | null;
  readonly website_url: string | null;
  readonly timezone: string;
  readonly currency_code: string | null;
  readonly currency_minor_unit_exponent: number | null;
}

interface ProductRow {
  readonly product_id: string;
  readonly name: string;
  readonly description: string | null;
  readonly sku: string | null;
  readonly category_code: string | null;
  readonly price_minor_units: string;
  readonly stock_quantity: number | null;
  readonly availability_status: "active" | "out_of_stock" | "inactive";
  readonly archived_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
}

const TENANT_ID_MAX_LENGTH = 256;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;


const PRODUCT_IMAGE_MAX_FILE_BYTES = 10 * 1024 * 1024;\nconst PRODUCT_IMAGE_STORE_QUOTA_BYTES = 100 * 1024 * 1024;
// Upload is intentionally restricted to a small, strictly decoded PNG subset.
// JPEG/WebP remain read-compatible for previously stored assets, but cannot be uploaded.
const PRODUCT_IMAGE_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
const PRODUCT_IMAGE_UPLOAD_CONTENT_TYPES = ["image/png"] as const;
const PRODUCT_IMAGE_MAX_DECODED_PIXELS = 4_000_000;
const PRODUCT_IMAGE_MAX_DECODED_BYTES = 20 * 1024 * 1024;

function imageDimensionsWithinLimit(width: number, height: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) &&
    width > 0 && height > 0 && width <= 10_000 && height <= 10_000 &&
    width * height <= 40_000_000;
}

function pngCrc32(bytes: Buffer, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1) {
    crc ^= bytes[index]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function jpegHasSafeDimensions(bytes: Buffer): boolean {
  const startOfFrameMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++]!;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda || marker === 0x00 || offset + 2 > bytes.length) return false;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return false;
    if (startOfFrameMarkers.has(marker)) {
      if (segmentLength < 8) return false;
      const height = bytes.readUInt16BE(offset + 3);
      const width = bytes.readUInt16BE(offset + 5);
      return imageDimensionsWithinLimit(width, height);
    }
    offset += segmentLength;
  }
  return false;
}

function detectProductImageContentType(bytes: Buffer): typeof PRODUCT_IMAGE_CONTENT_TYPES[number] | null {
  if (bytes.length < 12 || bytes.length > PRODUCT_IMAGE_MAX_FILE_BYTES) return null;

  if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9 &&
      jpegHasSafeDimensions(bytes)) return "image/jpeg";

  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.length >= 45 && bytes.subarray(0, 8).equals(pngSignature)) {
    let offset = 8;
    let firstChunk = true;
    let seenImageData = false;
    while (offset + 12 <= bytes.length) {
      const chunkLength = bytes.readUInt32BE(offset);
      const chunkType = bytes.toString("ascii", offset + 4, offset + 8);
      const crcOffset = offset + 8 + chunkLength;
      if (chunkLength > PRODUCT_IMAGE_MAX_FILE_BYTES || crcOffset + 4 > bytes.length) return null;
      if (firstChunk) {
        if (chunkType !== "IHDR" || chunkLength !== 13) return null;
        const width = bytes.readUInt32BE(offset + 8);
        const height = bytes.readUInt32BE(offset + 12);
        if (!imageDimensionsWithinLimit(width, height)) return null;
      }
      if (bytes.readUInt32BE(crcOffset) !== pngCrc32(bytes, offset + 4, crcOffset)) return null;
      if (chunkType === "IDAT") seenImageData = true;
      if (chunkType === "IEND") {
        return chunkLength === 0 && seenImageData && crcOffset + 4 === bytes.length ? "image/png" : null;
      }
      offset = crcOffset + 4;
      firstChunk = false;
    }
    return null;
  }

  if (bytes.length >= 30 && bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) + 8 === bytes.length) {
    const chunkType = bytes.toString("ascii", 12, 16);
    const chunkLength = bytes.readUInt32LE(16);
    if (20 + chunkLength > bytes.length) return null;
    let width = 0;
    let height = 0;
    if (chunkType === "VP8X" && chunkLength >= 10) {
      width = 1 + bytes.readUIntLE(24, 3);
      height = 1 + bytes.readUIntLE(27, 3);
    } else if (chunkType === "VP8L" && chunkLength >= 5 && bytes[20] === 0x2f) {
      const b1 = bytes[21]!;
      const b2 = bytes[22]!;
      const b3 = bytes[23]!;
      const b4 = bytes[24]!;
      width = 1 + (((b2 & 0x3f) << 8) | b1);
      height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
    } else if (chunkType === "VP8 " && chunkLength >= 10 &&
        bytes.toString("hex", 23, 26) === "9d012a") {
      width = bytes.readUInt16LE(26) & 0x3fff;
      height = bytes.readUInt16LE(28) & 0x3fff;
    } else {
      return null;
    }
    if (imageDimensionsWithinLimit(width, height)) return "image/webp";
  }

  return null;
}

function paethPredictor(left: number, above: number, upperLeft: number): number {
  const estimate = left + above - upperLeft;
  const leftDistance = Math.abs(estimate - left);
  const aboveDistance = Math.abs(estimate - above);
  const upperLeftDistance = Math.abs(estimate - upperLeft);
  if (leftDistance <= aboveDistance && leftDistance <= upperLeftDistance) return left;
  if (aboveDistance <= upperLeftDistance) return above;
  return upperLeft;
}

function createPngChunk(type: "IHDR" | "IDAT" | "IEND", data: Buffer): Buffer {
  const chunk = Buffer.allocUnsafe(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(pngCrc32(chunk, 4, 8 + data.length), 8 + data.length);
  return chunk;
}

/**
 * Decodes and re-encodes a deliberately narrow PNG subset. Only 8-bit,
 * non-interlaced grayscale, grayscale+alpha, RGB, and RGBA are accepted.
 * All ancillary metadata is discarded; unknown critical chunks, APNG,
 * palettes, trailing bytes, malformed scanlines, and oversized pixel planes
 * are rejected. The result contains only IHDR, IDAT, and IEND chunks.
 */
export function normalizeRinovyxProductPng(bytes: Buffer): Buffer | null {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!Buffer.isBuffer(bytes) || bytes.length < 45 ||
      bytes.length > PRODUCT_IMAGE_MAX_FILE_BYTES || !bytes.subarray(0, 8).equals(signature)) return null;

  let offset = 8;
  let chunkCount = 0;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let seenHeader = false;
  let seenImageData = false;
  let imageDataClosed = false;
  let seenEnd = false;
  const compressedChunks: Buffer[] = [];

  while (offset + 12 <= bytes.length) {
    chunkCount += 1;
    if (chunkCount > 512) return null;
    const chunkLength = bytes.readUInt32BE(offset);
    const chunkType = bytes.toString("ascii", offset + 4, offset + 8);
    if (!/^[A-Za-z]{4}$/u.test(chunkType) || chunkLength > PRODUCT_IMAGE_MAX_FILE_BYTES) return null;
    const dataStart = offset + 8;
    const crcOffset = dataStart + chunkLength;
    if (crcOffset + 4 > bytes.length ||
        bytes.readUInt32BE(crcOffset) !== pngCrc32(bytes, offset + 4, crcOffset)) return null;
    const data = bytes.subarray(dataStart, crcOffset);

    if (!seenHeader) {
      if (chunkType !== "IHDR" || chunkLength !== 13) return null;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      if (!imageDimensionsWithinLimit(width, height) ||
          width * height > PRODUCT_IMAGE_MAX_DECODED_PIXELS ||
          bitDepth !== 8 || ![0, 2, 4, 6].includes(colorType) ||
          data[10] !== 0 || data[11] !== 0 || data[12] !== 0) return null;
      seenHeader = true;
      // IHDR is validated above and must not be reinterpreted as an unknown
      // critical chunk by the generic ancillary/IDAT handling below.
      offset = crcOffset + 4;
      continue;
    } else if (chunkType === "IHDR") {
      return null;
    }

    if (chunkType.charCodeAt(2) >= 0x61 && chunkType.charCodeAt(2) <= 0x7a) return null;
    if (chunkType === "acTL" || chunkType === "fcTL" || chunkType === "fdAT" ||
        chunkType === "PLTE" || chunkType === "tRNS") return null;

    if (chunkType === "IDAT") {
      if (imageDataClosed) return null;
      seenImageData = true;
      if (chunkLength > 0) compressedChunks.push(data);
    } else if (chunkType === "IEND") {
      if (chunkLength !== 0 || !seenImageData || crcOffset + 4 !== bytes.length) return null;
      seenEnd = true;
      offset = crcOffset + 4;
      break;
    } else {
      if (seenImageData) imageDataClosed = true;
      const firstByte = chunkType.charCodeAt(0);
      const isCritical = firstByte >= 0x41 && firstByte <= 0x5a;
      if (isCritical) return null;
      // Ancillary chunks (including text, EXIF-like, ICC, gamma, and time
      // metadata) are deliberately not copied to the normalized output.
    }

    offset = crcOffset + 4;
  }

  if (!seenHeader || !seenImageData || !seenEnd || offset !== bytes.length ||
      compressedChunks.length === 0) return null;

  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
  const bytesPerPixel = channels;
  const rowBytes = width * channels;
  const decodedLength = (rowBytes + 1) * height;
  const pixelBytes = rowBytes * height;
  if (!Number.isSafeInteger(decodedLength) || decodedLength < 1 ||
      decodedLength > PRODUCT_IMAGE_MAX_DECODED_BYTES ||
      pixelBytes > PRODUCT_IMAGE_MAX_DECODED_BYTES) return null;

  let inflated: Buffer;
  try {
    inflated = inflateSync(Buffer.concat(compressedChunks), { maxOutputLength: decodedLength });
  } catch {
    return null;
  }
  if (inflated.length !== decodedLength) return null;

  const pixels = Buffer.allocUnsafe(pixelBytes);
  for (let y = 0; y < height; y += 1) {
    const sourceRow = y * (rowBytes + 1);
    const filter = inflated[sourceRow]!;
    if (filter > 4) return null;
    const targetRow = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 1) {
      const raw = inflated[sourceRow + 1 + x]!;
      const left = x >= bytesPerPixel ? pixels[targetRow + x - bytesPerPixel]! : 0;
      const above = y > 0 ? pixels[targetRow - rowBytes + x]! : 0;
      const upperLeft = y > 0 && x >= bytesPerPixel
        ? pixels[targetRow - rowBytes + x - bytesPerPixel]! : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = above;
      else if (filter === 3) predictor = Math.floor((left + above) / 2);
      else if (filter === 4) predictor = paethPredictor(left, above, upperLeft);
      pixels[targetRow + x] = (raw + predictor) & 0xff;
    }
  }

  const canonicalScanlines = Buffer.allocUnsafe(decodedLength);
  for (let y = 0; y < height; y += 1) {
    const targetRow = y * (rowBytes + 1);
    canonicalScanlines[targetRow] = 0;
    pixels.copy(canonicalScanlines, targetRow + 1, y * rowBytes, (y + 1) * rowBytes);
  }

  let compressed: Buffer;
  try {
    compressed = deflateSync(canonicalScanlines, { level: 6 });
  } catch {
    return null;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = colorType;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const normalized = Buffer.concat([
    signature,
    createPngChunk("IHDR", header),
    createPngChunk("IDAT", compressed),
    createPngChunk("IEND", Buffer.alloc(0))
  ]);
  if (normalized.length > PRODUCT_IMAGE_MAX_FILE_BYTES ||
      detectProductImageContentType(normalized) !== "image/png") return null;
  return normalized;
}

function createProductImageStorage() {
  // Fail closed until an operator has verified the provider bucket is private.
  if (process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED !== "true") return null;
  const configuration = readPrivateObjectStorageConfig();
  if (!configuration) return null;
  try { return createPrivateObjectStorage(configuration); }
  catch { return null; }
}

async function readBoundedPrivateImageResponse(
  objectResponse: Response,
  expectedBytes: number
): Promise<Buffer> {
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1 ||
      expectedBytes > PRODUCT_IMAGE_MAX_FILE_BYTES) {
    throw new Error("Private product image size is outside the permitted range.");
  }

  const reader = objectResponse.body?.getReader();
  if (!reader) throw new Error("Private product image response has no body.");

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      const chunk = Buffer.from(result.value);
      totalBytes += chunk.length;
      if (totalBytes > expectedBytes || totalBytes > PRODUCT_IMAGE_MAX_FILE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Private product image response exceeded its declared size.");
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes !== expectedBytes) {
    throw new Error("Private product image response did not match its declared size.");
  }
  return Buffer.concat(chunks, totalBytes);
}

function readTenantSelector(request: Request, response: ExpressResponse): string | null {
  const tenantId = request.query.tenantId;
  if (typeof tenantId !== "string" || tenantId.trim().length === 0 ||
      tenantId.length > TENANT_ID_MAX_LENGTH || CONTROL_CHARACTERS.test(tenantId)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return tenantId;
}

function readBody(request: Request): Record<string, unknown> | null {
  const body: unknown = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return body as Record<string, unknown>;
}

function handleOperationError(response: ExpressResponse, error: unknown): void {
  if (error instanceof BuyerContactEncryptionConfigurationError) {
    response.status(503).json({ error: "seller_contact_encryption_unavailable" });
    return;
  }
  if (error instanceof RinovyxSellerStoreCapabilityUnavailableError) {
    response.status(503).json({ error: "seller_store_capability_unavailable" });
    return;
  }
  if (error instanceof MerchantSuspendedError) {
    response.status(423).json({ error: "merchant_suspended" });
    return;
  }
  if (error instanceof TenantAuthorizationError) {
    response.status(404).json({ error: "tenant_not_found" });
    return;
  }
  if (error instanceof TenantPersistenceError) {
    response.status(503).json({ error: "tenant_service_unavailable" });
    return;
  }
  response.status(500).json({ error: "internal_error" });
}

function optionalText(value: unknown, maximum: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maximum || CONTROL_CHARACTERS.test(normalized)) {
    return undefined;
  }
  return normalized;
}

function validEmail(value: string): boolean {
  return value.length >= 3 && value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value);
}

function validWebsite(value: string): boolean {
  if (value.length < 8 || value.length > 2048 || /\s/u.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

function validTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function parseAmountToMinorUnits(value: unknown, exponent: number): bigint | null {
  if (typeof value !== "string" || value.length > 32) return null;
  const match = /^(0|[1-9][0-9]{0,14})(?:\.([0-9]+))?$/u.exec(value);
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > exponent) return null;
  const scale = 10n ** BigInt(exponent);
  const fractionalMinor = fraction.length === 0
    ? 0n
    : BigInt(fraction.padEnd(exponent, "0"));
  const minor = BigInt(match[1]!) * scale + fractionalMinor;
  const maximum = (10n ** 15n * scale) - 1n;
  return minor <= maximum ? minor : null;
}

function formatMinorUnits(value: string, exponent: number): string {
  const minor = BigInt(value);
  if (exponent === 0) return minor.toString();
  const scale = 10n ** BigInt(exponent);
  return `${minor / scale}.${(minor % scale).toString().padStart(exponent, "0")}`;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function serializeProduct(row: ProductRow) {
  return {
    productId: row.product_id,
    name: row.name,
    description: row.description,
    sku: row.sku,
    categoryCode: row.category_code,
    price: formatMinorUnits(row.price_minor_units, row.currency_minor_unit_exponent),
    currencyCode: row.currency_code,
    stockQuantity: row.stock_quantity,
    availabilityStatus: row.archived_at !== null ? "inactive" : row.availability_status,
    stockTrackingEnabled: row.stock_quantity !== null,
    archivedAt: row.archived_at === null ? null : toIsoString(row.archived_at),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at)
  };
}

/**
 * Store profile and Product routes. Mount only behind the authenticated API
 * boundary; tenant membership, permissions and forced RLS are checked per operation.
 * Currency is deliberately read-only until an authoritative ISO-4217 catalogue
 * and the Founder-approved currency-selection flow are integrated.
 */
export function createRinovyxStoreRouter(
  pool: Pool,
  sellerStoreCapability?: RinovyxSellerStoreCapabilityPort
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }

  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);
  const enqueueProductImageCleanup = async (
    principal: NonNullable<ReturnType<typeof getAuthenticatedPrincipal>>,
    tenantId: string,
    productId: string,
    objectKey: string,
    reason: "upload_verification_failed" | "upload_commit_uncertain" | "store_quota_exceeded"
  ): Promise<boolean> => {
    return runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "product.update",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        const rows = await transaction.query<{ queued: boolean }>(
          "SELECT public.rinovyx_enqueue_product_image_cleanup($1,$2::uuid,$3,$4) AS queued",
          [tenantId, productId, objectKey, reason]
        );
        return rows[0]?.queued === true;
      }
    });
  };

  router.get("/store/receiving-details", (request: Request, response: ExpressResponse): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const correlationId = randomUUID();

    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.read", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const rows = await transaction.query<{
          receiving_method: SellerReceivingMethod;
          card_last_four: string | null;
          iban_last_four: string | null;
          version: string;
          changed_at: Date | string;
        }>(
          `SELECT receiving_method, card_last_four, iban_last_four, version::text, changed_at
             FROM public.rinovyx_seller_receiving_details
            WHERE tenant_id = $1`,
          [tenantId]
        );
        const row = rows[0];
        if (!row) return null;
        return {
          method: row.receiving_method,
          cardLastFour: row.card_last_four,
          ibanLastFour: row.iban_last_four,
          version: row.version,
          changedAt: toIsoString(row.changed_at)
        };
      }
    }).then(details => {
      response.status(200).json({ configured: Boolean(details), details });
    }).catch(error => handleOperationError(response, error));
  });

  router.patch("/store/receiving-details", (request: Request, response: ExpressResponse): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const body = readBody(request);
    const allowed = new Set(["method", "accountHolderName", "cardNumber", "iban"]);
    if (!body || Object.keys(body).length === 0 ||
        Object.keys(body).some(key => !allowed.has(key)) ||
        typeof body.method !== "string") {
      response.status(400).json({ error: "invalid_receiving_details" });
      return;
    }

    const rawHolder = body.accountHolderName;
    const rawCard = body.cardNumber;
    const rawIban = body.iban;
    if ((rawHolder !== undefined && rawHolder !== null && typeof rawHolder !== "string") ||
        (rawCard !== undefined && rawCard !== null && typeof rawCard !== "string") ||
        (rawIban !== undefined && rawIban !== null && typeof rawIban !== "string")) {
      response.status(400).json({ error: "invalid_receiving_details" });
      return;
    }

    let normalized: NormalizedSellerReceivingDetails;
    try {
      normalized = normalizeAndValidateSellerReceivingDetails({
        method: body.method as SellerReceivingMethod,
        accountHolderName: typeof rawHolder === "string" ? rawHolder : null,
        cardNumber: typeof rawCard === "string" ? rawCard : null,
        iban: typeof rawIban === "string" ? rawIban : null
      });
    } catch {
      response.status(400).json({ error: "invalid_receiving_details" });
      return;
    }

    const correlationId = randomUUID();
    const changedFields = [
      "method",
      ...(normalized.accountHolderName ? ["accountHolderName"] : []),
      ...(normalized.cardNumber ? ["cardNumber"] : []),
      ...(normalized.iban ? ["iban"] : [])
    ];

    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.settings.manage", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        // Load the dedicated encryption key only after tenant membership and
        // settings permission have been verified inside the transaction.
        const encrypted = encryptSellerReceivingDetails(normalized);
        const rows = await transaction.query<{ version: string; created: boolean }>(
          `INSERT INTO public.rinovyx_seller_receiving_details (
             tenant_id, receiving_method, account_holder_name_ciphertext,
             card_number_ciphertext, iban_ciphertext, card_last_four,
             iban_last_four, version, changed_by_user_id, changed_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,clock_timestamp())
           ON CONFLICT (tenant_id) DO UPDATE SET
             receiving_method = EXCLUDED.receiving_method,
             account_holder_name_ciphertext = EXCLUDED.account_holder_name_ciphertext,
             card_number_ciphertext = EXCLUDED.card_number_ciphertext,
             iban_ciphertext = EXCLUDED.iban_ciphertext,
             card_last_four = EXCLUDED.card_last_four,
             iban_last_four = EXCLUDED.iban_last_four,
             version = public.rinovyx_seller_receiving_details.version + 1,
             changed_by_user_id = EXCLUDED.changed_by_user_id,
             changed_at = clock_timestamp()
           RETURNING version::text, (xmax = 0) AS created`,
          [tenantId, encrypted.method, encrypted.accountHolderNameCiphertext,
            encrypted.cardNumberCiphertext, encrypted.ibanCiphertext,
            encrypted.cardLastFour, encrypted.ibanLastFour, principal.userId]
        );
        const saved = rows[0];
        if (!saved) throw new Error("Seller receiving details were not persisted.");
        await transaction.query(
          `INSERT INTO public.rinovyx_seller_receiving_detail_events
            (event_id, tenant_id, actor_user_id, action_code, receiving_method, version, changed_fields)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [randomUUID(), tenantId, principal.userId, saved.created ? "created" : "updated",
            encrypted.method, saved.version, changedFields]
        );
        return {
          version: saved.version,
          method: encrypted.method,
          cardLastFour: encrypted.cardLastFour,
          ibanLastFour: encrypted.ibanLastFour
        };
      }
    }).then(result => {
      response.status(200).json({ status: "saved", ...result });
    }).catch(error => {
      if (error instanceof SellerBankDetailsEncryptionConfigurationError) {
        response.status(503).json({ error: "receiving_details_encryption_unavailable" });
      } else {
        handleOperationError(response, error);
      }
    });
  });

  router.get("/store/profile", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        if (sellerStoreCapability) {
          return sellerStoreCapability.readProfile(transaction, principal);
        }
        const rows = await transaction.query<StoreProfileRow>(
          `SELECT id, name, business_description, business_city, business_delivery_address_ciphertext, public_business_email,
                  public_business_phone, website_url, timezone, currency_code,
                  currency_minor_unit_exponent
             FROM tenants WHERE id = $1`,
          [tenantId]
        );
        return rows[0] ?? null;
      }
    }).then(profile => {
      if (!profile) {
        response.status(404).json({ error: "tenant_not_found" });
        return;
      }
      response.status(200).json({
        store: {
          id: profile.id,
          name: profile.name,
          businessDescription: profile.business_description,
          businessCity: profile.business_city,
          businessDeliveryAddress: decryptBuyerContactField(profile.business_delivery_address_ciphertext, "sellerDeliveryAddress"),
          publicBusinessEmail: profile.public_business_email,
          publicBusinessPhone: profile.public_business_phone,
          websiteUrl: profile.website_url,
          timezone: profile.timezone,
          currencyCode: profile.currency_code,
          currencyMinorUnitExponent: profile.currency_minor_unit_exponent
        }
      });
    }).catch(error => handleOperationError(response, error));
  });

  router.patch("/store/profile", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const body = readBody(request);
    if (!body) {
      response.status(400).json({ error: "invalid_store_profile" });
      return;
    }

    const allowed = new Set([
      "name", "businessDescription", "businessCity", "businessDeliveryAddress", "publicBusinessEmail",
      "publicBusinessPhone", "websiteUrl", "timezone"
    ]);
    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_store_profile_fields" });
      return;
    }

    const updates: { column: string; value: string | null }[] = [];
    for (const key of keys) {
      const raw = body[key];
      if (key === "name") {
        const value = optionalText(raw, 160);
        if (value === undefined || value === null) {
          response.status(400).json({ error: "invalid_store_name" });
          return;
        }
        updates.push({ column: "name", value });
      } else if (key === "businessDescription") {
        const value = optionalText(raw, 500);
        if (value === undefined) {
          response.status(400).json({ error: "invalid_business_description" });
          return;
        }
        updates.push({ column: "business_description", value });
      } else if (key === "businessCity") {
        const value = optionalText(raw, 100);
        if (value === undefined) {
          response.status(400).json({ error: "invalid_business_city" });
          return;
        }
        updates.push({ column: "business_city", value });
      } else if (key === "businessDeliveryAddress") {
        const value = optionalText(raw, 1000);
        if (value === undefined) {
          response.status(400).json({ error: "invalid_business_delivery_address" });
          return;
        }
        updates.push({ column: "business_delivery_address_ciphertext", value });
      } else if (key === "publicBusinessEmail") {
        const value = optionalText(raw, 254);
        if (value === undefined || (value !== null && !validEmail(value))) {
          response.status(400).json({ error: "invalid_public_business_email" });
          return;
        }
        updates.push({ column: "public_business_email", value });
      } else if (key === "publicBusinessPhone") {
        const value = optionalText(raw, 32);
        if (value === undefined) {
          response.status(400).json({ error: "invalid_public_business_phone" });
          return;
        }
        updates.push({ column: "public_business_phone", value });
      } else if (key === "websiteUrl") {
        const value = optionalText(raw, 2048);
        if (value === undefined || (value !== null && !validWebsite(value))) {
          response.status(400).json({ error: "invalid_website_url" });
          return;
        }
        updates.push({ column: "website_url", value });
      } else if (key === "timezone") {
        const value = optionalText(raw, 128);
        if (value === undefined || value === null || !validTimezone(value)) {
          response.status(400).json({ error: "invalid_store_timezone" });
          return;
        }
        updates.push({ column: "timezone", value });
      }
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.settings.manage",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        let updated: boolean;
        const protectedUpdates = updates.map(item => item.column === "business_delivery_address_ciphertext"
          ? { ...item, value: encryptBuyerContactField(item.value, "sellerDeliveryAddress") }
          : item);
        if (sellerStoreCapability) {
          const fieldsByColumn: Record<string, RinovyxSellerStoreProfileUpdateField> = {
            name: "name",
            business_description: "businessDescription",
            business_city: "businessCity",
            business_delivery_address_ciphertext: "businessDeliveryAddressCiphertext",
            public_business_email: "publicBusinessEmail",
            public_business_phone: "publicBusinessPhone",
            website_url: "websiteUrl",
            timezone: "timezone"
          };
          updated = await sellerStoreCapability.updateProfile(
            transaction,
            principal,
            protectedUpdates.map(item => ({ field: fieldsByColumn[item.column]!, value: item.value }))
          );
        } else {
          const assignments = protectedUpdates.map((item, index) => item.column + " = $" + (index + 1) + "::text");
          const values: unknown[] = protectedUpdates.map(item => item.value);
          values.push(tenantId);
          const rows = await transaction.query<{ id: string }>(
            `UPDATE tenants SET ${assignments.join(", ")}
              WHERE id = $${values.length} RETURNING id`,
            values
          );
          updated = rows.length === 1;
        }
        if (!updated) return false;
        await recordRinovyxSellerActivity(transaction, principal, "store.profile.updated");
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "tenant.settings"
        }, transaction);
        return true;
      }
    }).then(updated => {
      if (!updated) response.status(404).json({ error: "tenant_not_found" });
      else response.status(200).json({ status: "updated" });
    }).catch(error => handleOperationError(response, error));
  });

  router.get("/store/products", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const includeArchived = request.query.includeArchived === "true";
    if (request.query.includeArchived !== undefined &&
        request.query.includeArchived !== "true" &&
        request.query.includeArchived !== "false") {
      response.status(400).json({ error: "invalid_include_archived" });
      return;
    }

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "product.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        if (sellerStoreCapability) {
          return sellerStoreCapability.readProducts(transaction, principal, includeArchived);
        }
        return transaction.query<ProductRow>(
          `SELECT p.product_id::text AS product_id, p.name, p.description, p.sku, p.category_code,
                  p.price_minor_units::text AS price_minor_units, p.stock_quantity, p.availability_status,
                  p.archived_at, p.created_at, p.updated_at, t.currency_code,
                  t.currency_minor_unit_exponent
             FROM products p
             JOIN tenants t ON t.id = p.tenant_id
            WHERE p.tenant_id = $1
              AND ($2::boolean OR p.archived_at IS NULL)
            ORDER BY p.created_at DESC, p.product_id DESC
            LIMIT 100`,
          [tenantId, includeArchived]
        );
      }
    }).then(products => {
      response.status(200).json({ products: products.map(serializeProduct) });
    }).catch(error => handleOperationError(response, error));
  });

  router.post("/store/products", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const body = readBody(request);
    if (!body || Object.keys(body).some(key =>
      !["name", "description", "sku", "price", "categoryCode", "stockQuantity"].includes(key))) {
      response.status(400).json({ error: "invalid_product" });
      return;
    }
    const name = optionalText(body.name, 160);
    const description = body.description === undefined ? null : optionalText(body.description, 2000);
    const sku = body.sku === undefined ? null : optionalText(body.sku, 64);
    const categoryCode = body.categoryCode === undefined || body.categoryCode === null
      ? null
      : isRinovyxProductCategoryCode(body.categoryCode)
        ? body.categoryCode
        : undefined;
    const stockQuantity = body.stockQuantity === undefined || body.stockQuantity === null
      ? null
      : Number.isSafeInteger(body.stockQuantity) && (body.stockQuantity as number) >= 0 &&
          (body.stockQuantity as number) <= 2147483647
        ? body.stockQuantity as number
        : undefined;
    if (typeof body.price !== "string" || !/^(0|[1-9][0-9]{0,14})(?:\.[0-9]{1,3})?$/u.test(body.price) ||
        name === undefined || name === null ||
        description === undefined || sku === undefined || categoryCode === undefined || stockQuantity === undefined) {
      response.status(400).json({ error: "invalid_product_fields" });
      return;
    }

    const productId = randomUUID();
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "product.create",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        // Serialize product creation/restoration per tenant so concurrent
        // requests cannot exceed the active-product entitlement.
        const stores = await transaction.query<{
          id: string;
          currency_code: string | null;
          currency_minor_unit_exponent: number | null;
        }>(
          "SELECT id, currency_code, currency_minor_unit_exponent FROM tenants WHERE id = $1 FOR UPDATE",
          [tenantId]
        );
        const store = stores[0];
        if (!store) return { outcome: "not_found" as const };
        const productLimit = getActiveProductLimit(
          tenantId,
          process.env.RINOVYX_PILOT_STORE_IDS
        );
        const activeProducts = await transaction.query<{ active_count: number | string }>(
          "SELECT count(*)::int AS active_count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
          [tenantId]
        );
        const activeCount = Number(activeProducts[0]?.active_count ?? 0);
        if (!Number.isSafeInteger(activeCount) || activeCount < 0) {
          throw new TenantPersistenceError();
        }
        if (activeCount >= productLimit) {
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action",
            outcome: "denied",
            correlationId,
            actorUserId: principal.userId,
            tenantId,
            resourceType: "product.capacity"
          }, transaction);
          return { outcome: "capacity_reached" as const, productLimit };
        }
        if (!store.currency_code || store.currency_minor_unit_exponent === null) {
          return { outcome: "currency_required" as const };
        }
        const priceMinor = parseAmountToMinorUnits(body.price, store.currency_minor_unit_exponent);
        if (priceMinor === null) return { outcome: "invalid_price" as const };
        if (sellerStoreCapability) {
          const product: RinovyxSellerProductCreate = {
            name,
            description,
            sku,
            categoryCode,
            priceMinorUnits: priceMinor.toString(),
            stockQuantity
          };
          await sellerStoreCapability.createProduct(transaction, principal, productId, product);
        } else {
          await transaction.query(
            `INSERT INTO products
               (product_id, tenant_id, name, description, sku, category_code, price_minor_units,
                stock_quantity, availability_status)
             VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [productId, tenantId, name, description, sku, categoryCode, priceMinor.toString(),
             stockQuantity, stockQuantity === 0 ? "out_of_stock" : "active"]
          );
          if (stockQuantity !== null) {
            await transaction.query(
              `INSERT INTO rinovyx_inventory_events
                 (event_id, tenant_id, product_id, actor_user_id,
                  previous_stock_quantity, new_stock_quantity,
                  previous_availability_status, new_availability_status, reason)
               VALUES ($1::uuid, $2, $3::uuid, $4::uuid, NULL, $5, 'active', $6, 'seller_update')`,
              [randomUUID(), tenantId, productId, principal.userId, stockQuantity,
               stockQuantity === 0 ? "out_of_stock" : "active"]
            );
          }
        }
        await recordRinovyxSellerActivity(transaction, principal, "catalogue.product.created");
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "product",
          resourceId: productId
        }, transaction);
        return { outcome: "created" as const };
      }
    }).then(result => {
      if (result.outcome === "not_found") response.status(404).json({ error: "tenant_not_found" });
      else if (result.outcome === "capacity_reached") response.status(409).json({
        error: "active_product_limit_reached",
        activeProductLimit: result.productLimit
      });
      else if (result.outcome === "currency_required") response.status(409).json({ error: "store_currency_required" });
      else if (result.outcome === "invalid_price") response.status(400).json({ error: "invalid_product_price" });
      else response.status(201).json({ productId });
    }).catch(error => handleOperationError(response, error));
  });

  router.patch("/store/products/:productId", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID_PATTERN.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" });
      return;
    }
    const body = readBody(request);
    if (!body) {
      response.status(400).json({ error: "invalid_product" });
      return;
    }
    const allowed = new Set(["name", "description", "sku", "price", "categoryCode"]);
    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_product_fields" });
      return;
    }

    const assignments: string[] = [];
    const values: unknown[] = [];
    const coreUpdates: RinovyxSellerProductUpdate[] = [];
    const coreFieldByColumn = {
      name: "name",
      description: "description",
      sku: "sku",
      category_code: "categoryCode",
      price_minor_units: "priceMinorUnits"
    } as const;
    const pushUpdate = (
      column: keyof typeof coreFieldByColumn,
      value: string | null
    ) => {
      values.push(value);
      assignments.push(column + " = $" + values.length);
      coreUpdates.push({ field: coreFieldByColumn[column], value });
    };
    if (Object.hasOwn(body, "name")) {
      const value = optionalText(body.name, 160);
      if (value === undefined || value === null) {
        response.status(400).json({ error: "invalid_product_name" });
        return;
      }
      pushUpdate("name", value);
    }
    if (Object.hasOwn(body, "description")) {
      const value = optionalText(body.description, 2000);
      if (value === undefined) {
        response.status(400).json({ error: "invalid_product_description" });
        return;
      }
      pushUpdate("description", value);
    }
    if (Object.hasOwn(body, "sku")) {
      const value = optionalText(body.sku, 64);
      if (value === undefined) {
        response.status(400).json({ error: "invalid_product_sku" });
        return;
      }
      pushUpdate("sku", value);
    }
    if (Object.hasOwn(body, "categoryCode")) {
      const value = body.categoryCode === null ? null :
        isRinovyxProductCategoryCode(body.categoryCode)
          ? body.categoryCode : undefined;
      if (value === undefined) {
        response.status(400).json({ error: "invalid_product_category" });
        return;
      }
      pushUpdate("category_code", value);
    }

    if (Object.hasOwn(body, "price") && (typeof body.price !== "string" ||
        !/^(0|[1-9][0-9]{0,14})(?:\.[0-9]{1,3})?$/u.test(body.price))) {
      response.status(400).json({ error: "invalid_product_price" });
      return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "product.update",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        if (Object.hasOwn(body, "price")) {
          const stores = await transaction.query<{
            currency_minor_unit_exponent: number | null;
          }>(
            "SELECT currency_minor_unit_exponent FROM tenants WHERE id = $1",
            [tenantId]
          );
          const exponent = stores[0]?.currency_minor_unit_exponent;
          if (exponent === null || exponent === undefined) return "currency_required" as const;
          const priceMinor = parseAmountToMinorUnits(body.price, exponent);
          if (priceMinor === null) return "invalid_price" as const;
          pushUpdate("price_minor_units", priceMinor.toString());
        }
        let updated: boolean;
        if (sellerStoreCapability) {
          updated = await sellerStoreCapability.updateProduct(
            transaction,
            principal,
            productId,
            coreUpdates
          );
        } else {
          values.push(new Date());
          assignments.push("updated_at = $" + values.length);
          values.push(tenantId, productId);
          const rows = await transaction.query<{ product_id: string }>(
            `UPDATE products SET ${assignments.join(", ")}
              WHERE tenant_id = $${values.length - 1}
                AND product_id = $${values.length}::uuid
            RETURNING product_id::text AS product_id`,
            values
          );
          updated = rows.length === 1;
        }
        if (!updated) return "not_found" as const;
        await recordRinovyxSellerActivity(transaction, principal, "catalogue.product.updated");
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "product",
          resourceId: productId
        }, transaction);
        return "updated" as const;
      }
    }).then(result => {
      if (result === "not_found") response.status(404).json({ error: "product_not_found" });
      else if (result === "currency_required") response.status(409).json({ error: "store_currency_required" });
      else if (result === "invalid_price") response.status(400).json({ error: "invalid_product_price" });
      else response.status(200).json({ status: "updated" });
    }).catch(error => handleOperationError(response, error));
  });

  router.patch("/store/products/:productId/archive", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID_PATTERN.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" });
      return;
    }
    const body = readBody(request);
    if (!body || typeof body.archived !== "boolean" || Object.keys(body).length !== 1) {
      response.status(400).json({ error: "invalid_archive_state" });
      return;
    }
    const archived = body.archived;

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "product.update",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        // Use the same tenant-row lock order as creation to serialize restores.
        const stores = await transaction.query<{ id: string }>(
          "SELECT id FROM tenants WHERE id = $1 FOR UPDATE",
          [tenantId]
        );
        if (stores.length !== 1) return "not_found" as const;
        const current = await transaction.query<{ archived_at: Date | string | null }>(
          `SELECT archived_at FROM products
            WHERE tenant_id = $1 AND product_id = $2::uuid
            FOR UPDATE`,
          [tenantId, productId]
        );
        if (current.length !== 1) return "not_found" as const;
        if (!archived && current[0]!.archived_at !== null) {
          const productLimit = getActiveProductLimit(
            tenantId,
            process.env.RINOVYX_PILOT_STORE_IDS
          );
          const activeProducts = await transaction.query<{ active_count: number | string }>(
            "SELECT count(*)::int AS active_count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
            [tenantId]
          );
          const activeCount = Number(activeProducts[0]?.active_count ?? 0);
          if (!Number.isSafeInteger(activeCount) || activeCount < 0) {
            throw new TenantPersistenceError();
          }
          if (activeCount >= productLimit) {
            await recordSecurityAuditEvent(auditSink, {
              type: "privileged.action",
              outcome: "denied",
              correlationId,
              actorUserId: principal.userId,
              tenantId,
              resourceType: "product.capacity",
              resourceId: productId
            }, transaction);
            return "capacity_reached" as const;
          }
        }
        let updated: boolean;
        if (sellerStoreCapability) {
          updated = await sellerStoreCapability.archiveProduct(
            transaction,
            principal,
            productId,
            archived
          );
        } else {
          const rows = await transaction.query<{ product_id: string }>(
            `UPDATE products
                SET archived_at = CASE WHEN $1::boolean THEN COALESCE(archived_at, now())
                                       ELSE NULL END,
                    updated_at = now()
              WHERE tenant_id = $2 AND product_id = $3::uuid
            RETURNING product_id::text AS product_id`,
            [archived, tenantId, productId]
          );
          updated = rows.length === 1;
        }
        if (!updated) return "not_found" as const;
        await recordRinovyxSellerActivity(transaction, principal, archived ? "catalogue.product.archived" : "catalogue.product.restored");
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "product",
          resourceId: productId
        }, transaction);
        return "updated" as const;
      }
    }).then(updated => {
      if (updated === "not_found") response.status(404).json({ error: "product_not_found" });
      else if (updated === "capacity_reached") response.status(409).json({
        error: "active_product_limit_reached",
        activeProductLimit: getActiveProductLimit(
          tenantId,
          process.env.RINOVYX_PILOT_STORE_IDS
        )
      });
      else response.status(200).json({ status: archived ? "archived" : "restored" });
    }).catch(error => handleOperationError(response, error));
  });



  const productImageBodyErrorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
    if (error && typeof error === "object" && "type" in error && error.type === "entity.too.large") {
      response.status(413).json({ error: "product_image_too_large" });
      return;
    }
    if (error && typeof error === "object" && "type" in error && error.type === "encoding.unsupported") {
      response.status(415).json({ error: "unsupported_product_image_encoding" });
      return;
    }
    next(error);
  };

  const productImageAuthenticationGuard: RequestHandler = (request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };

  const productImageContentTypeGuard: RequestHandler = (request, response, next) => {
    const contentType = (request.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!(PRODUCT_IMAGE_UPLOAD_CONTENT_TYPES as readonly string[]).includes(contentType)) {
      response.status(415).json({ error: "unsupported_product_image_type" });
      return;
    }
    next();
  };

  router.post(
    "/store/products/:productId/image",
    productImageAuthenticationGuard,
    productImageContentTypeGuard,
    express.raw({ type: [...PRODUCT_IMAGE_UPLOAD_CONTENT_TYPES], limit: "10mb", inflate: false }),
    productImageBodyErrorHandler,
    (request: Request, response: ExpressResponse): void => {
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("X-Content-Type-Options", "nosniff");
      const principal = getAuthenticatedPrincipal(request);
      if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
      const tenantId = readTenantSelector(request, response);
      if (!tenantId) return;
      const productId = request.params.productId;
      if (typeof productId !== "string" || !UUID_PATTERN.test(productId)) {
        response.status(400).json({ error: "invalid_product_id" });
        return;
      }
      if (!Buffer.isBuffer(request.body)) {
        response.status(400).json({ error: "invalid_product_image_body" });
        return;
      }
      const bytes = request.body as Buffer;
      const detectedContentType = detectProductImageContentType(bytes);
      const suppliedContentType = (request.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (!detectedContentType || detectedContentType !== suppliedContentType) {
        response.status(400).json({ error: "invalid_product_image_content" });
        return;
      }
      const normalizedBytes = normalizeRinovyxProductPng(bytes);
      if (!normalizedBytes) {
        response.status(400).json({ error: "unsafe_or_unsupported_product_image" });
        return;
      }
      const normalizedContentType = "image/png";
      const storage = createProductImageStorage();
      if (!storage) { response.status(503).json({ error: "private_object_storage_unavailable" }); return; }

      const correlationId = randomUUID();
      void runAuthorizedTenantOperation({
        pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
        permission: "product.update",
        audit: { sink: auditSink, correlationId },
        execute: async transaction => {
          const products = await transaction.query<{ product_id: string }>(
            `SELECT product_id::text AS product_id FROM products
              WHERE tenant_id = $1 AND product_id = $2::uuid AND archived_at IS NULL`,
            [tenantId, productId]
          );
          return products.length === 1;
        }
      }).then(async productExists => {
        if (!productExists) { response.status(404).json({ error: "product_not_found" }); return; }
        const objectKey = `product-images/${randomUUID()}`;
        let uploadVerified = false;
        try {
          const uploadUrl = storage.createUploadUrl(objectKey, 300);
          const uploadResponse = await fetch(uploadUrl.url, {
            method: "PUT",
            headers: { "Content-Type": normalizedContentType, "Cache-Control": "private, no-store, max-age=0" },
            body: Uint8Array.from(normalizedBytes),
            redirect: "error",
            signal: AbortSignal.timeout(10_000)
          });
          if (!uploadResponse.ok) throw new Error("Private object upload failed.");
          const headUrl = storage.createHeadUrl(objectKey, 60);
          const headResponse = await fetch(headUrl.url, {
            method: "HEAD", redirect: "error", signal: AbortSignal.timeout(10_000)
          });
          const storedLength = Number(headResponse.headers.get("content-length"));
          const storedType = (headResponse.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
          const storedCacheControl = (headResponse.headers.get("cache-control") ?? "").toLowerCase();
          if (!headResponse.ok || storedLength !== normalizedBytes.length || storedType !== normalizedContentType ||
              !storedCacheControl.includes("no-store")) {
            throw new Error("Private object verification failed.");
          }
          uploadVerified = true;
        } catch {
          // Persist cleanup intent; never delete directly when a commit or object reference may be uncertain.
          await enqueueProductImageCleanup(
            principal, tenantId, productId, objectKey, "upload_verification_failed"
          ).catch(() => false);
          response.status(503).json({ error: "private_product_image_upload_unavailable" });
          return;
        }

        try {
          const saved = await runAuthorizedTenantOperation({
            pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
            permission: "product.update",
            audit: { sink: auditSink, correlationId },
            execute: async transaction => {
              const products = await transaction.query<{ product_id: string }>(
                `SELECT product_id::text AS product_id FROM products
                  WHERE tenant_id = $1 AND product_id = $2::uuid AND archived_at IS NULL
                  FOR UPDATE`,
                [tenantId, productId]
              );
              if (products.length !== 1) return { outcome: "not_found" as const };
              // Serialize all image writes for this tenant. A product-row lock alone
              // cannot prevent concurrent uploads to two different products from
              // racing past the aggregate store quota.
              await transaction.query(
                "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))",
                [tenantId]
              );
              const previous = await transaction.query<{ object_key: string; byte_size: string | number }>(
                `SELECT object_key, byte_size::text AS byte_size FROM rinovyx_private_product_images
                  WHERE tenant_id = $1 AND product_id = $2::uuid FOR UPDATE`,
                [tenantId, productId]
              );
              const usage = await transaction.query<{ used_bytes: string }>(
                `SELECT COALESCE(SUM(byte_size), 0)::text AS used_bytes
                   FROM rinovyx_private_product_images
                  WHERE tenant_id = $1`,
                [tenantId]
              );
              const currentUsage = BigInt(usage[0]?.used_bytes ?? "0");
              const replacedBytes = BigInt(previous[0]?.byte_size ?? "0");
              const nextUsage = currentUsage - replacedBytes + BigInt(normalizedBytes.length);
              if (nextUsage > BigInt(PRODUCT_IMAGE_STORE_QUOTA_BYTES)) {
                await recordSecurityAuditEvent(auditSink, {
                  type: "privileged.action", outcome: "denied", correlationId,
                  actorUserId: principal.userId, tenantId,
                  resourceType: "product.image", resourceId: productId
                }, transaction);
                return { outcome: "quota_exceeded" as const, usedBytes: currentUsage.toString() };
              }
              const rows = await transaction.query<{ asset_id: string }>(
                `INSERT INTO rinovyx_private_product_images
                   (asset_id, tenant_id, product_id, object_key, content_type, byte_size, sha256)
                 VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7)
                 ON CONFLICT (tenant_id, product_id) DO UPDATE
                   SET asset_id = EXCLUDED.asset_id, object_key = EXCLUDED.object_key,
                       content_type = EXCLUDED.content_type, byte_size = EXCLUDED.byte_size,
                       sha256 = EXCLUDED.sha256, updated_at = clock_timestamp()
                 RETURNING asset_id::text AS asset_id`,
                [randomUUID(), tenantId, productId, objectKey, normalizedContentType, normalizedBytes.length,
                 createHash("sha256").update(normalizedBytes).digest()]
              );
              if (rows.length !== 1) throw new TenantPersistenceError();
              await recordSecurityAuditEvent(auditSink, {
                type: "privileged.action", outcome: "succeeded", correlationId,
                actorUserId: principal.userId, tenantId,
                resourceType: "product.image", resourceId: productId
              }, transaction);
              return { outcome: "saved" as const, previousObjectKey: previous[0]?.object_key ?? null, usedBytes: nextUsage.toString() };
            }
          });
          if (saved.outcome === "not_found") {
            await enqueueProductImageCleanup(
              principal, tenantId, productId, objectKey, "upload_commit_uncertain"
            ).catch(() => false);
            response.status(404).json({ error: "product_not_found" });
            return;
          }
          if (saved.outcome === "quota_exceeded") {
            await enqueueProductImageCleanup(
              principal, tenantId, productId, objectKey, "store_quota_exceeded"
            ).catch(() => false);
            response.status(409).json({
              error: "store_image_quota_exceeded",
              quotaBytes: PRODUCT_IMAGE_STORE_QUOTA_BYTES,
              usedBytes: saved.usedBytes
            });
            return;
          }
          // The database trigger queues a replaced object in the same transaction
          // that commits the new metadata reference.
          response.status(200).json({ status: "ready", contentType: normalizedContentType, byteSize: normalizedBytes.length, usedBytes: saved.usedBytes, quotaBytes: PRODUCT_IMAGE_STORE_QUOTA_BYTES });
        } catch (error) {
          if (uploadVerified) {
            await enqueueProductImageCleanup(
              principal, tenantId, productId, objectKey, "upload_commit_uncertain"
            ).catch(() => false);
          }
          handleOperationError(response, error);
        }
      }).catch(error => handleOperationError(response, error));
    }
  );

  router.get("/store/products/:productId/image", (request: Request, response: ExpressResponse): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID_PATTERN.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" });
      return;
    }
    const storage = createProductImageStorage();
    if (!storage) { response.status(503).json({ error: "private_object_storage_unavailable" }); return; }

    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "product.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        const rows = await transaction.query<{
          object_key: string; content_type: string; byte_size: number | string; sha256: Buffer;
        }>(
          `SELECT image.object_key, image.content_type, image.byte_size, image.sha256
             FROM rinovyx_private_product_images image
             JOIN products product
               ON product.tenant_id = image.tenant_id AND product.product_id = image.product_id
            WHERE image.tenant_id = $1 AND image.product_id = $2::uuid`,
          [tenantId, productId]
        );
        return rows[0] ?? null;
      }
    }).then(async image => {
      if (!image) { response.status(404).json({ error: "product_image_not_found" }); return; }
      try {
        const signed = storage.createDownloadUrl(image.object_key, 120);
        const objectResponse = await fetch(signed.url, {
          method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000)
        });
        if (!objectResponse.ok) throw new Error("Private product image read failed.");
        const contentLengthHeader = objectResponse.headers.get("content-length");
        if (!contentLengthHeader || !/^[1-9][0-9]{0,6}$/u.test(contentLengthHeader)) {
          throw new Error("Private product image content length is invalid.");
        }
        const storedLength = Number(contentLengthHeader);
        const expectedBytes = Number(image.byte_size);
        const storedType = (objectResponse.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        if (!Number.isSafeInteger(expectedBytes) || storedLength !== expectedBytes ||
            storedType !== image.content_type || !Buffer.isBuffer(image.sha256) || image.sha256.length !== 32) {
          throw new Error("Private product image metadata mismatch.");
        }
        const bytes = await readBoundedPrivateImageResponse(objectResponse, expectedBytes);
        if (bytes.length !== storedLength ||
            !createHash("sha256").update(bytes).digest().equals(image.sha256) ||
            detectProductImageContentType(bytes) !== image.content_type) {
          throw new Error("Private product image integrity check failed.");
        }
        response.status(200);
        response.setHeader("Content-Type", image.content_type);
        response.setHeader("Content-Length", String(bytes.length));
        response.setHeader("Content-Disposition", "inline; filename=\"product-image\"");
        response.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
        response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        response.send(bytes);
      } catch {
        response.status(503).json({ error: "private_product_image_read_unavailable" });
      }
    }).catch(error => handleOperationError(response, error));
  });

  router.get("/store/storefront", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const baseDomain = process.env.RINOVYX_BASE_DOMAIN?.trim().toLowerCase();
    if (!baseDomain || baseDomain.length > 253 || baseDomain.includes(":")) {
      response.status(503).json({ error: "storefront_domain_not_configured" });
      return;
    }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        if (sellerStoreCapability) return sellerStoreCapability.readStorefront(transaction, principal);
        const rows = await transaction.query<{
          storefront_slug: string | null;
          storefront_status: "draft" | "published" | "suspended";
          storefront_published_at: Date | string | null;
        }>(
          "SELECT storefront_slug, storefront_status, storefront_published_at FROM tenants WHERE id = $1",
          [tenantId]
        );
        return rows[0] ?? null;
      }
    }).then(storefront => {
      if (!storefront) { response.status(404).json({ error: "tenant_not_found" }); return; }
      response.status(200).json({
        storefront: {
          slug: storefront.storefront_slug,
          status: storefront.storefront_status,
          url: storefront.storefront_slug ? `https://${storefront.storefront_slug}.${baseDomain}` : null,
          publishedAt: storefront.storefront_published_at === null
            ? null : toIsoString(storefront.storefront_published_at)
        }
      });
    }).catch(error => handleOperationError(response, error));
  });

  router.patch("/store/storefront", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const body = readBody(request);
    if (!body || Object.keys(body).length !== 1 || typeof body.slug !== "string" ||
        !isValidRinovyxStorefrontSlug(body.slug)) {
      response.status(400).json({ error: "invalid_storefront_slug" });
      return;
    }
    const slug = body.slug;
    const baseDomain = process.env.RINOVYX_BASE_DOMAIN?.trim().toLowerCase();
    if (!baseDomain || baseDomain.length > 253 || baseDomain.includes(":")) {
      response.status(503).json({ error: "storefront_domain_not_configured" });
      return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.settings.manage", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        let result: "not_found" | "not_editable" | "updated";
        if (sellerStoreCapability) {
          result = await sellerStoreCapability.configureStorefront(transaction, principal, slug);
        } else {
          const rows = await transaction.query<{ storefront_status: string }>(
            "SELECT storefront_status FROM tenants WHERE id = $1 FOR UPDATE", [tenantId]
          );
          if (!rows[0]) return "not_found" as const;
          if (rows[0].storefront_status !== "draft") return "not_editable" as const;
          const updated = await transaction.query<{ storefront_slug: string }>(
            "UPDATE tenants SET storefront_slug = $1 WHERE id = $2 AND storefront_status = 'draft' RETURNING storefront_slug",
            [slug, tenantId]
          );
          if (updated.length !== 1) return "not_editable" as const;
          result = "updated";
        }
        if (result !== "updated") return result;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "tenant.storefront", resourceId: slug
        }, transaction);
        return "updated" as const;
      }
    }).then(result => {
      if (result === "not_found") response.status(404).json({ error: "tenant_not_found" });
      else if (result === "not_editable") response.status(409).json({ error: "storefront_not_editable" });
      else response.status(200).json({
        status: "draft",
        slug,
        url: `https://${slug}.${baseDomain}`
      });
    }).catch(error => {
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        response.status(409).json({ error: "storefront_slug_unavailable" });
        return;
      }
      handleOperationError(response, error);
    });
  });


  router.post("/store/storefront/publish", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    if (request.body && Object.keys(request.body as object).length > 0) {
      response.status(400).json({ error: "invalid_publish_request" });
      return;
    }
    const baseDomain = process.env.RINOVYX_BASE_DOMAIN?.trim().toLowerCase();
    if (!baseDomain || baseDomain.length > 253 || baseDomain.includes(":")) {
      response.status(503).json({ error: "storefront_domain_not_configured" });
      return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.settings.manage", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        let result: RinovyxStorefrontPublishResult;
        const contactProfile = sellerStoreCapability
          ? await sellerStoreCapability.readProfile(transaction, principal)
          : (await transaction.query<{
              business_city: string | null;
              public_business_phone: string | null;
              business_delivery_address_ciphertext: string | null;
            }>(
              "SELECT business_city, public_business_phone, business_delivery_address_ciphertext FROM tenants WHERE id = $1 FOR UPDATE",
              [tenantId]
            ))[0] ?? null;
        if (!contactProfile?.business_city ||
            !contactProfile.public_business_phone ||
            !contactProfile.business_delivery_address_ciphertext) {
          return "seller_contact_required" as const;
        }
        if (sellerStoreCapability) {
          result = await sellerStoreCapability.publishStorefront(transaction, principal);
        } else {
          const stores = await transaction.query<{
            storefront_slug: string | null;
            storefront_status: string;
            currency_code: string | null;
          }>(
            "SELECT storefront_slug, storefront_status, currency_code FROM tenants WHERE id = $1 FOR UPDATE",
            [tenantId]
          );
          const store = stores[0];
          if (!store) return "not_found" as const;
          if (!store.storefront_slug || !isValidRinovyxStorefrontSlug(store.storefront_slug)) {
            return "slug_required" as const;
          }
          if (store.storefront_status === "published") return "already_published" as const;
          if (store.storefront_status !== "draft") return "not_publishable" as const;
          if (!store.currency_code) return "currency_required" as const;
          const acceptances = await transaction.query<{ policy_version: string }>(
            "SELECT policy_version FROM rinovyx_store_commission_policy_acceptances WHERE tenant_id = $1 AND policy_version = $2",
            [tenantId, RINOVYX_COMMISSION_POLICY_V10_VERSION]
          );
          if (acceptances.length !== 1) return "policy_acceptance_required" as const;
          const products = await transaction.query<{ active_count: number; unclassified_count: number }>(
            `SELECT count(*)::int AS active_count,
                    count(*) FILTER (WHERE category_code IS NULL)::int AS unclassified_count
               FROM products WHERE tenant_id = $1 AND archived_at IS NULL`,
            [tenantId]
          );
          const activeCount = Number(products[0]?.active_count ?? 0);
          const unclassifiedCount = Number(products[0]?.unclassified_count ?? 0);
          if (!Number.isSafeInteger(activeCount) || !Number.isSafeInteger(unclassifiedCount)) {
            throw new TenantPersistenceError();
          }
          if (activeCount < 1) return "products_required" as const;
          if (unclassifiedCount > 0) return "product_categories_required" as const;
          await transaction.query(
            "UPDATE tenants SET storefront_status = 'published', storefront_published_at = now() WHERE id = $1",
            [tenantId]
          );
          result = { outcome: "published", slug: store.storefront_slug };
        }
        if (typeof result === "object") {
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action", outcome: "succeeded", correlationId,
            actorUserId: principal.userId, tenantId,
            resourceType: "tenant.storefront", resourceId: result.slug
          }, transaction);
        }
        return result;
      }
    }).then(result => {
      if (result === "not_found") response.status(404).json({ error: "tenant_not_found" });
      else if (result === "slug_required") response.status(409).json({ error: "storefront_slug_required" });
      else if (result === "already_published") response.status(200).json({ status: "published" });
      else if (result === "not_publishable") response.status(409).json({ error: "storefront_not_publishable" });
      else if (result === "currency_required") response.status(409).json({ error: "store_currency_required" });
      else if (result === "policy_acceptance_required") response.status(409).json({ error: "commission_policy_acceptance_required" });
      else if (result === "products_required") response.status(409).json({ error: "active_products_required" });
      else if (result === "product_categories_required") response.status(409).json({ error: "product_categories_required" });
      else if (result === "seller_contact_required") response.status(409).json({ error: "seller_contact_required_before_publish" });
      else response.status(200).json({
        status: "published",
        url: `https://${result.slug}.${baseDomain}`
      });
    }).catch(error => handleOperationError(response, error));
  });

  router.post("/store/storefront/unpublish", (request: Request, response: ExpressResponse): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    if (request.body && Object.keys(request.body as object).length > 0) {
      response.status(400).json({ error: "invalid_unpublish_request" });
      return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.settings.manage", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        let result: { readonly updated: boolean; readonly slug: string | null };
        if (sellerStoreCapability) {
          result = await sellerStoreCapability.unpublishStorefront(transaction, principal);
        } else {
          const rows = await transaction.query<{ storefront_slug: string | null }>(
            "UPDATE tenants SET storefront_status = 'draft', storefront_published_at = NULL WHERE id = $1 AND storefront_status = 'published' RETURNING storefront_slug",
            [tenantId]
          );
          result = { updated: rows.length === 1, slug: rows[0]?.storefront_slug ?? null };
        }
        if (!result.updated) return false;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "tenant.storefront",
          ...(result.slug ? { resourceId: result.slug } : {})
        }, transaction);
        return true;
      }
    }).then(updated => {
      if (!updated) response.status(409).json({ error: "storefront_not_published" });
      else response.status(200).json({ status: "draft" });
    }).catch(error => handleOperationError(response, error));
  });

  return router;
}
