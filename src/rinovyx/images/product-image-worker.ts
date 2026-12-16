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

function isAcknowledgement(value: unknown): boolean {
  return Boolean(value && typeof value === "object" &&
    "acknowledge" in value && (value as { acknowledge?: unknown }).acknowledge === true);
}

let handled = false;
let responseDelivered = false;
let acknowledgementReceived = false;
let sendCompleted = false;

function disconnectAfterAcknowledgedDelivery(): void {
  if (responseDelivered && acknowledgementReceived && sendCompleted && process.connected) {
    process.disconnect();
  }
}

// A disconnect is expected only after response delivery, acknowledgement, and
// send completion. Any earlier disconnect means the parent disappeared before
// the protocol completed; exit even if the response was already sent.
process.on("disconnect", () => {
  process.exit(responseDelivered && acknowledgementReceived && sendCompleted ? 0 : 1);
});

process.once("message", async (message: unknown) => {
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

  // Register the acknowledgement listener before sending the response so a
  // fast parent cannot race the listener installation.
  process.once("message", acknowledgement => {
    if (!isAcknowledgement(acknowledgement)) {
      process.exit(1);
      return;
    }
    acknowledgementReceived = true;
    disconnectAfterAcknowledgedDelivery();
  });

  process.send(response, sendError => {
    responseDelivered = true;
    if (sendError) {
      process.exitCode = 1;
      if (process.connected) process.disconnect();
      return;
    }
    sendCompleted = true;
    disconnectAfterAcknowledgedDelivery();
  });
});
