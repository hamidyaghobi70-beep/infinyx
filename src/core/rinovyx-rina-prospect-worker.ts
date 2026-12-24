import type { CoreModule, ModuleContext } from "./contracts.js";
import type { Logger } from "pino";
import type { RinovyxRinaProspectAdapter, RinovyxRinaProspectMode } from "./rinovyx-rina-prospect-discovery.js";
import {
  runRinovyxRinaProspectPipeline,
  type RinovyxRinaProspectQueuePort
} from "./rinovyx-rina-prospect-pipeline.js";

export interface RinovyxRinaSellerDiscoveryTarget {
  readonly tenantId: string;
  readonly subjectId: string;
  readonly query: string;
  readonly category: string;
  readonly discoveryModes: readonly RinovyxRinaProspectMode[];
}

export interface RinovyxRinaProspectWorkerPorts {
  /** Returns only sellers who have enabled Rina prospect discovery. */
  listEligibleSellers(limit: number): Promise<readonly RinovyxRinaSellerDiscoveryTarget[]>;
  /** Returns only currently approved, unexpired connectors whose source quota is reserved per request. */
  getApprovedAdapters(
    scope: { readonly tenantId: string; readonly subjectId: string }
  ): Promise<readonly RinovyxRinaProspectAdapter[]>;
  /** Must enforce the authenticated worker identity and tenant/user RLS scope. */
  queueForSeller(
    scope: { readonly tenantId: string; readonly subjectId: string }
  ): RinovyxRinaProspectQueuePort;
}

export interface RinovyxRinaProspectWorkerOptions {
  readonly intervalMs?: number;
  readonly batchSize?: number;
  readonly concurrency?: number;
}

export interface RinovyxRinaProspectWorkerBatchResult {
  readonly sellersVisited: number;
  readonly sellersWithSources: number;
  readonly candidatesInserted: number;
  readonly candidatesRefreshed: number;
  readonly sellerFailures: number;
}

function safeErrorType(error: unknown): "TypeError" | "Error" | "NonError" {
  if (error instanceof TypeError) return "TypeError";
  if (error instanceof Error) return "Error";
  return "NonError";
}

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < min || resolved > max) {
    throw new TypeError(`${name} must be an integer between ${min} and ${max}.`);
  }
  return resolved;
}

function assertTarget(target: RinovyxRinaSellerDiscoveryTarget): void {
  if (!target || typeof target.tenantId !== "string" || !target.tenantId.trim() || target.tenantId.length > 256 ||
      typeof target.subjectId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(target.subjectId) ||
      typeof target.query !== "string" || !target.query.trim() || target.query.length > 160 ||
      typeof target.category !== "string" || !target.category.trim() || target.category.length > 80 ||
      !Array.isArray(target.discoveryModes) || target.discoveryModes.length < 1 || target.discoveryModes.length > 2 ||
      target.discoveryModes.some(mode => mode !== "related_pages" && mode !== "buyer_intent") ||
      new Set(target.discoveryModes).size !== target.discoveryModes.length) {
    throw new TypeError("Rina worker received an invalid seller discovery target.");
  }
}

/**
 * Lifecycle-managed Rina worker. It owns bounded scheduling and orchestration only;
 * seller discovery, connector approval, and tenant-scoped persistence are injected
 * ports so the worker cannot silently widen database or provider privileges.
 *
 * The module is deliberately not registered by the HTTP server until a dedicated
 * worker database identity and tenant-scoped queue adapter are configured.
 */
