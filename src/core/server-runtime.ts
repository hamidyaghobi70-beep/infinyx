import { types } from "node:util";
import { Server } from "node:http";
import type { Express } from "express";
import type { Logger } from "pino";
import type { CoreEngine } from "./core-engine.js";

export interface ServerRuntimeOptions {
  readonly app: Express;
  readonly core: CoreEngine;
  readonly process: NodeJS.Process;
  readonly exit: (code: number) => void;
  readonly logger: Pick<Logger, "info" | "error">;
  readonly host: string;
  readonly port: number;
  readonly environment: string;
  readonly drainTimeoutMs?: number;
}

export interface ServerRuntime {
  readonly server: Server;
  readonly shutdown: (reason?: string, fatal?: boolean) => Promise<void>;
}

const MAX_SERVER_TIMER_DELAY_MS = 2_147_483_647;

interface ValidatedServerRuntimeOptions {
  readonly app: { readonly listen: (port: number, host: string, callback: () => void) => Server };
  readonly core: {
    readonly initialize: () => Promise<void>;
    readonly start: () => Promise<void>;
    readonly stop: () => Promise<void>;
  };
  readonly process: NodeJS.Process;
  readonly processOn: NodeJS.Process["on"];
  readonly exit: (code: number) => void;
  readonly logger: Pick<Logger, "info" | "error">;
  readonly host: string;
  readonly port: number;
  readonly environment: string;
  readonly drainTimeoutMs?: number;
}

const SERVER_RUNTIME_OPTION_KEYS = new Set([
  "app", "core", "process", "exit", "logger", "host", "port", "environment", "drainTimeoutMs"
]);

function snapshotServerRuntimeOptions(value: unknown): ServerRuntimeOptions {
  if (typeof value !== "object" || value === null || types.isProxy(value) || Array.isArray(value)) {
    throw new TypeError("Server runtime options must be a plain data object.");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Server runtime options must be a plain data object.");
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const snapshot: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== "string" || !SERVER_RUNTIME_OPTION_KEYS.has(key)) {
      throw new TypeError("Server runtime options contain an unsupported property.");
    }
    const descriptor = descriptors[key];
    if (!descriptor || !descriptor.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
      throw new TypeError("Server runtime options must use enumerable data properties.");
    }
    snapshot[key] = descriptor.value;
  }
  return Object.freeze(snapshot) as unknown as ServerRuntimeOptions;
}

function captureRuntimeMethod(
  target: unknown,
  name: string,
  label: string
): (...args: unknown[]) => unknown {
  if ((typeof target !== "object" && typeof target !== "function") ||
      target === null || types.isProxy(target)) {
    throw new TypeError(`Server runtime ${label} dependency is invalid.`);
  }
  let current: object | null = target as object;
  const visited = new Set<object>();
  while (current !== null) {
    if (visited.has(current) || visited.size >= 64 || types.isProxy(current)) {
      throw new TypeError(`Server runtime ${label} dependency is invalid.`);
    }
    visited.add(current);
    const descriptor = Object.getOwnPropertyDescriptor(current, name);
    if (descriptor) {
      if (!Object.prototype.hasOwnProperty.call(descriptor, "value") ||
          typeof descriptor.value !== "function" || types.isProxy(descriptor.value)) {
        throw new TypeError(`Server runtime ${label} method must be a non-Proxy data function.`);
      }
      const method = descriptor.value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => Reflect.apply(method, target, args);
    }
    current = Object.getPrototypeOf(current) as object | null;
  }
  throw new TypeError(`Server runtime ${label} method is missing.`);
}

