import {
  normalizeProductImageInWorker,
  ProductImageRejectedError
} from "./product-image-engine.js";

interface WorkerRequest {
  readonly inputBase64: string;
}

function isWorkerRequest(value: unknown): value is WorkerRequest {
  return Boolean(value && typeof value === "object" &&
    "inputBase64" in value && typeof (value as { inputBase64?: unknown }).inputBase64 === "string");
}

let handled = false;
let responseDelivered = false;

// Do not leave native decoding orphaned if the application parent disappears.
process.on("disconnect", () => {
  if (!responseDelivered) process.exit(1);
});

process.on("message", async (message: unknown) => {
  if (handled) return;
  handled = true;

  let response:
    | { readonly ok: true; readonly bytesBase64: string; readonly width: number; readonly height: number }
    | { readonly ok: false; readonly reason: string };

  try {
    if (!isWorkerRequest(message)) {
      throw new ProductImageRejectedError("decode_failed");
    }
    const input = Buffer.from(message.inputBase64, "base64");
    const image = await normalizeProductImageInWorker(input);
    response = {
      ok: true,
      bytesBase64: image.bytes.toString("base64"),
      width: image.width,
      height: image.height
    };
  } catch (error) {
    response = {
      ok: false,
      reason: error instanceof ProductImageRejectedError ? error.reason : "decode_failed"
    };
  }

  if (!process.connected || typeof process.send !== "function") {
    process.exitCode = 1;
    return;
  }
  process.send(response, sendError => {
    responseDelivered = true;
    if (sendError) process.exitCode = 1;
    if (process.connected) process.disconnect();
  });
});
