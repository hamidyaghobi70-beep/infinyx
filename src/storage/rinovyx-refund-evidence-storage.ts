import { createHash } from "node:crypto";
import {
  createPrivateObjectStorage,
  readPrivateObjectStorageConfig
} from "./private-object-storage.js";

export const REFUND_EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;
export const REFUND_EVIDENCE_CONTENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp"
] as const;

export type RefundEvidenceContentType = typeof REFUND_EVIDENCE_CONTENT_TYPES[number];

export interface StoredRefundEvidence {
  readonly objectKey: string;
  readonly contentType: RefundEvidenceContentType;
  readonly sizeBytes: number;
  readonly sha256: string;
}

function detectContentType(bytes: Buffer): RefundEvidenceContentType | null {
  if (bytes.length < 12 || bytes.length > REFUND_EVIDENCE_MAX_BYTES) return null;
  if (bytes.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])) &&
      bytes.subarray(-8).equals(Buffer.from([0x00,0x00,0x00,0x00,0x49,0x45,0x4e,0x44]))) return "image/png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" &&
      bytes.readUInt32LE(4) + 8 === bytes.length) return "image/webp";
  return null;
}

function privateStorageFromEnvironment() {
  if (process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED !== "true") return null;
  const configuration = readPrivateObjectStorageConfig();
  if (!configuration) return null;
  try { return createPrivateObjectStorage(configuration); }
  catch { return null; }
}

/** Returns readiness without exposing provider credentials or making a network request. */
export function isRinovyxRefundEvidenceStorageConfigured(): boolean {
  return privateStorageFromEnvironment() !== null;
}

/**
 * Server-side only. Uploads refund bank evidence to the already-attested private
 * S3-compatible bucket, verifies the stored object with HEAD, and returns only
 * opaque metadata for persistence. Never return a signed URL to a browser.
 */
export async function storeRinovyxRefundEvidence(
  refundId: string,
  bytes: Buffer,
  declaredContentType: string
): Promise<StoredRefundEvidence | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(refundId) ||
      !Buffer.isBuffer(bytes) || bytes.length < 12 || bytes.length > REFUND_EVIDENCE_MAX_BYTES) return null;

  const detected = detectContentType(bytes);
  if (!detected || detected !== declaredContentType) return null;
  const storage = privateStorageFromEnvironment();
  if (!storage) return null;

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const objectKey = `refund-evidence/${refundId}/${sha256}`;
  try {
    const put = storage.createUploadUrl(objectKey, 300);
    const putResponse = await fetch(put.url, {
      method: "PUT",
      headers: { "content-type": detected },
      body: new Uint8Array(bytes),
      redirect: "error",
      signal: AbortSignal.timeout(15_000)
    });
    if (!putResponse.ok) throw new Error("Refund evidence upload failed.");

    const head = storage.createHeadUrl(objectKey, 60);
    const headResponse = await fetch(head.url, {
      method: "HEAD",
      redirect: "error",
      signal: AbortSignal.timeout(10_000)
    });
    const storedLength = Number(headResponse.headers.get("content-length"));
    const storedType = headResponse.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (!headResponse.ok || storedLength !== bytes.length || storedType !== detected) {
      throw new Error("Refund evidence storage verification failed.");
    }
    return { objectKey, contentType: detected, sizeBytes: bytes.length, sha256 };
  } catch {
    // Do not delete here: the deterministic key may already be referenced by a
    // committed retry. The caller must reconcile the exact key against the
    // database while holding the evidence-ID advisory lock before cleanup.
    return null;
  }
}


/**
 * Server-side compensating cleanup for a deterministic refund evidence object.
 * Returns false on any uncertain storage outcome; callers must retain/reconcile
 * rather than assume that the object was deleted.
 */
export async function deleteRinovyxRefundEvidence(objectKey: string): Promise<boolean> {
  const keyParts = objectKey.split("/");
  if (keyParts.length !== 3 || keyParts[0] !== "refund-evidence" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(keyParts[1] ?? "") ||
      !/^[a-f0-9]{64}$/u.test(keyParts[2] ?? "")) return false;
  const storage = privateStorageFromEnvironment();
  if (!storage) return false;
  try {
    const deletion = storage.createDeleteUrl(objectKey, 60);
    const response = await fetch(deletion.url, {
      method: "DELETE",
      redirect: "error",
      signal: AbortSignal.timeout(10_000)
    });
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}

/** Private server-side read; callers must authorize and audit before invoking. */
export async function readRinovyxRefundEvidence(
  objectKey: string,
  expectedSizeBytes: number,
  expectedSha256: string
): Promise<Buffer | null> {
  const keyParts = objectKey.split("/");
  if (keyParts.length !== 3 || keyParts[0] !== "refund-evidence" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(keyParts[1] ?? "") ||
      !/^[a-f0-9]{64}$/u.test(keyParts[2] ?? "") ||
      !Number.isSafeInteger(expectedSizeBytes) || expectedSizeBytes < 1 ||
      expectedSizeBytes > REFUND_EVIDENCE_MAX_BYTES ||
      !/^[a-f0-9]{64}$/u.test(expectedSha256)) return null;
  const storage = privateStorageFromEnvironment();
  if (!storage) return null;
  try {
    const signed = storage.createDownloadUrl(objectKey, 60);
    const response = await fetch(signed.url, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok || Number(response.headers.get("content-length")) !== expectedSizeBytes) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        const chunk = Buffer.from(item.value);
        total += chunk.length;
        if (total > expectedSizeBytes || total > REFUND_EVIDENCE_MAX_BYTES) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock();
    }
    const result = Buffer.concat(chunks, total);
    if (result.length !== expectedSizeBytes ||
        createHash("sha256").update(result).digest("hex") !== expectedSha256) return null;
    return result;
  } catch {
    return null;
  }
}
