import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalPrivateBlobStore } from "../../src/storage/local-private-blob-store.js";

const roots: string[] = [];
async function createRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rinovyx-private-blobs-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

describe("local private tenant-scoped blob store", () => {
  it("writes atomically and returns verifiable metadata without exposing a filesystem path", async () => {
    const root = await createRoot();
    const store = createLocalPrivateBlobStore({ rootDirectory: root });
    const bytes = Buffer.from("synthetic product image bytes");
    const result = await store.put({
      tenantId: "tenant-a",
      objectId: "object-001",
      contentType: "image/webp",
      bytes
    });
    expect(result).toEqual({
      tenantId: "tenant-a",
      objectId: "object-001",
      contentType: "image/webp",
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex")
    });
    const loaded = await store.get("tenant-a", "object-001");
    expect(loaded?.bytes).toEqual(bytes);
    expect(loaded?.metadata.sha256).toBe(result.sha256);
    expect(loaded?.metadata).not.toHaveProperty("contentType");
    expect(JSON.stringify(result)).not.toContain(root);
  });

  it("isolates identical object identifiers across tenants", async () => {
    const store = createLocalPrivateBlobStore({ rootDirectory: await createRoot() });
    await store.put({ tenantId: "tenant-a", objectId: "same-id", contentType: "image/png", bytes: Buffer.from("A") });
    await store.put({ tenantId: "tenant-b", objectId: "same-id", contentType: "image/png", bytes: Buffer.from("B") });
    expect((await store.get("tenant-a", "same-id"))?.bytes.toString()).toBe("A");
    expect((await store.get("tenant-b", "same-id"))?.bytes.toString()).toBe("B");
  });

  it("stores multiple distinct objects in the same tenant namespace", async () => {
    const store = createLocalPrivateBlobStore({ rootDirectory: await createRoot() });
    await store.put({ tenantId: "tenant-a", objectId: "first", contentType: "image/png", bytes: Buffer.from("A") });
    await store.put({ tenantId: "tenant-a", objectId: "second", contentType: "image/png", bytes: Buffer.from("B") });
    expect((await store.get("tenant-a", "first"))?.bytes.toString()).toBe("A");
    expect((await store.get("tenant-a", "second"))?.bytes.toString()).toBe("B");
  });

  it("does not overwrite an existing object and reports duplicate identifiers", async () => {
    const store = createLocalPrivateBlobStore({ rootDirectory: await createRoot() });
    const input = { tenantId: "tenant-a", objectId: "immutable", contentType: "application/pdf", bytes: Buffer.from("first") };
    await store.put(input);
    await expect(store.put({ ...input, bytes: Buffer.from("second") })).rejects.toMatchObject({ code: "EEXIST" });
    expect((await store.get("tenant-a", "immutable"))?.bytes.toString()).toBe("first");
  });

  it("rejects unsafe identifiers, unsupported media and oversized payloads", async () => {
    const store = createLocalPrivateBlobStore({ rootDirectory: await createRoot(), maxObjectBytes: 8 });
    await expect(store.put({ tenantId: "../tenant", objectId: "x", contentType: "image/png", bytes: Buffer.from("x") })).rejects.toThrow();
    await expect(store.put({ tenantId: "tenant", objectId: "../x", contentType: "image/png", bytes: Buffer.from("x") })).rejects.toThrow();
    await expect(store.put({ tenantId: "tenant", objectId: "x", contentType: "text/html", bytes: Buffer.from("x") })).rejects.toThrow();
    await expect(store.put({ tenantId: "tenant", objectId: "x", contentType: "image/png", bytes: Buffer.from("123456789") })).rejects.toThrow();
    await expect(store.get("tenant", "../x")).rejects.toThrow();
  });

  it("refuses a symbolic-link tenant directory", async () => {
    const root = await createRoot();
    const outside = await createRoot();
    const store = createLocalPrivateBlobStore({ rootDirectory: root });
    const namespace = createHash("sha256").update("tenant-a").digest("hex");
    await symlink(outside, path.join(root, namespace), "dir");
    await expect(store.put({
      tenantId: "tenant-a",
      objectId: "object",
      contentType: "image/jpeg",
      bytes: Buffer.from("image")
    })).rejects.toThrow();
    await expect(readFile(path.join(outside, "object"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("deletes only an existing regular object and returns false for missing objects", async () => {
    const store = createLocalPrivateBlobStore({ rootDirectory: await createRoot() });
    await store.put({ tenantId: "tenant-a", objectId: "delete-me", contentType: "image/avif", bytes: Buffer.from("x") });
    await expect(store.delete("tenant-a", "delete-me")).resolves.toBe(true);
    await expect(store.delete("tenant-a", "delete-me")).resolves.toBe(false);
    await expect(store.get("tenant-a", "delete-me")).resolves.toBeNull();
  });

  it("allows a real storage root beneath a trusted symlinked ancestor", async () => {
    const realParent = await createRoot();
    const aliasParent = path.join(os.tmpdir(), \`rinovyx-parent-alias-\${Date.now()}-\${Math.random().toString(16).slice(2)}\`);
    await symlink(realParent, aliasParent, "dir");
    roots.push(aliasParent);
    const store = createLocalPrivateBlobStore({ rootDirectory: path.join(aliasParent, "storage-root") });
    await expect(store.put({
      tenantId: "tenant-a",
      objectId: "ancestor-link",
      contentType: "image/png",
      bytes: Buffer.from("x")
    })).resolves.toMatchObject({ objectId: "ancestor-link" });
    await expect(store.get("tenant-a", "ancestor-link")).resolves.toMatchObject({
      bytes: Buffer.from("x")
    });
  });

  it("rejects a root directory that resolves through a symbolic link", async () => {
    const realRoot = await createRoot();
    const alias = path.join(os.tmpdir(), \`rinovyx-root-alias-\${Date.now()}-\${Math.random().toString(16).slice(2)}\`);
    await symlink(realRoot, alias, "dir");
    roots.push(alias);
    const store = createLocalPrivateBlobStore({ rootDirectory: alias });
    await expect(store.put({
      tenantId: "tenant-a",
      objectId: "object",
      contentType: "image/png",
      bytes: Buffer.from("x")
    })).rejects.toThrow();
  });
});