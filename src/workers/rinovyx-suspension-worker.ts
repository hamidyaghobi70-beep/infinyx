import { createPostgresPool } from "../persistence/postgres-pool.js";
import { logger } from "../core/logger.js";
import { runRinovyxSuspensionSweep } from "../core/rinovyx-suspension-worker.js";

async function main(): Promise<void> {
  const pool = createPostgresPool();
  try {
    const summary = await runRinovyxSuspensionSweep(pool);
    if (summary.failed_count > 0) {
      logger.error({ summary }, "RINOVYX automatic suspension sweep completed with tenant failures");
      process.exitCode = 1;
      return;
    }
    logger.info({ summary }, "RINOVYX automatic suspension sweep completed");
  } catch (error) {
    logger.error({ err: error }, "RINOVYX automatic suspension sweep failed");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void main();
