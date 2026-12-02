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

const serviceStates: readonly CoreEngineServiceState[] = [
  "unknown",
  "starting",
  "operational",
  "degraded",
  "unavailable",
];

const apiErrorCodes: readonly ApiErrorResponse["error"]["code"][] = [
  "INVALID_REQUEST",
  "AUTHENTICATION_REQUIRED",
  "FORBIDDEN",
  "NOT_FOUND",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  "SERVICE_UNAVAILABLE",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isCoreEngineServiceState(
  value: unknown,
): value is CoreEngineServiceState {
  return typeof value === "string" && serviceStates.includes(value as CoreEngineServiceState);
}

export function isMeResponse(value: unknown): value is MeResponse {
  if (!isRecord(value) || typeof value.id !== "string" || value.id.length === 0) {
    return false;
  }

  return (
    (value.displayName === undefined ||
      value.displayName === null ||
      typeof value.displayName === "string") &&
    (value.email === undefined || value.email === null || typeof value.email === "string")
  );
}

export function isDashboardSummaryResponse(
  value: unknown,
): value is DashboardSummaryResponse {
  if (!isRecord(value) || !isRecord(value.service)) return false;

  const updatedAt = value.service.updatedAt;
  return (
    isCoreEngineServiceState(value.service.state) &&
    typeof updatedAt === "string" &&
    updatedAt.length > 0 &&
    Number.isFinite(Date.parse(updatedAt))
  );
}

export function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  if (!isRecord(value) || !isRecord(value.error)) return false;

  const { code, message, requestId } = value.error;
  return (
    typeof code === "string" &&
    apiErrorCodes.includes(code as ApiErrorResponse["error"]["code"]) &&
    typeof message === "string" &&
    typeof requestId === "string" &&
    requestId.length > 0
  );
}
