import type { DashboardSummaryResponse, MeResponse } from "./contracts";
import type { MobileApi } from "./mockApi";

export type DashboardData = {
  me: MeResponse;
  summary: DashboardSummaryResponse;
};

/**
 * Load both read-only dashboard resources as one consistent UI operation.
 * A partial result is never returned if either request fails.
 */
export async function loadDashboard(api: MobileApi): Promise<DashboardData> {
  const [me, summary] = await Promise.all([
    api.getMe(),
    api.getDashboardSummary(),
  ]);
  return { me, summary };
}
