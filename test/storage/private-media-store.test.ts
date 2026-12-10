import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FilesystemPrivateMediaStore } from "../../src/storage/private-media-store.js";

async function* chunks(...values: string[]): AsyncGenerator<Uint8Array> {
  for (const value of values) yield Buffer.from(value, "utf8");
}

describe("FilesystemPrivateMediaStore", () => {
  it("fails closed on Windows where POSIX private-directory permissions cannot be guaranteed", async () => {
    if (process.platform !== "win32") return;
    await expect(FilesystemPrivateMediaStore.create("C:\\\\rinovyx-media", true))
      .rejects.toThrow("POSIX owner-only permission enforcement");
  });

  it.skipIf(process.platform === "win32")("rejects a symlink as the private media root", async () => {
    const parent = await mkdtemp(join(tmpdir(), "rinovyx-media-link-"));
    const target = join(parent, "target");
    const alias = join(parent, "alias");
    await mkdir(target, { mode: 0o700 });
    await symlink(target, alias);
    try {
      await expect(FilesystemPrivateMediaStore.create(alias, true))
        .rejects.toThrow("real directories with owner-only permissions");
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("requires an explicitly confirmed absolute private durable volume", async () => {
    await expect(FilesystemPrivateMediaStore.create("/tmp/rinovyx-media", false))
      .rejects.toThrow("confirmed absolute private durable-volume path");
    await expect(FilesystemPrivateMediaStore.create("relative/path", true))
      .rejects.toThrow("confirmed absolute private durable-volume path");
  });

  it.skipIf(process.platform === "win32")("streams bytes into quarantine, then promotes to a private clean object", async () => {
    const root = await mkdtemp(join(tmpdir(), "rinovyx-media-"));
    const canonicalRoot = await realpath(root);
    try {
      const store = await FilesystemPrivateMediaStore.create(canonicalRoot, true);
      const stored = await store.putQuarantined(chunks("image-", "payload"), 1024);
      expect(stored.byteSize).toBe(13);
      expect(stored.sha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(await readFile(join(canonicalRoot, "quarantine", stored.objectKey), "utf8"))
        .toBe("image-payload");

      await store.promoteClean(stored.objectKey);
      await expect(stat(join(canonicalRoot, "quarantine", stored.objectKey))).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(join(canonicalRoot, "clean", stored.objectKey), "utf8")).toBe("image-payload");
      await store.delete(stored.objectKey);
      await expect(stat(join(canonicalRoot, "clean", stored.objectKey))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("removes a partial quarantine object when the streamed size limit is exceeded", async () => {
    const root = await mkdtemp(join(tmpdir(), "rinovyx-media-"));
    const canonicalRoot = await realpath(root);
    try {
      const store = await FilesystemPrivateMediaStore.create(canonicalRoot, true);
      await expect(store.putQuarantined(chunks("1234", "5678"), 5))
        .rejects.toThrow("media_too_large");
      const files = await import("node:fs/promises").then(fs => fs.readdir(join(canonicalRoot, "quarantine")));
      expect(files).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("rejects non-UUID object keys instead of accepting filesystem paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "rinovyx-media-"));
    const canonicalRoot = await realpath(root);
    try {
      const store = await FilesystemPrivateMediaStore.create(canonicalRoot, true);
      expect(() => store.openClean("../../etc/passwd")).toThrow("Invalid private media object key");
      await expect(store.delete("../../etc/passwd")).rejects.toThrow("Invalid private media object key");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
