export type CoreEngineServiceState =
  | "unknown"
  | "starting"
  | "operational"
  | "degraded"
  | "unavailable";

export interface MeResponse {
  id: string;
  displayName?: string | null;
  email?: string | null;
}

export interface DashboardSummaryResponse {
  service: {
    state: CoreEngineServiceState;
    updatedAt: string;
  };
}

export interface ApiErrorResponse {
  error: {
    code:
      | "INVALID_REQUEST"
      | "AUTHENTICATION_REQUIRED"
      | "FORBIDDEN"
      | "NOT_FOUND"
      | "RATE_LIMITED"
      | "INTERNAL_ERROR"
      | "SERVICE_UNAVAILABLE";
    message: string;
    requestId: string;
  };
}
