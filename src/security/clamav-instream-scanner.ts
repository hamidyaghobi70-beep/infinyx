import { createConnection, type Socket } from "node:net";

export type MalwareScanResult =
  | { readonly status: "clean"; readonly engine: "clamav" }
  | { readonly status: "infected"; readonly engine: "clamav"; readonly signature: string }
  | { readonly status: "unavailable"; readonly engine: "clamav"; readonly reason: "connect_failed" | "timeout" | "protocol_error" | "aborted" }
  | { readonly status: "too_large"; readonly engine: "clamav"; readonly maxBytes: number };

export interface MalwareScanner {
  scan(source: AsyncIterable<Uint8Array>, signal?: AbortSignal): Promise<MalwareScanResult>;
}

export interface ClamAvInstreamOptions {
  readonly host: string;
  readonly port: number;
  readonly connectTimeoutMs?: number;
  readonly scanTimeoutMs?: number;
  readonly maxBytes?: number;
  readonly maxChunkBytes?: number;
}

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_CHUNK_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = 4096;

function isValidOptions(options: ClamAvInstreamOptions): boolean {
  return typeof options.host === "string" && options.host.trim().length > 0 &&
    Number.isInteger(options.port) && options.port >= 1 && options.port <= 65535 &&
    Number.isInteger(options.connectTimeoutMs ?? 3000) &&
    (options.connectTimeoutMs ?? 3000) >= 100 &&
    Number.isInteger(options.scanTimeoutMs ?? 15000) &&
    (options.scanTimeoutMs ?? 15000) >= 100 &&
    Number.isSafeInteger(options.maxBytes ?? DEFAULT_MAX_BYTES) &&
    (options.maxBytes ?? DEFAULT_MAX_BYTES) >= 1 &&
    Number.isInteger(options.maxChunkBytes ?? DEFAULT_CHUNK_BYTES) &&
    (options.maxChunkBytes ?? DEFAULT_CHUNK_BYTES) >= 1024 &&
    (options.maxChunkBytes ?? DEFAULT_CHUNK_BYTES) <= 1024 * 1024;
}

function waitForDrain(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    const onDrain = (): void => { cleanup(); resolve(); };
    const onError = (error: Error): void => { cleanup(); reject(error); };
    const cleanup = (): void => {
      socket.off("drain", onDrain);
      socket.off("error", onError);
    };
    socket.once("drain", onDrain);
    socket.once("error", onError);
  });
}

function frame(chunk: Uint8Array): Buffer {
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32BE(chunk.byteLength, 0);
  return Buffer.concat([header, Buffer.from(chunk)]);
}

function parseResponse(raw: Buffer): MalwareScanResult {
  const response = raw.toString("utf8").replace(/\0+$/u, "").trim();
  const match = /^stream:\s*(.*?)\s*(OK|FOUND|ERROR)$/iu.exec(response);
  if (!match) return { status: "unavailable", engine: "clamav", reason: "protocol_error" };
  if (match[2]!.toUpperCase() === "OK") {
    return { status: "clean", engine: "clamav" };
  }
  if (match[2]!.toUpperCase() === "FOUND") {
    const signature = match[1]!.trim().slice(0, 256);
    return signature
      ? { status: "infected", engine: "clamav", signature }
      : { status: "unavailable", engine: "clamav", reason: "protocol_error" };
  }
  return { status: "unavailable", engine: "clamav", reason: "protocol_error" };
}

/**
 * ClamAV clamd INSTREAM adapter.
 * The source is streamed in bounded chunks; the entire upload is never
 * buffered by this adapter. Only an explicit "stream: OK" is clean.
 */
export class ClamAvInstreamScanner implements MalwareScanner {
  private readonly connectTimeoutMs: number;
  private readonly scanTimeoutMs: number;
  private readonly maxBytes: number;
  private readonly maxChunkBytes: number;

  constructor(private readonly options: ClamAvInstreamOptions) {
    if (!isValidOptions(options)) throw new TypeError("Invalid ClamAV INSTREAM configuration.");
    this.connectTimeoutMs = options.connectTimeoutMs ?? 3000;
    this.scanTimeoutMs = options.scanTimeoutMs ?? 15000;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.maxChunkBytes = options.maxChunkBytes ?? DEFAULT_CHUNK_BYTES;
  }

