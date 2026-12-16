import { EventEmitter } from "node:events";
import express from "express";
import type { Server } from "node:http";
import type { Express } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startServerRuntime } from "../../src/core/server-runtime.js";
import type { CoreEngine } from "../../src/core/core-engine.js";

class FakeProcess extends EventEmitter {
  exitCode = 0;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture(options?: {
  readonly stop?: () => Promise<void>;
  readonly close?: (callback: (error?: Error) => void) => void;
  readonly drainTimeoutMs?: number;
}) {
  const fakeProcess = new FakeProcess();
  const close = vi.fn(options?.close ?? ((callback) => callback()));
  const closeAllConnections = vi.fn();
  const server = {
    listening: true,
    close,
    closeAllConnections
  } as unknown as Server;
  const listen = vi.fn((_port: number, _host: string, _callback: () => void) => server);
  const app = { listen } as unknown as Express;
  const core = {
    initialize: vi.fn(async () => undefined),
    start: vi.fn(async () => undefined),
    stop: vi.fn(options?.stop ?? (async () => undefined))
  } as unknown as CoreEngine;
  const logger = {
    info: vi.fn(),
    error: vi.fn()
  };
  const exit = vi.fn();

  return {
    fakeProcess,
    close,
    closeAllConnections,
    listen,
    core,
    logger,
    exit,
    start: () => startServerRuntime({
      app,
      core,
      process: fakeProcess as unknown as NodeJS.Process,
      exit,
      logger,
      host: "127.0.0.1",
      port: 3000,
      environment: "test",
      drainTimeoutMs: options?.drainTimeoutMs
    })
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("server shutdown runtime", () => {
  it("installs all process handlers before the HTTP server begins listening", async () => {
    const setup = fixture();
    setup.listen.mockImplementation(() => {
      expect(setup.fakeProcess.listenerCount("SIGINT")).toBe(1);
      expect(setup.fakeProcess.listenerCount("SIGTERM")).toBe(1);
      expect(setup.fakeProcess.listenerCount("uncaughtException")).toBe(1);
      expect(setup.fakeProcess.listenerCount("unhandledRejection")).toBe(1);
      return {
        close: setup.close,
        closeAllConnections: setup.closeAllConnections
      } as unknown as Server;
    });

    await setup.start();
    expect(setup.listen).toHaveBeenCalledOnce();
  });

  it("shares one shutdown and one exit across simultaneous SIGINT and SIGTERM", async () => {
    const stopGate = deferred();
    const setup = fixture({ stop: () => stopGate.promise });
    const runtime = await setup.start();

    setup.fakeProcess.emit("SIGINT");
    setup.fakeProcess.emit("SIGTERM");
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(setup.close).toHaveBeenCalledOnce();
    expect(setup.core.stop).toHaveBeenCalledOnce();
    expect(setup.exit).not.toHaveBeenCalled();

    stopGate.resolve();
    await runtime.shutdown();

    expect(setup.core.stop).toHaveBeenCalledTimes(1);
    expect(setup.exit).toHaveBeenCalledTimes(1);
    expect(setup.exit).toHaveBeenCalledWith(0);
  });

  it("returns the same shutdown promise to independent runtime consumers", async () => {
    const stopGate = deferred();
    const setup = fixture({ stop: () => stopGate.promise });
    const runtime = await setup.start();

    const first = runtime.shutdown("SIGINT");
    const second = runtime.shutdown("SIGTERM");

    expect(first).toBe(second);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(setup.core.stop).toHaveBeenCalledOnce();

    stopGate.resolve();
    await Promise.all([first, second]);
    expect(setup.exit).toHaveBeenCalledOnce();
  });

  it("preserves a fatal exit code when a fatal event arrives during signal shutdown", async () => {
    const stopGate = deferred();
    const setup = fixture({ stop: () => stopGate.promise });
    const runtime = await setup.start();

    setup.fakeProcess.emit("SIGTERM");
    await Promise.resolve();
    setup.fakeProcess.emit("uncaughtException", new Error("fatal during shutdown"));
    setup.fakeProcess.emit("unhandledRejection", new Error("second fatal"));

    stopGate.resolve();
    await runtime.shutdown();

    expect(setup.core.stop).toHaveBeenCalledTimes(1);
    expect(setup.exit).toHaveBeenCalledTimes(1);
    expect(setup.exit).toHaveBeenCalledWith(1);
    expect(setup.fakeProcess.exitCode).toBe(1);
  });

  it("forces remaining HTTP connections closed after the configured drain timeout", async () => {
    vi.useFakeTimers();
    const setup = fixture({
      close: () => undefined,
      drainTimeoutMs: 25
    });
    const runtime = await setup.start();

    setup.fakeProcess.emit("SIGTERM");
    await vi.advanceTimersByTimeAsync(25);
    await runtime.shutdown();

    expect(setup.closeAllConnections).toHaveBeenCalledOnce();
    expect(setup.core.stop).toHaveBeenCalledOnce();
    expect(setup.exit).toHaveBeenCalledOnce();
    expect(setup.exit).toHaveBeenCalledWith(1);
  });

  it("E2E: serves HTTP, then stops CoreEngine exactly once for concurrent signals", async () => {
    const stopGate = deferred();
    const fakeProcess = new FakeProcess();
    const app = express();
    app.get("/e2e-probe", (_request, response) => {
      response.status(200).send("ready");
    });
    const core = {
      initialize: vi.fn(async () => undefined),
      start: vi.fn(async () => undefined),
      stop: vi.fn(() => stopGate.promise)
    } as unknown as CoreEngine;
    const logger = { info: vi.fn(), error: vi.fn() };
    const exit = vi.fn();

    const runtime = await startServerRuntime({
      app,
      core,
      process: fakeProcess as unknown as NodeJS.Process,
      exit,
      logger,
      host: "127.0.0.1",
      port: 0,
      environment: "test",
      drainTimeoutMs: 1_000
    });

    await new Promise<void>((resolve) => {
      if (runtime.server.listening) {
        resolve();
      } else {
        runtime.server.once("listening", resolve);
      }
    });
    const address = runtime.server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a TCP address from the HTTP server.");
    }

    const response = await fetch(`http://127.0.0.1:${address.port}/e2e-probe`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ready");

    fakeProcess.emit("SIGINT");
    fakeProcess.emit("SIGTERM");
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(core.stop).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();

    stopGate.resolve();
    await runtime.shutdown();

    expect(core.stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("drains an in-flight HTTP request before stopping Core modules", async () => {
    let releaseResponse!: () => void;
    let requestEntered!: () => void;
    const responseGate = new Promise<void>((resolve) => { releaseResponse = resolve; });
    const entered = new Promise<void>((resolve) => { requestEntered = resolve; });
    const fakeProcess = new FakeProcess();
    const app = express();
    app.get("/slow-probe", async (_request, response) => {
      requestEntered();
      await responseGate;
      response.status(200).send("completed");
    });
    const core = {
      initialize: vi.fn(async () => undefined),
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined)
    } as unknown as CoreEngine;
    const logger = { info: vi.fn(), error: vi.fn() };
    const exit = vi.fn();

    const runtime = await startServerRuntime({
      app,
      core,
      process: fakeProcess as unknown as NodeJS.Process,
      exit,
      logger,
      host: "127.0.0.1",
      port: 0,
      environment: "test",
      drainTimeoutMs: 1_000
    });

    await new Promise<void>((resolve) => {
      if (runtime.server.listening) resolve();
      else runtime.server.once("listening", resolve);
    });
    const address = runtime.server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a TCP address from the HTTP server.");
    }

    const pendingResponse = fetch(`http://127.0.0.1:${address.port}/slow-probe`, {
      headers: { connection: "close" }
    });
    await entered;
    fakeProcess.emit("SIGTERM");
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(core.stop).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    releaseResponse();
    const response = await pendingResponse;
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("completed");
    await runtime.shutdown();

    expect(core.stop).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("does not invoke the real process exit in tests", async () => {
    const setup = fixture();
    const runtime = await setup.start();

    setup.fakeProcess.emit("SIGINT");
    await runtime.shutdown();

    expect(setup.exit).toHaveBeenCalledOnce();
    expect(setup.fakeProcess.exitCode).toBe(0);
  });
});

describe("server runtime configuration boundary", () => {
  it("rejects invalid network and timer bounds before installing process handlers", async () => {
    const setup = fixture();
    const base = {
      app: { listen: setup.listen } as unknown as Express,
      core: setup.core,
      process: setup.fakeProcess as unknown as NodeJS.Process,
      exit: setup.exit,
      logger: setup.logger,
      host: "127.0.0.1",
      port: 3_000,
      environment: "test"
    };
    await expect(startServerRuntime({ ...base, drainTimeoutMs: 0 }))
      .rejects.toThrow(/drain timeout/i);
    await expect(startServerRuntime({ ...base, port: 65_536 }))
      .rejects.toThrow(/port/i);
    await expect(startServerRuntime({ ...base, host: "127.0.0.1" + String.fromCharCode(10) }))
      .rejects.toThrow(/host/i);
    expect(setup.fakeProcess.eventNames()).toEqual([]);
    expect(setup.listen).not.toHaveBeenCalled();
    expect(setup.core.initialize).not.toHaveBeenCalled();
  });
});

describe("server runtime dependency trust boundary", () => {
  it("rejects proxied options before invoking any proxy trap", async () => {
    let trapCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("server runtime options trap must not run");
    };
    const options = new Proxy({}, {
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap,
      get: trap
    });
    await expect(startServerRuntime(options as never)).rejects.toThrow(/plain data object/i);
    expect(trapCalls).toBe(0);
  });

  it("rejects accessor-backed options without invoking getters", async () => {
    const setup = fixture();
    let getterCalls = 0;
    const options = {
      app: { listen: setup.listen } as unknown as Express,
      core: setup.core,
      process: setup.fakeProcess as unknown as NodeJS.Process,
      exit: setup.exit,
      logger: setup.logger,
      port: 3_000,
      environment: "test"
    };
    Object.defineProperty(options, "host", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return "127.0.0.1";
      }
    });
    await expect(startServerRuntime(options as never)).rejects.toThrow(/data properties/i);
    expect(getterCalls).toBe(0);
    expect(setup.fakeProcess.eventNames()).toEqual([]);
  });

  it("rejects proxied nested dependencies and callable methods before startup", async () => {
    const setup = fixture();
    const base = {
      app: { listen: setup.listen } as unknown as Express,
      core: setup.core,
      process: setup.fakeProcess as unknown as NodeJS.Process,
      exit: setup.exit,
      logger: setup.logger,
      host: "127.0.0.1",
      port: 3_000,
      environment: "test"
    };
    const proxiedApp = new Proxy(base.app, {});
    await expect(startServerRuntime({ ...base, app: proxiedApp }))
      .rejects.toThrow(/app dependency is invalid/i);

    const proxiedListen = new Proxy(setup.listen, {
      apply() { throw new Error("listen Proxy must not run"); }
    });
    await expect(startServerRuntime({
      ...base,
      app: { listen: proxiedListen } as unknown as Express
    })).rejects.toThrow(/app method/i);

    expect(setup.fakeProcess.eventNames()).toEqual([]);
    expect(setup.core.initialize).not.toHaveBeenCalled();
  });

  it("uses captured immutable startup dependencies after caller mutation", async () => {
    const fakeProcess = new FakeProcess();
    const server = {
      listening: true,
      close: (callback: (error?: Error) => void) => callback(),
      closeAllConnections: () => undefined
    } as unknown as Server;
    const originalListen = vi.fn(() => server);
    const originalInitialize = vi.fn(async () => undefined);
    const originalStart = vi.fn(async () => undefined);
    const originalStop = vi.fn(async () => undefined);
    const app = { listen: originalListen };
    const core = {
      initialize: originalInitialize,
      start: originalStart,
      stop: originalStop
    };
    const logger = { info: vi.fn(), error: vi.fn() };
    const options = {
      app: app as unknown as Express,
      core: core as unknown as CoreEngine,
      process: fakeProcess as unknown as NodeJS.Process,
      exit: vi.fn(),
      logger,
      host: "127.0.0.1",
      port: 3_000,
      environment: "test"
    };

    const startup = startServerRuntime(options);
    app.listen = vi.fn(() => { throw new Error("mutated listen must not run"); });
    core.initialize = vi.fn(async () => { throw new Error("mutated initialize must not run"); });
    options.host = "attacker.invalid";
    options.port = 65_535;

    const runtime = await startup;
    expect(originalInitialize).toHaveBeenCalledOnce();
    expect(originalStart).toHaveBeenCalledOnce();
    expect(originalListen).toHaveBeenCalledOnce();
    expect(originalListen).toHaveBeenCalledWith(3_000, "127.0.0.1", expect.any(Function));
    await runtime.shutdown();
    expect(originalStop).toHaveBeenCalledOnce();
  });
});
