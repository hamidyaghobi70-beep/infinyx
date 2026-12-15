import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readFile, realpath, unlink } from "node:fs/promises";
import path from "node:path";

export interface PrivateBlobStoreOptions {
  /** Absolute, administrator-controlled directory on the application host. */
  readonly rootDirectory: string;
  readonly maxObjectBytes?: number;
}

export interface PrivateBlobInput {
  readonly tenantId: string;
  readonly objectId: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

export interface PrivateBlobMetadata {
  readonly tenantId: string;
  readonly objectId: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface PrivateBlobReadMetadata {
  readonly tenantId: string;
  readonly objectId: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface PrivateBlobReadResult {
  /** Content type remains authoritative in the PostgreSQL metadata row. */
  readonly metadata: PrivateBlobReadMetadata;
  readonly bytes: Buffer;
}

const DEFAULT_MAX_OBJECT_BYTES = 25 * 1024 * 1024;
const CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "application/pdf"
]);
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;

function validateIdentifier(value: string, label: string): void {
  if (typeof value !== "string" || !IDENTIFIER.test(value)) {
    throw new TypeError(`${label} is invalid.`);
  }
}

function validateContentType(value: string): void {
  if (typeof value !== "string" || !CONTENT_TYPES.has(value)) {
    throw new TypeError("Private blob content type is not allowed.");
  }
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function metadataPath(root: string, tenantId: string, objectId: string): string {
  const tenantNamespace = createHash("sha256").update(tenantId, "utf8").digest("hex");
  return path.join(root, tenantNamespace, objectId);
}

function comparableDirectoryPath(value: string): string {
  let normalized = path.normalize(value);
  if (process.platform === "win32") {
    if (normalized.startsWith("\\\\?\\")) normalized = normalized.slice(4);
    return normalized.toLowerCase();
  }
  return normalized;
}

async function assertRealDirectory(directory: string): Promise<void> {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error("Private blob storage path is not a real directory.");
  }
  if (comparableDirectoryPath(await realpath(directory)) !== comparableDirectoryPath(directory)) {
    throw new Error("Private blob storage path resolves through a symbolic link.");
  }
}

async function syncDirectory(directory: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(directory, constants.O_RDONLY);
    await handle.sync();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EINVAL" && code !== "ENOTSUP" && code !== "EISDIR") throw error;
  } finally {
    await handle?.close();
  }
}

/**
 * Private, tenant-namespaced filesystem blob store.
 *
 * The root directory must be provisioned by the host administrator and must
 * not be writable by untrusted users. Files are created with 0600 permissions
 * using a same-directory temporary file and an atomic no-overwrite hard link.
 * PostgreSQL remains the authority for ownership and metadata.
 */
export function createLocalPrivateBlobStore(options: PrivateBlobStoreOptions) {
  if (!options || typeof options.rootDirectory !== "string" ||
      !path.isAbsolute(options.rootDirectory) ||
      options.rootDirectory === path.parse(options.rootDirectory).root) {
    throw new TypeError("Private blob root must be a non-root absolute directory.");
  }
  const maxObjectBytes = options.maxObjectBytes ?? DEFAULT_MAX_OBJECT_BYTES;
  if (!Number.isSafeInteger(maxObjectBytes) || maxObjectBytes < 1 ||
      maxObjectBytes > 1024 * 1024 * 1024) {
    throw new TypeError("Private blob size limit is invalid.");
  }
  const root = path.resolve(options.rootDirectory);

  async function ensureRoot(): Promise<void> {
    await mkdir(root, { recursive: true, mode: 0o700 });
    await assertRealDirectory(root);
  }

  async function ensureTenantDirectory(tenantId: string): Promise<string> {
    const directory = path.join(root, createHash("sha256").update(tenantId, "utf8").digest("hex"));
    await mkdir(directory, { mode: 0o700 });
    await assertRealDirectory(directory);
    return directory;
  }

  return Object.freeze({
    async put(input: PrivateBlobInput): Promise<PrivateBlobMetadata> {
      validateIdentifier(input.tenantId, "Tenant identifier");
      validateIdentifier(input.objectId, "Object identifier");
      validateContentType(input.contentType);
      if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength < 1 ||
          input.bytes.byteLength > maxObjectBytes) {
        throw new TypeError("Private blob size is invalid.");
      }

      await ensureRoot();
      const directory = await ensureTenantDirectory(input.tenantId);
      const target = metadataPath(root, input.tenantId, input.objectId);
      const temporary = path.join(directory, `.tmp-${randomUUID()}`);
      const bytes = Buffer.from(input.bytes);
      const file = await open(temporary, "wx", 0o600);
      try {
        await file.writeFile(bytes);
        await file.sync();
      } catch (error) {
        await file.close();
        await unlink(temporary).catch(() => undefined);
        throw error;
      }
      await file.close();

      try {
        await link(temporary, target);
        await syncDirectory(directory);
      } finally {
        await unlink(temporary).catch(() => undefined);
      }

      return Object.freeze({
        tenantId: input.tenantId,
        objectId: input.objectId,
        contentType: input.contentType,
        sizeBytes: bytes.byteLength,
        sha256: digest(bytes)
      });
    },

    async get(tenantId: string, objectId: string): Promise<PrivateBlobReadResult | null> {
      validateIdentifier(tenantId, "Tenant identifier");
      validateIdentifier(objectId, "Object identifier");
      await ensureRoot();
      const directory = path.join(root, createHash("sha256").update(tenantId, "utf8").digest("hex"));
      try {
        await assertRealDirectory(directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      const target = metadataPath(root, tenantId, objectId);
      let info;
      try {
        info = await lstat(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > maxObjectBytes) {
        throw new Error("Private blob file metadata is invalid.");
      }
      const bytes = await readFile(target);
      if (bytes.byteLength !== info.size) throw new Error("Private blob changed during read.");
      return {
        metadata: Object.freeze({
          tenantId,
          objectId,
          sizeBytes: bytes.byteLength,
          sha256: digest(bytes)
        }),
        bytes
      };
    },

    async delete(tenantId: string, objectId: string): Promise<boolean> {
      validateIdentifier(tenantId, "Tenant identifier");
      validateIdentifier(objectId, "Object identifier");
      await ensureRoot();
      const directory = path.join(root, createHash("sha256").update(tenantId, "utf8").digest("hex"));
      try {
        await assertRealDirectory(directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
      const target = metadataPath(root, tenantId, objectId);
      let info;
      try {
        info = await lstat(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
      if (!info.isFile() || info.isSymbolicLink()) {
        throw new Error("Refusing to delete a non-regular private blob.");
      }
      await unlink(target);
      await syncDirectory(directory);
      return true;
    }
  });
}
