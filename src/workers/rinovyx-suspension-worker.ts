import { createPostgresPool } from "../persistence/postgres-pool.js";
import { logger } from "../core/logger.js";
import { runRinovyxSuspensionSweep } from "../core/rinovyx-suspension-worker.js";

async function main(): Promise<void> {
  let pool: ReturnType<typeof createPostgresPool> | undefined;
  try {
    pool = createPostgresPool();
    const summary = await runRinovyxSuspensionSweep(pool);
    if (summary.failed_count > 0) {
      logger.error({ summary }, "RINOVYX automatic settlement and suspension sweep completed with tenant failures");
      process.exitCode = 1;
      return;
    }
    logger.info({ summary }, "RINOVYX automatic settlement and suspension sweep completed");
  } catch (error) {
    logger.error({ err: error }, "RINOVYX automatic settlement and suspension sweep failed");
    process.exitCode = 1;
  } finally {
    if (pool) {
      try {
        await pool.end();
      } catch (error) {
        logger.error({ err: error }, "RINOVYX suspension worker could not close its PostgreSQL pool");
        process.exitCode = 1;
      }
    }
  }
}

void main();
