import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteRinovyxProductImageObject, isRinovyxProductImageStorageConfigured } from "../../src/storage/rinovyx-product-image-storage.js";

const key = "product-images/0f10b5c6-1c88-4a2d-8a5d-ef4e2f8f95f2";

function configurePrivateStorage() {
  vi.stubEnv("RINOVYX_OBJECT_STORAGE_ENDPOINT", "https://storage.example.test");
  vi.stubEnv("RINOVYX_OBJECT_STORAGE_BUCKET", "private-assets");
  vi.stubEnv("RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID", "test-access");
  vi.stubEnv("RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY", "test-secret");
  vi.stubEnv("RINOVYX_OBJECT_STORAGE_REGION", "eu-central-1");
  vi.stubEnv("RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED", "true");
}

describe("RINOVYX private product image storage adapter", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("fails closed until every storage setting and private-bucket attestation exists", () => {
    expect(isRinovyxProductImageStorageConfigured()).toBe(false);
    configurePrivateStorage();
    expect(isRinovyxProductImageStorageConfigured()).toBe(true);
  });

  it("treats a provider 404 as an already-completed idempotent deletion", async () => {
    configurePrivateStorage();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(deleteRinovyxProductImageObject(key)).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "DELETE", redirect: "error" });
  });

  it("retains a failed delete for durable retry", async () => {
    configurePrivateStorage();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await expect(deleteRinovyxProductImageObject(key)).resolves.toBe(false);
  });

  it("rejects malformed or non-product-image object keys before network access", async () => {
    configurePrivateStorage();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(deleteRinovyxProductImageObject("refund-evidence/anything")).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
