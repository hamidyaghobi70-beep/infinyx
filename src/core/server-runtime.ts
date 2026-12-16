import { Server } from "node:http";
import { performance } from "node:perf_hooks";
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
  /** One monotonic budget shared by startup-hook settlement, HTTP drain, and Core drain. Defaults to 30 seconds. */
  readonly shutdownBudgetMs?: number;
  /** Host callback invoked only after CoreEngine.start() has completed successfully. */
  readonly onCoreStarted?: () => Promise<void>;
}

function assertShutdownBudgetMs(value: number | undefined): void {
  if (value === undefined) return;
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
    throw new TypeError("shutdownBudgetMs must be a positive safe integer no greater than 2147483647.");
  }
}

export interface ServerRuntime {
  readonly server: Server;
  readonly shutdown: (reason?: string, fatal?: boolean) => Promise<void>;
}

class ShutdownController {
  private server: Server | undefined;
  private startupPromise: Promise<void> | undefined;
  private startupSettled = false;
  private shutdownPromise: Promise<void> | undefined;
  private exitPromise: Promise<void> | undefined;
  private shutdownRequested = false;
  private shutdownDeadlineAt: number | undefined;
  private finalExitCode = 0;

  constructor(private readonly options: ServerRuntimeOptions) {
    assertShutdownBudgetMs(options.shutdownBudgetMs);
  }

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
    void startupPromise.then(
      () => { this.startupSettled = true; },
      () => { this.startupSettled = true; }
    );
  }

  isShutdownRequested(): boolean {
    return this.shutdownRequested;
  }

  attachServer(server: Server): void {
    this.server = server;
  }

  shutdown(reason = "manual", fatal = false, error?: unknown): Promise<void> {
    this.shutdownRequested = true;
    this.shutdownDeadlineAt ??= performance.now() + (this.options.shutdownBudgetMs ?? 30_000);
    // Cancellation is requested immediately; the Core Engine waits for the
    // in-flight lifecycle hook to settle before any module cleanup can begin.
    this.options.core.requestShutdown?.(reason, this.shutdownDeadlineAt);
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
    // Startup-hook settlement is part of the same absolute shutdown budget.
    // If the hook outlives it, report unresolved and arrange safe cleanup only
    // after that hook eventually settles; never race cleanup against the hook.
    if (this.startupPromise && !this.startupSettled) {
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const startupOutcome = await Promise.race([
        this.startupPromise.then(
          () => "settled" as const,
          (error: unknown) => {
            this.finalExitCode = 1;
            this.options.logger.error({ err: error }, "Application startup failed during shutdown");
            return "settled" as const;
          }
        ),
        new Promise<"timeout">((resolve) => {
          timeoutHandle = setTimeout(
            () => resolve("timeout"),
            this.remainingShutdownBudgetMs()
          );
        })
      ]);
      if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);

      if (startupOutcome === "timeout") {
        this.finalExitCode = 1;
        this.options.core.markStartupHookUnresolved?.();
        this.options.logger.error(
          { deadlineAtMonotonic: this.shutdownDeadlineAt },
          "Startup hook remained unresolved at the shutdown deadline"
        );
        void this.startupPromise.then(
          () => this.stopCoreAfterStartup(),
          () => this.stopCoreAfterStartup()
        );
        await this.exitOnce();
        return;
      }
    } else if (this.startupPromise) {
      try {
        await this.startupPromise;
      } catch (error) {
        this.finalExitCode = 1;
        this.options.logger.error({ err: error }, "Application startup failed during shutdown");
      }
    }

    try {
      if (this.server?.listening) {
        await this.drainHttpServer(this.server, this.remainingShutdownBudgetMs());
      }
    } catch (error) {
      this.finalExitCode = 1;
      this.options.logger.error({ err: error }, "HTTP server drain failed");
    }

    try {
      await this.options.core.stop({ deadlineAtMonotonic: this.shutdownDeadlineAt! });
    } catch (error) {
      this.finalExitCode = 1;
      this.options.logger.error({ err: error }, "Core Engine shutdown failed");
    }

    await this.exitOnce();
  }

  private async stopCoreAfterStartup(): Promise<void> {
    try {
      // The original absolute deadline is preserved. Core may clean up after
      // it only when its required-operation drain has actually settled.
      await this.options.core.stop({
        deadlineAtMonotonic: this.shutdownDeadlineAt!,
        allowCleanupAfterDeadline: true
      });
    } catch (error) {
      this.finalExitCode = 1;
      this.options.logger.error({ err: error }, "Late Core Engine cleanup failed");
    }
  }

  private remainingShutdownBudgetMs(): number {
    return Math.max(0, this.shutdownDeadlineAt! - performance.now());
  }

  private drainHttpServer(server: Server, timeoutMs: number): Promise<void> {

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
  const shutdown = new ShutdownController(options);
  // Install handlers and publish the startup promise before any startup hook runs.
  shutdown.install();

  const startupPromise = Promise.resolve().then(async () => {
    await options.core.initialize();
    // If a signal arrived during initialization, do not start modules just to stop them.
    if (!shutdown.isShutdownRequested()) {
      await options.core.start();
      if (!shutdown.isShutdownRequested() && options.onCoreStarted) {
        try {
          await options.onCoreStarted();
        } catch (error) {
          try {
            await options.core.stop();
          } catch (cleanupError) {
            throw new AggregateError(
              [error, cleanupError],
              "Post-start readiness notification and Core rollback failed."
            );
          }
          throw error;
        }
      }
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
  // Bound HTTP parser and connection lifetimes at the single host server.
  // headersTimeout remains lower than requestTimeout as required by Node.
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 100;
  server.maxRequestsPerSocket = 1_000;
  shutdown.attachServer(server);

  return {
    server,
    shutdown: (reason, fatal) => shutdown.shutdown(reason, fatal)
  };
}