  async scan(source: AsyncIterable<Uint8Array>, signal?: AbortSignal): Promise<MalwareScanResult> {
    if (signal?.aborted) return { status: "unavailable", engine: "clamav", reason: "aborted" };

    let socket: Socket | undefined;
    let responseBytes = Buffer.alloc(0);
    let responseResolve: ((result: MalwareScanResult) => void) | undefined;
    let responseReject: ((error: Error) => void) | undefined;
    let settled = false;
    let scanTimer: ReturnType<typeof setTimeout> | undefined;
    const iterator = source[Symbol.asyncIterator]();
    const responsePromise = new Promise<MalwareScanResult>((resolve, reject) => {
      responseResolve = resolve;
      responseReject = reject;
    });
    const finish = (result: MalwareScanResult): void => {
      if (settled) return;
      settled = true;
      responseResolve?.(result);
    };
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      responseReject?.(error);
    };
    const abort = (): void => {
      socket?.destroy();
      fail(new Error("aborted"));
    };

    try {
      socket = createConnection({ host: this.options.host, port: this.options.port });
      socket.setNoDelay(true);
      const connected = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          socket?.destroy();
          reject(new Error("connect_timeout"));
        }, this.connectTimeoutMs);
        const onConnect = (): void => { clearTimeout(timer); cleanup(); resolve(); };
        const onError = (error: Error): void => { clearTimeout(timer); cleanup(); reject(error); };
        const onAbort = (): void => { clearTimeout(timer); cleanup(); socket?.destroy(); reject(new Error("aborted")); };
        const cleanup = (): void => {
          socket?.off("connect", onConnect);
          socket?.off("error", onError);
          signal?.removeEventListener("abort", onAbort);
        };
        socket!.once("connect", onConnect);
        socket!.once("error", onError);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
      await connected;
      if (signal?.aborted) throw new Error("aborted");

      const cleanup = (): void => {
        if (scanTimer) clearTimeout(scanTimer);
        signal?.removeEventListener("abort", abort);
      };
      scanTimer = setTimeout(() => {
        socket?.destroy();
        fail(new Error("scan_timeout"));
      }, this.scanTimeoutMs);
      socket.on("data", data => {
        responseBytes = Buffer.concat([responseBytes, Buffer.from(data)]);
        if (responseBytes.byteLength > MAX_RESPONSE_BYTES) {
          fail(new Error("protocol_error"));
          socket?.destroy();
          return;
        }
        if (responseBytes.includes(0)) {
          cleanup();
          finish(parseResponse(responseBytes));
          socket?.destroy();
        }
      });
      socket.once("end", () => { cleanup(); finish(parseResponse(responseBytes)); });
      socket.once("error", error => { cleanup(); fail(error); });
      socket.once("close", () => {
        cleanup();
        if (!settled) finish(parseResponse(responseBytes));
      });
      signal?.addEventListener("abort", abort, { once: true });

      socket.write(Buffer.from("zINSTREAM\\0", "ascii"));
      let totalBytes = 0;
      while (true) {
        if (signal?.aborted) throw new Error("aborted");
        // Race every source read against the scan result so a timeout, abort,
        // or early daemon failure cannot leave the upload loop blocked forever.
        const next = await Promise.race([
          iterator.next(),
          responsePromise.then(
            () => { throw new Error("scan_finished_early"); },
            error => { throw error; }
          )
        ]);
        if (next.done) break;
        const input = next.value;
        if (!(input instanceof Uint8Array)) throw new Error("invalid_chunk");
        totalBytes += input.byteLength;
        if (totalBytes > this.maxBytes) {
          cleanup();
          socket.destroy();
          return { status: "too_large", engine: "clamav", maxBytes: this.maxBytes };
        }
        for (let offset = 0; offset < input.byteLength; offset += this.maxChunkBytes) {
          const chunk = input.subarray(offset, Math.min(offset + this.maxChunkBytes, input.byteLength));
          if (!socket.write(frame(chunk))) await Promise.race([
            waitForDrain(socket),
            responsePromise.then(
              () => { throw new Error("scan_finished_early"); },
              error => { throw error; }
            )
          ]);
        }
      }
      const terminator = Buffer.alloc(4);
      socket.write(terminator);
      socket.end();
      return await responsePromise;
    } catch (error) {
      socket?.destroy();
      const reason = signal?.aborted || (error instanceof Error && error.message === "aborted")
        ? "aborted"
        : error instanceof Error && error.message === "scan_timeout"
          ? "timeout"
          : error instanceof Error && error.message === "protocol_error"
            ? "protocol_error"
            : "connect_failed";
      return { status: "unavailable", engine: "clamav", reason };
    } finally {
      if (scanTimer) clearTimeout(scanTimer);
      signal?.removeEventListener("abort", abort);
      // Best-effort cancellation for request/file streams when the daemon
      // fails before consuming the complete source.
      if (iterator.return) void Promise.resolve(iterator.return()).catch(() => undefined);
    }
  }
}