function validateServerRuntimeOptions(options: ServerRuntimeOptions): ValidatedServerRuntimeOptions {

class ShutdownController {
  private server: Server | undefined;
  private startupPromise: Promise<void> | undefined;
  private shutdownPromise: Promise<void> | undefined;
  private exitPromise: Promise<void> | undefined;
  private shutdownRequested = false;
  private finalExitCode = 0;

  constructor(private readonly options: ValidatedServerRuntimeOptions) {}

  install(): void {
    this.options.processOn("SIGINT", () => {
      void this.shutdown("SIGINT");
    });
    this.options.processOn("SIGTERM", () => {
      void this.shutdown("SIGTERM");
    });
    this.options.processOn("uncaughtException", (error: Error) => {
      void this.shutdown("uncaughtException", true, error);
    });
    this.options.processOn("unhandledRejection", (reason: unknown) => {
      void this.shutdown("unhandledRejection", true, reason);
    });
  }

  attachStartup(startupPromise: Promise<void>): void {
    this.startupPromise = startupPromise;
  }

  isShutdownRequested(): boolean {
    return this.shutdownRequested;
  }

  attachServer(server: Server): void {
    this.server = server;
  }

  shutdown(reason = "manual", fatal = false, error?: unknown): Promise<void> {
    this.shutdownRequested = true;
    if (fatal) {
      this.finalExitCode = 1;
      this.options.logger.error(
        { reason, err: error },
        "Fatal process error; shutdown requested"
      );
    } else {
      this.options.logger.info({ reason }, "Shutdown requested");
    }

    this.shutdownPromise ??= this.performShutdown();
    return this.shutdownPromise;
  }

  private async performShutdown(): Promise<void> {
    // A signal during initialize/start must wait for the startup hook to settle.
    // This prevents CoreEngine.stop() from racing an in-flight lifecycle hook.
    if (this.startupPromise) {
      try {
        await this.startupPromise;
      } catch (error) {
        this.finalExitCode = 1;
        this.options.logger.error({ err: error }, "Application startup failed during shutdown");
      }
    }

    try {
      if (this.server?.listening) {
        await this.drainHttpServer(this.server);
      }
    } catch (error) {
      this.finalExitCode = 1;
      this.options.logger.error({ err: error }, "HTTP server drain failed");
    }

    try {
      await this.options.core.stop();
    } catch (error) {
      this.finalExitCode = 1;
      this.options.logger.error({ err: error }, "Core Engine shutdown failed");
    }

    await this.exitOnce();
  }

  private drainHttpServer(server: Server): Promise<void> {
    const timeoutMs = this.options.drainTimeoutMs ?? 10_000;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (error) {
          this.finalExitCode = 1;
          this.options.logger.error({ err: error }, "HTTP server close failed");
        }
        resolve();
      };

      const timeout = setTimeout(() => {
        if (settled) return;
        this.finalExitCode = 1;
        this.options.logger.error(
          { timeoutMs },
          "HTTP server drain timed out; closing remaining connections"
        );
        server.closeAllConnections();
        finish();
      }, timeoutMs);

      server.close((error) => finish(error));
    });
  }

  private exitOnce(): Promise<void> {
    this.exitPromise ??= Promise.resolve().then(() => {
      this.options.process.exitCode = this.finalExitCode;
      this.options.exit(this.finalExitCode);
    });
    return this.exitPromise;
  }
}

export async function startServerRuntime(
  options: ServerRuntimeOptions
): Promise<ServerRuntime> {
  const safeOptions = validateServerRuntimeOptions(snapshotServerRuntimeOptions(options));
  const shutdown = new ShutdownController(safeOptions);
  // Install handlers and publish the startup promise before any startup hook runs.
  shutdown.install();

  const startupPromise = Promise.resolve().then(async () => {
    await safeOptions.core.initialize();
    // If a signal arrived during initialization, do not start modules just to stop them.
    if (!shutdown.isShutdownRequested()) {
      await safeOptions.core.start();
    }
  });
  shutdown.attachStartup(startupPromise);

  try {
    await startupPromise;
  } catch (error) {
    if (shutdown.isShutdownRequested()) {
      await shutdown.shutdown("startup-failed", true, error);
    }
    throw error;
  }

  if (shutdown.isShutdownRequested()) {
    // Startup was interrupted by a signal. Return a non-listening server handle;
    // no HTTP traffic is accepted while the pending shutdown completes.
    return {
      server: new Server(),
      shutdown: (reason, fatal) => shutdown.shutdown(reason, fatal)
    };
  }

  const server = safeOptions.app.listen(safeOptions.port, safeOptions.host, () => {
    options.logger.info(
      {
        host: safeOptions.host,
        port: safeOptions.port,
        environment: safeOptions.environment
      },
      "INFINYX HTTP server started"
    );
  });
  shutdown.attachServer(server);

  return {
    server,
    shutdown: (reason, fatal) => shutdown.shutdown(reason, fatal)
  };
}
