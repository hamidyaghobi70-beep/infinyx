import net, { type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ClamAvInstreamScanner } from "../../src/security/clamav-instream-scanner.js";

const servers: Server[] = [];

async function listen(response: string): Promise<{ host: string; port: number }> {
  const server = net.createServer((socket: Socket) => {
    const chunks: Buffer[] = [];
    socket.on("data", chunk => {
      chunks.push(Buffer.from(chunk));
      const bytes = Buffer.concat(chunks);
      const command = Buffer.from("zINSTREAM\0", "ascii");
      if (bytes.length < command.length || !bytes.subarray(0, command.length).equals(command)) return;
      let offset = command.length;
      while (bytes.length >= offset + 4) {
        const length = bytes.readUInt32BE(offset);
        offset += 4;
        if (length === 0) {
          socket.end(Buffer.from(response, "ascii"));
          return;
        }
        if (bytes.length < offset + length) return;
        offset += length;
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind.");
  return { host: "127.0.0.1", port: address.port };
}

async function* bytes(value: string): AsyncGenerator<Uint8Array> {
  yield Buffer.from(value, "utf8");
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server =>
    new Promise<void>(resolve => server.close(() => resolve()))
  ));
});

describe("ClamAvInstreamScanner", () => {
  it("returns clean only for an explicit ClamAV OK response", async () => {
    const address = await listen("stream: OK\0");
    const scanner = new ClamAvInstreamScanner({ ...address, scanTimeoutMs: 1000 });
    await expect(scanner.scan(bytes("receipt"))).resolves.toEqual({
      status: "clean",
      engine: "clamav"
    });
  });

  it("returns infected with the scanner signature for a FOUND response", async () => {
    const address = await listen("stream: Eicar-Test-Signature FOUND\0");
    const scanner = new ClamAvInstreamScanner({ ...address, scanTimeoutMs: 1000 });
    await expect(scanner.scan(bytes("test"))).resolves.toEqual({
      status: "infected",
      engine: "clamav",
      signature: "Eicar-Test-Signature"
    });
  });

  it("fails closed for an invalid scanner response", async () => {
    const address = await listen("unexpected response\0");
    const scanner = new ClamAvInstreamScanner({ ...address, scanTimeoutMs: 1000 });
    const result = await scanner.scan(bytes("receipt"));
    expect(result.status).toBe("unavailable");
  });

  it("rejects a stream that exceeds the configured byte ceiling", async () => {
    const address = await listen("stream: OK\0");
    const scanner = new ClamAvInstreamScanner({
      ...address,
      maxBytes: 3,
      scanTimeoutMs: 1000
    });
    const result = await scanner.scan(bytes("four"));
    expect(result).toEqual({ status: "too_large", engine: "clamav", maxBytes: 3 });
  });

  it("fails closed when clamd is unavailable", async () => {
    const scanner = new ClamAvInstreamScanner({
      host: "127.0.0.1",
      port: 1,
      connectTimeoutMs: 200,
      scanTimeoutMs: 200
    });
    const result = await scanner.scan(bytes("receipt"));
    expect(result.status).toBe("unavailable");
  });

  it("cancels a stalled source iterator when the scanner deadline expires", async () => {
    const server = net.createServer(socket => { socket.on("data", () => undefined); });
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind.");

    let returned = false;
    const source: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]() {
        return {
          next: () => new Promise<IteratorResult<Uint8Array>>(() => undefined),
          return: async () => {
            returned = true;
            return { done: true, value: undefined };
          }
        };
      }
    };
    const scanner = new ClamAvInstreamScanner({
      host: "127.0.0.1",
      port: address.port,
      scanTimeoutMs: 150
    });

    await expect(scanner.scan(source)).resolves.toEqual({
      status: "unavailable",
      engine: "clamav",
      reason: "timeout"
    });
    expect(returned).toBe(true);
  });

});
