import { randomUUID, createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdir, open as openFile, realpath, rename, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface StoredPrivateMedia {
  readonly objectKey: string;
  readonly byteSize: number;
  readonly sha256: string;
}

export interface PrivateMediaStore {
  putQuarantined(source: AsyncIterable<Uint8Array>, maxBytes: number): Promise<StoredPrivateMedia>;
  openQuarantined(objectKey: string): Readable;
  promoteClean(objectKey: string): Promise<void>;
  openClean(objectKey: string): Readable;
  delete(objectKey: string): Promise<void>;
}

const OBJECT_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

async function ensurePrivateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) {
    throw new Error("Private media directories must be real directories with owner-only permissions.");
  }
}

/**
 * Opt-in adapter for a dedicated, durable private volume.
 * It is never enabled by a default path. Operators must supply an absolute
 * mounted-volume path and prove durability, encryption, backup and single-writer
 * semantics before enabling it in a managed-host environment.
 */
export class FilesystemPrivateMediaStore implements PrivateMediaStore {
  private constructor(private readonly root: string) {}

  static async create(rootPath: string, durableVolumeConfirmed: boolean): Promise<FilesystemPrivateMediaStore> {
    if (!durableVolumeConfirmed || !isAbsolute(rootPath) || resolve(rootPath) === "/" ||
        rootPath.trim() !== rootPath) {
      throw new TypeError("A confirmed absolute private durable-volume path is required.");
    }
    if (process.platform === "win32") {
      throw new TypeError("Filesystem private media storage requires POSIX owner-only permission enforcement; Windows is unsupported.");
    }
    await ensurePrivateDirectory(rootPath);
    const rootStat = await lstat(rootPath);
    if (rootStat.isSymbolicLink()) throw new TypeError("Private media root cannot be a symlink.");
    // Canonicalize the path instead of rejecting normal OS aliases such as
    // macOS /var -> /private/var. The final root itself must still be a real,
    // owner-only directory.
    const root = await realpath(rootPath);
    const canonicalRootStat = await lstat(root);
    if (!canonicalRootStat.isDirectory() || canonicalRootStat.isSymbolicLink() ||
        (canonicalRootStat.mode & 0o077) !== 0) {
      throw new TypeError("Canonical private media root must be an owner-only directory.");
    }
    const publicRoot = await realpath(resolve(process.cwd(), "public"));
    if (root === publicRoot || root.startsWith(publicRoot + sep)) {
      throw new TypeError("Private media root cannot be inside the public web directory.");
    }
    await ensurePrivateDirectory(join(root, "quarantine"));
    await ensurePrivateDirectory(join(root, "clean"));
    return new FilesystemPrivateMediaStore(root);
  }

  async putQuarantined(source: AsyncIterable<Uint8Array>, maxBytes: number): Promise<StoredPrivateMedia> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new TypeError("Invalid media size ceiling.");
    const objectKey = randomUUID();
    const path = join(this.root, "quarantine", objectKey);
    const hash = createHash("sha256");
    let byteSize = 0;
    const meter = new Transform({
      transform(chunk: Buffer | string, _encoding, callback) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        byteSize += bytes.byteLength;
        if (byteSize > maxBytes) {
          callback(new Error("media_too_large"));
          return;
        }
        hash.update(bytes);
        callback(null, bytes);
      }
    });
    try {
      await pipeline(
        Readable.from(source),
        meter,
        createWriteStream(path, { flags: "wx", mode: 0o600 })
      );
      const file = await openFile(path, "r+");
      try { await file.sync(); } finally { await file.close(); }
      return { objectKey, byteSize, sha256: hash.digest("hex") };
    } catch (error) {
      await unlink(path).catch(() => undefined);
      throw error;
    }
  }

  openQuarantined(objectKey: string): Readable {
    this.assertKey(objectKey);
    return createReadStream(join(this.root, "quarantine", objectKey));
  }

  async promoteClean(objectKey: string): Promise<void> {
    this.assertKey(objectKey);
    await rename(
      join(this.root, "quarantine", objectKey),
      join(this.root, "clean", objectKey)
    );
  }

  openClean(objectKey: string): Readable {
    this.assertKey(objectKey);
    return createReadStream(join(this.root, "clean", objectKey));
  }

  async delete(objectKey: string): Promise<void> {
    this.assertKey(objectKey);
    await Promise.all([
      unlink(join(this.root, "quarantine", objectKey)).catch(() => undefined),
      unlink(join(this.root, "clean", objectKey)).catch(() => undefined)
    ]);
  }

  private assertKey(objectKey: string): void {
    if (!OBJECT_KEY.test(objectKey)) throw new TypeError("Invalid private media object key.");
  }
}
