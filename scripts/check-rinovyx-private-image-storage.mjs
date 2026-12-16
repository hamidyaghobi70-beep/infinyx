import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import {
  createPrivateObjectStorage,
  readPrivateObjectStorageConfig
} from "../dist/storage/private-object-storage.js";

const config = readPrivateObjectStorageConfig();
if (!config) {
  console.log("SKIP: live RINOVYX object-storage credentials are not configured in this CI environment.");
  process.exit(0);
}

const storage = createPrivateObjectStorage(config);
const objectKey = `rinovyx-image-engine-smoke/${randomUUID()}`;
const bytes = await sharp({
  create: {
    width: 24,
    height: 16,
    channels: 4,
    background: { r: 32, g: 120, b: 220, alpha: 0.7 }
  }
}).webp({ quality: 80 }).toBuffer();
const expectedHash = createHash("sha256").update(bytes).digest("hex");
const timeout = () => AbortSignal.timeout(10_000);
let attemptedUpload = false;

try {
  const putUrl = storage.createUploadUrl(objectKey, 120);
  attemptedUpload = true;
  const put = await fetch(putUrl.url, {
    method: "PUT",
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "private, no-store, max-age=0"
    },
    body: Uint8Array.from(bytes),
    redirect: "error",
    signal: timeout()
  });
  if (!put.ok) throw new Error("Live private storage smoke upload failed.");

  const headUrl = storage.createHeadUrl(objectKey, 60);
  const head = await fetch(headUrl.url, { method: "HEAD", redirect: "error", signal: timeout() });
  if (!head.ok ||
      head.headers.get("content-length") !== String(bytes.length) ||
      (head.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase() !== "image/webp" ||
      !(head.headers.get("cache-control") ?? "").toLowerCase().includes("no-store")) {
    throw new Error("Live private storage smoke HEAD verification failed.");
  }

  const getUrl = storage.createDownloadUrl(objectKey, 60);
  const get = await fetch(getUrl.url, { method: "GET", redirect: "error", signal: timeout() });
  if (!get.ok || get.headers.get("content-length") !== String(bytes.length)) {
    throw new Error("Live private storage smoke signed read failed.");
  }
  const readback = Buffer.from(await get.arrayBuffer());
  if (readback.length !== bytes.length ||
      createHash("sha256").update(readback).digest("hex") !== expectedHash ||
      readback.subarray(0, 4).toString("ascii") !== "RIFF" ||
      readback.toString("ascii", 8, 12) !== "WEBP") {
    throw new Error("Live private storage smoke readback integrity failed.");
  }

  const anonymousUrl = new URL(putUrl.url);
  anonymousUrl.search = "";
  const anonymousRead = await fetch(anonymousUrl, {
    method: "GET",
    redirect: "error",
    signal: timeout()
  });
  if (anonymousRead.status === 200) {
    throw new Error("Live storage bucket exposes an anonymously readable product object.");
  }
  if (![401, 403, 404].includes(anonymousRead.status)) {
    throw new Error(`Unexpected anonymous object-read status: ${anonymousRead.status}`);
  }

  console.log("PASS: live S3-compatible upload, HEAD, signed GET, SHA-256, and anonymous-read denial verified.");
} finally {
  if (attemptedUpload) {
    const deleteUrl = storage.createDeleteUrl(objectKey, 60);
    const deleted = await fetch(deleteUrl.url, {
      method: "DELETE",
      redirect: "error",
      signal: timeout()
    });
    if (!deleted.ok) throw new Error("Live storage smoke object cleanup failed.");
  }
}
