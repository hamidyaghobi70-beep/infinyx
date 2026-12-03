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
  /** Host-owned resources (for example a database pool) close after CoreEngine.stop(). */
  readonly afterCoreStop?: () => Promise<void>;
  /** Independent host-resource close bound; does not alter the ENG-002 drain deadline. */
  readonly hostResourceCloseTimeoutMs?: number;
}

export interface ServerRuntime {
  readonly server: Server;
  readonly shutdown: (reason?: string, fatal?: boolean) => Promise<void>;
}

class ShutdownController {
  private server: Server | undefined;
  private startupPromise: Promise<void> | undefined;
  private shutdownPromise: Promise<void> | undefined;
  private exitPromise: Promise<void> | undefined;
  private shutdownRequested = false;
  private finalExitCode = 0;

  constructor(private readonly options: ServerRuntimeOptions) {}

  install(): void {
    this.options.process.on("SIGINT", () => {
      void this.shutdown("SIGINT");
    });
    this.options.process.on("SIGTERM", () => {
      void this.shutdown("SIGTERM");
    });
    this.options.process.on("uncaughtException", (error: Error) => {
      void this.shutdown("uncaughtException", true, error);
    });
    this.options.process.on("unhandledRejection", (reason: unknown) => {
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

    let coreShutdownCompleted = false;
    try {
      await this.options.core.stop();
      coreShutdownCompleted = true;
    } catch (error) {
      this.finalExitCode = 1;
      this.options.logger.error({ err: error }, "Core Engine shutdown failed");
    }

    // A rejected CoreEngine.stop() may mean admitted work is still unresolved.
    // Do not close host resources that those handlers may still be using.
    if (coreShutdownCompleted) {
      try {
        await this.closeHostResources();
      } catch (error) {
        this.finalExitCode = 1;
        this.options.logger.error({ err: error }, "Host resource shutdown failed");
      }
    } else if (this.options.afterCoreStop) {
      this.options.logger.info(
        { reason: "core_shutdown_incomplete" },
        "Host resource shutdown skipped"
      );
    }

    await this.exitOnce();
  }

  private async closeHostResources(): Promise<void> {
    if (!this.options.afterCoreStop) return;
    const timeoutMs = this.options.hostResourceCloseTimeoutMs ?? 5_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new TypeError("hostResourceCloseTimeoutMs must be a positive safe integer.");
    }

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.options.afterCoreStop(),
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(
            () => reject(new Error("Host resource shutdown timed out.")),
            timeoutMs
          );
        })
      ]);
    } finally {
      if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
    }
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
        server.closeAllConnections?.();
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
  const shutdown = new ShutdownController(options);
  // Install handlers and publish the startup promise before any startup hook runs.
  shutdown.install();

  const startupPromise = Promise.resolve().then(async () => {
    await options.core.initialize();
    // If a signal arrived during initialization, do not start modules just to stop them.
    if (!shutdown.isShutdownRequested()) {
      await options.core.start();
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

  const server = options.app.listen(options.port, options.host, () => {
    options.logger.info(
      {
        host: options.host,
        port: options.port,
        environment: options.environment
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
