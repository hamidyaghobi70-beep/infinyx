import { EventEmitter } from "node:events";
import { performance } from "node:perf_hooks";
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
  readonly shutdownBudgetMs?: number;
  readonly onCoreStarted?: () => Promise<void>;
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
  const stop = vi.fn(async (_stopOptions?: { readonly deadlineAtMonotonic?: number }) => {
    await options?.stop?.();
  });
  const core = {
    initialize: vi.fn(async () => undefined),
    start: vi.fn(async () => undefined),
    stop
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
    stop,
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
      shutdownBudgetMs: options?.shutdownBudgetMs,
      onCoreStarted: options?.onCoreStarted
    })
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("server shutdown runtime", () => {
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648])(
    "rejects invalid shared shutdown budget %s before initialization",
    async (shutdownBudgetMs) => {
      const setup = fixture({ shutdownBudgetMs });
      await expect(setup.start()).rejects.toThrow(/shutdownBudgetMs must be a positive safe integer/i);
      expect(setup.core.initialize).not.toHaveBeenCalled();
    }
  );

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

  it("uses one shutdown deadline across HTTP and Core drain", async () => {
    vi.useFakeTimers();
    const setup = fixture({
      shutdownBudgetMs: 30,
      close: (callback) => {
        setTimeout(() => callback(), 20);
      }
    });
    const runtime = await setup.start();
    const clock = vi.spyOn(performance, "now");
    clock.mockReturnValueOnce(100).mockReturnValueOnce(120);

    const shuttingDown = runtime.shutdown("SIGTERM");
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(10);

    expect(setup.core.stop).toHaveBeenCalledOnce();
    expect(setup.closeAllConnections).toHaveBeenCalledOnce();
    const [stopOptions] = setup.stop.mock.calls[0] as [
      { readonly deadlineAtMonotonic?: number } | undefined
    ];
    expect(stopOptions?.deadlineAtMonotonic).toBe(130);

    await shuttingDown;
    expect(setup.exit).toHaveBeenCalledOnce();
    clock.mockRestore();
  });

  it("forces remaining HTTP connections closed after the configured drain timeout", async () => {
    vi.useFakeTimers();
    const setup = fixture({
      close: () => undefined,
      shutdownBudgetMs: 25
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
      shutdownBudgetMs: 1_000
    });

    await new Promise<void>((resolve) => {
      if (runtime.server.listening) {
        resolve();
      } else {
        runtime.server.once("listening", resolve);
      }
    });
    expect(runtime.server.headersTimeout).toBe(10_000);
    expect(runtime.server.requestTimeout).toBe(30_000);
    expect(runtime.server.keepAliveTimeout).toBe(5_000);
    expect(runtime.server.maxHeadersCount).toBe(100);
    expect(runtime.server.maxRequestsPerSocket).toBe(1_000);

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

  it("runs the host readiness callback after Core is running and before listening", async () => {
    const order: string[] = [];
    const setup = fixture({
      onCoreStarted: async () => { order.push("host-ready"); }
    });
    setup.core.start = vi.fn(async () => { order.push("core-started"); });
    setup.listen.mockImplementation(() => {
      order.push("http-listen");
      return { close: setup.close, closeAllConnections: setup.closeAllConnections } as unknown as Server;
    });

    await setup.start();

    expect(order).toEqual(["core-started", "host-ready", "http-listen"]);
  });

  it("does not publish host readiness when Core startup fails", async () => {
    const failure = new Error("module startup failed");
    const onCoreStarted = vi.fn(async () => undefined);
    const setup = fixture({ onCoreStarted });
    setup.core.start = vi.fn(async () => { throw failure; });

    await expect(setup.start()).rejects.toBe(failure);
    expect(onCoreStarted).not.toHaveBeenCalled();
    expect(setup.core.stop).toHaveBeenCalledOnce();
    expect(setup.exit).toHaveBeenCalledWith(1);
    expect(setup.listen).not.toHaveBeenCalled();
  });

  it("rolls Core back and never opens HTTP when post-start readiness notification fails", async () => {
    const failure = new Error("readiness subscriber failed");
    const setup = fixture({
      onCoreStarted: async () => { throw failure; }
    });

    await expect(setup.start()).rejects.toBe(failure);
    expect(setup.core.start).toHaveBeenCalledOnce();
    expect(setup.core.stop).toHaveBeenCalledOnce();
    expect(setup.exit).toHaveBeenCalledWith(1);
    const [stopOptions] = setup.stop.mock.calls[0] as [
      { readonly deadlineAtMonotonic?: number } | undefined
    ];
    expect(stopOptions?.deadlineAtMonotonic).toEqual(expect.any(Number));
    expect(setup.listen).not.toHaveBeenCalled();
  });

  it("waits for the post-start host hook before draining Core after a shutdown signal", async () => {
    const entered = deferred();
    const release = deferred();
    const setup = fixture({
      onCoreStarted: async () => {
        entered.resolve();
        await release.promise;
      }
    });

    const starting = setup.start();
    await entered.promise;

    setup.fakeProcess.emit("SIGTERM");
    await Promise.resolve();
    expect(setup.core.stop).not.toHaveBeenCalled();
    expect(setup.listen).not.toHaveBeenCalled();

    release.resolve();
    const runtime = await starting;
    await runtime.shutdown();

    expect(setup.core.stop).toHaveBeenCalledOnce();
    expect(setup.exit).toHaveBeenCalledOnce();
    expect(setup.exit).toHaveBeenCalledWith(0);
    expect(setup.listen).not.toHaveBeenCalled();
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
