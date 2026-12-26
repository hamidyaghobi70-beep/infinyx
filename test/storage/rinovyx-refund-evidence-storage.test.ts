import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  REFUND_EVIDENCE_MAX_BYTES,
  deleteRinovyxRefundEvidence,
  isRinovyxRefundEvidenceStorageConfigured,
  readRinovyxRefundEvidence,
  storeRinovyxRefundEvidence
} from "../../src/storage/rinovyx-refund-evidence-storage.js";

const envKeys = [
  "RINOVYX_OBJECT_STORAGE_ENDPOINT",
  "RINOVYX_OBJECT_STORAGE_BUCKET",
  "RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID",
  "RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY",
  "RINOVYX_OBJECT_STORAGE_REGION",
  "RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED"
] as const;
const previous = new Map(envKeys.map(key => [key, process.env[key]]));
const refundId = "10000000-0000-4000-8000-000000000001";
const config = {
  RINOVYX_OBJECT_STORAGE_ENDPOINT: "https://storage.example.test",
  RINOVYX_OBJECT_STORAGE_BUCKET: "private-assets",
  RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID: "test-access",
  RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY: "test-secret",
  RINOVYX_OBJECT_STORAGE_REGION: "eu-central-1",
  RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED: "true"
};
const pdf = Buffer.from("%PDF-1.7\n1234567890\n%%EOF");

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of envKeys) {
    const value = previous.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("private refund evidence storage", () => {
  it("reports readiness only when attestation and private storage credentials are valid", () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    expect(isRinovyxRefundEvidenceStorageConfigured()).toBe(true);
    process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = "false";
    expect(isRinovyxRefundEvidenceStorageConfigured()).toBe(false);
  });
  it("fails closed unless the private bucket has an explicit operator attestation", async () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = "false";
    const fetch = vi.spyOn(globalThis, "fetch");
    expect(await storeRinovyxRefundEvidence(refundId, pdf, "application/pdf")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects unsupported, mismatched, oversized and malformed uploads before storage access", async () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    const fetch = vi.spyOn(globalThis, "fetch");
    expect(await storeRinovyxRefundEvidence(refundId, pdf, "image/png")).toBeNull();
    expect(await storeRinovyxRefundEvidence("not-a-uuid", pdf, "application/pdf")).toBeNull();
    expect(await storeRinovyxRefundEvidence(refundId, Buffer.alloc(REFUND_EVIDENCE_MAX_BYTES + 1), "application/pdf")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not claim cleanup when the PUT response is lost", async () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("PUT response lost"));
    expect(await storeRinovyxRefundEvidence(refundId, pdf, "application/pdf")).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "PUT", redirect: "error" });
  });

  it("retains an uploaded object when HEAD verification times out", async () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockRejectedValueOnce(new Error("HEAD timed out"));
    expect(await storeRinovyxRefundEvidence(refundId, pdf, "application/pdf")).toBeNull();
    expect(fetch.mock.calls.map(call => call[1]?.method)).toEqual(["PUT", "HEAD"]);
  });

  it("uploads to an opaque private key and requires matching HEAD metadata", async () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, {
        status: 200,
        headers: { "content-length": String(pdf.length), "content-type": "application/pdf" }
      }));
    const stored = await storeRinovyxRefundEvidence(refundId, pdf, "application/pdf");
    expect(stored).toMatchObject({
      contentType: "application/pdf",
      sizeBytes: pdf.length,
      sha256: createHash("sha256").update(pdf).digest("hex")
    });
    expect(stored?.objectKey).toMatch(/^refund-evidence\/10000000-0000-4000-8000-000000000001\/[a-f0-9]{64}$/u);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "PUT" });
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({ method: "HEAD" });
  });

  it("leaves a failed HEAD verification for database reconciliation instead of deleting a possibly committed retry", async () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, {
        status: 200,
        headers: { "content-length": "1", "content-type": "application/pdf" }
      }));
    expect(await storeRinovyxRefundEvidence(refundId, pdf, "application/pdf")).toBeNull();
    // The route owns the evidence-ID lock and must check the exact deterministic
    // key against committed database evidence before deciding whether to delete.
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(call => call[1]?.method)).toEqual(["PUT", "HEAD"]);
  });

  it("deletes only a canonical private refund evidence key and reports uncertain failures", async () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    const key = "refund-evidence/" + refundId + "/" + "a".repeat(64);
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await deleteRinovyxRefundEvidence(key)).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "DELETE", redirect: "error" });
    fetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await deleteRinovyxRefundEvidence(key)).toBe(false);
    fetch.mockRejectedValueOnce(new Error("DELETE timed out"));
    expect(await deleteRinovyxRefundEvidence(key)).toBe(false);
    expect(await deleteRinovyxRefundEvidence("refund-evidence/not-a-uuid/not-a-digest")).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("returns bytes only when the stored SHA-256 and exact size match", async () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    const digest = createHash("sha256").update(pdf).digest("hex");
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(pdf, {
      status: 200,
      headers: { "content-length": String(pdf.length), "content-type": "application/pdf" }
    }));
    expect(await readRinovyxRefundEvidence(
      `refund-evidence/10000000-0000-4000-8000-000000000001/${digest}`,
      pdf.length,
      digest
    )).toEqual(pdf);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "GET", cache: "no-store" });
  });

  it("rejects readback when the digest does not match", async () => {
    for (const [key, value] of Object.entries(config)) process.env[key] = value;
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(pdf, {
      status: 200,
      headers: { "content-length": String(pdf.length), "content-type": "application/pdf" }
    }));
    expect(await readRinovyxRefundEvidence(
      `refund-evidence/10000000-0000-4000-8000-000000000001/${"a".repeat(64)}`,
      pdf.length,
      "0".repeat(64)
    )).toBeNull();
  });
});
