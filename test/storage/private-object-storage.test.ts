import { describe, expect, it } from "vitest";
import {
  createPrivateObjectStorage,
  readPrivateObjectStorageConfig
} from "../../src/storage/private-object-storage.js";

const config = {
  endpoint: "https://storage.example.test",
  bucket: "private-assets",
  accessKeyId: "test-access",
  secretAccessKey: "test-secret",
  region: "eu-central-1"
};

describe("private S3-compatible object URL signing", () => {
  it("creates deterministic, short-lived PUT URLs for opaque object keys", () => {
    const storage = createPrivateObjectStorage(config);
    const result = storage.createUploadUrl(
      "tenant-opaque/receipt-opaque/file.webp",
      300,
      new Date("2026-12-13T00:00:00.000Z")
    );
    const url = new URL(result.url);
    expect(url.protocol).toBe("https:");
    expect(url.pathname).toBe("/private-assets/tenant-opaque/receipt-opaque/file.webp");
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/u);
    expect(url.searchParams.get("X-Amz-Signature")).toBe("3d7f84942db0931de0521c44640b18a35f76c5eb9ea7366eafab6964f9c7aaf7");
    expect(result.expiresAt).toBe("2026-12-13T00:05:00.000Z");
  });

  it("creates GET URLs with a separate short expiry", () => {
    const result = createPrivateObjectStorage(config).createDownloadUrl(
      "tenant-opaque/image-opaque.webp",
      120,
      new Date("2026-12-13T00:00:00.000Z")
    );
    expect(new URL(result.url).searchParams.get("X-Amz-Expires")).toBe("120");
    expect(result.expiresAt).toBe("2026-12-13T00:02:00.000Z");
  });

  it.each(["../secret", "/absolute/key", "tenant//object", "tenant\\\\object", "tenant/..", "tenant/has space", "tenant/line\\nbreak", "tenant/" + "x".repeat(129), "x".repeat(513)])(
    "rejects unsafe object key %s",
    key => {
      expect(() => createPrivateObjectStorage(config).createUploadUrl(key)).toThrow();
    }
  );

  it.each([0, 901, 1.5])("rejects an invalid presigned URL lifetime: %s seconds", seconds => {
    expect(() => createPrivateObjectStorage(config).createUploadUrl(
      "tenant-opaque/file.webp",
      seconds
    )).toThrow();
  });

  it("rejects insecure or malformed provider endpoints", () => {
    expect(() => createPrivateObjectStorage({ ...config, endpoint: "http://storage.example.test" })).toThrow();
    expect(() => createPrivateObjectStorage({ ...config, endpoint: "https://user:pass@storage.example.test" })).toThrow();
    expect(() => createPrivateObjectStorage({ ...config, endpoint: "https://storage.example.test/custom-prefix" })).toThrow();
  });

  it("fails closed until every provider setting and explicit private-bucket confirmation are present", () => {
    const providerSettings = {
      RINOVYX_OBJECT_STORAGE_ENDPOINT: config.endpoint,
      RINOVYX_OBJECT_STORAGE_BUCKET: config.bucket,
      RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID: config.accessKeyId,
      RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY: config.secretAccessKey,
      RINOVYX_OBJECT_STORAGE_REGION: config.region
    };

    expect(readPrivateObjectStorageConfig({})).toBeNull();
    expect(readPrivateObjectStorageConfig(providerSettings)).toBeNull();
    expect(readPrivateObjectStorageConfig({
      ...providerSettings,
      RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED: "false"
    })).toBeNull();
    expect(readPrivateObjectStorageConfig({
      ...providerSettings,
      RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED: "TRUE"
    })).toBeNull();
    expect(readPrivateObjectStorageConfig({
      ...providerSettings,
      RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED: "true"
    })).toEqual(config);
  });

  it("creates a short-lived signed HEAD URL for post-upload object verification", () => {
    const storage = createPrivateObjectStorage(config);
    const head = storage.createHeadUrl(
      "buyer-receipts/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002",
      60,
      new Date("2026-12-13T00:00:00.000Z")
    );
    const get = storage.createDownloadUrl(
      "buyer-receipts/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002",
      60,
      new Date("2026-12-13T00:00:00.000Z")
    );
    const url = new URL(head.url);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/u);
    expect(head.url).not.toBe(get.url);
    expect(head.expiresAt).toBe("2026-12-13T00:01:00.000Z");
  });


  it("creates a signed DELETE URL for private orphan cleanup", () => {
    const result = createPrivateObjectStorage(config).createDeleteUrl(
      "buyer-receipts/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002",
      60,
      new Date("2026-12-13T00:00:00.000Z")
    );
    expect(new URL(result.url).searchParams.get("X-Amz-Expires")).toBe("60");
    expect(new URL(result.url).searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/u);
  });

});