export function createRinovyxRinaProspectWorkerModule(
  ports: RinovyxRinaProspectWorkerPorts,
  logger: Pick<Logger, "info" | "error">,
  options: RinovyxRinaProspectWorkerOptions = {}
): CoreModule {
  if (!ports || typeof ports.listEligibleSellers !== "function" ||
      typeof ports.getApprovedAdapters !== "function" || typeof ports.queueForSeller !== "function") {
    throw new TypeError("Rina prospect worker ports are required.");
  }
  const intervalMs = boundedInteger(options.intervalMs, 15 * 60_000, 60_000, 24 * 60 * 60_000, "intervalMs");
  const batchSize = boundedInteger(options.batchSize, 25, 1, 100, "batchSize");
  const concurrency = boundedInteger(options.concurrency, 2, 1, 5, "concurrency");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<RinovyxRinaProspectWorkerBatchResult> | undefined;
  let stopped = true;
  let consecutiveFailures = 0;

  const runBatch = async (): Promise<RinovyxRinaProspectWorkerBatchResult> => {
    if (running) return running;
    running = (async () => {
      const targets = await ports.listEligibleSellers(batchSize);
      if (!Array.isArray(targets) || targets.length > batchSize) {
        throw new TypeError("Rina seller target provider exceeded the configured batch size.");
      }
      const uniqueTargets = new Map<string, RinovyxRinaSellerDiscoveryTarget>();
      for (const target of targets) {
        assertTarget(target);
        const key = target.tenantId + ":" + target.subjectId;
        if (!uniqueTargets.has(key)) uniqueTargets.set(key, target);
      }
      const sellers = [...uniqueTargets.values()];
      let nextIndex = 0;
      let sellersWithSources = 0;
      let candidatesInserted = 0;
      let candidatesRefreshed = 0;
      let sellerFailures = 0;

      const worker = async (): Promise<void> => {
        while (nextIndex < sellers.length) {
          const index = nextIndex++;
          const target = sellers[index]!;
          const scope = Object.freeze({ tenantId: target.tenantId, subjectId: target.subjectId });
          try {
            const adapters = await ports.getApprovedAdapters(scope);
            if (!Array.isArray(adapters) || adapters.length > 7) {
              throw new TypeError("Rina approved connector provider returned an invalid adapter set.");
            }
            const result = await runRinovyxRinaProspectPipeline({
              ...target,
              discoveryModes: target.discoveryModes,
              adapters,
              queue: ports.queueForSeller(scope)
            });
            if (result.tracks.some(track => track.sourcesQueried > 0)) sellersWithSources += 1;
            candidatesInserted += result.persistence.inserted;
            candidatesRefreshed += result.persistence.refreshed;
          } catch (error) {
            sellerFailures += 1;
            logger.error({ tenantId: target.tenantId, subjectId: target.subjectId, errorType: safeErrorType(error) },
              "RINOVYX Rina prospect worker seller batch failed");
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, sellers.length) }, () => worker()));
      return Object.freeze({
        sellersVisited: sellers.length,
        sellersWithSources,
        candidatesInserted,
        candidatesRefreshed,
        sellerFailures
      });
    })();
    try {
      return await running;
    } finally {
      running = undefined;
    }
  };

  const schedule = (): void => {
    if (stopped) return;
    const backoff = Math.min(intervalMs * (2 ** Math.min(consecutiveFailures, 4)), 24 * 60 * 60_000);
    timer = setTimeout(() => { void tick(); }, backoff);
    timer.unref?.();
  };

  const tick = async (): Promise<void> => {
    if (stopped) return;
    try {
      const result = await runBatch();
      consecutiveFailures = result.sellerFailures > 0 ? Math.min(consecutiveFailures + 1, 4) : 0;
      if (result.sellersVisited > 0) logger.info(result, "RINOVYX Rina prospect worker batch completed");
    } catch (error) {
      consecutiveFailures = Math.min(consecutiveFailures + 1, 4);
      logger.error({ errorType: safeErrorType(error), consecutiveFailures }, "RINOVYX Rina prospect worker batch failed");
    } finally {
      schedule();
    }
  };

  return Object.freeze({
    id: "rinovyx-rina-prospect-worker",
    version: "1.0.0",
    dependencies: [],
    initialize: async (_context: ModuleContext): Promise<void> => undefined,
    start: async (_context: ModuleContext): Promise<void> => {
      stopped = false;
      await tick();
    },
    stop: async (_context: ModuleContext): Promise<void> => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      await running;
    }
  });
}
