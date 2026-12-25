import { createPrivateObjectStorage, readPrivateObjectStorageConfig } from "./private-object-storage.js";

export function isRinovyxProductImageStorageConfigured(): boolean {
  const configuration = readPrivateObjectStorageConfig();
  if (!configuration || process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED !== "true") return false;
  try { createPrivateObjectStorage(configuration); return true; }
  catch { return false; }
}

function privateStorageFromEnvironment() {
  const configuration = readPrivateObjectStorageConfig();
  if (!configuration || process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED !== "true") return null;
  try { return createPrivateObjectStorage(configuration); }
  catch { return null; }
}

/** Server-side idempotent deletion; 404 means the private object is already absent. */
export async function deleteRinovyxProductImageObject(objectKey: string): Promise<boolean> {
  if (!/^product-images\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(objectKey)) {
    return false;
  }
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
