import type {
  DashboardSummaryResponse,
  MeResponse,
} from "./contracts";

export interface MobileApi {
  getMe(): Promise<MeResponse>;
  getDashboardSummary(): Promise<DashboardSummaryResponse>;
}

/**
 * Local-only fixture adapter.
 * It never performs network requests and must not be used as production data.
 */
export const mockApi: MobileApi = {
  async getMe() {
    return {
      id: "mock-user",
      displayName: "INFINYX Demo",
      email: null,
    };
  },

  async getDashboardSummary() {
    return {
      service: {
        state: "unknown",
        updatedAt: new Date(0).toISOString(),
      },
    };
  },
};
