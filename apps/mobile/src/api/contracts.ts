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

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isRfc3339Utc(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/.exec(value);
  if (!match) {
    return false;
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);

  if (
    year === 0 ||
    month < 1 ||
    month > 12 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false;
  }

  const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    isLeapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ][month - 1];

  return day >= 1 && day <= daysInMonth;
}

export function isCoreEngineServiceState(
  value: unknown,
): value is CoreEngineServiceState {
  return typeof value === "string" && serviceStates.includes(value as CoreEngineServiceState);
}

export function isMeResponse(value: unknown): value is MeResponse {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["id", "displayName", "email"]) ||
    typeof value.id !== "string" ||
    value.id.length === 0
  ) {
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
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["service"]) ||
    !isRecord(value.service) ||
    !hasOnlyKeys(value.service, ["state", "updatedAt"])
  ) {
    return false;
  }

  return (
    isCoreEngineServiceState(value.service.state) &&
    isRfc3339Utc(value.service.updatedAt)
  );
}

export function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["error"]) ||
    !isRecord(value.error) ||
    !hasOnlyKeys(value.error, ["code", "message", "requestId"])
  ) {
    return false;
  }

  const { code, message, requestId } = value.error;
  return (
    typeof code === "string" &&
    apiErrorCodes.includes(code as ApiErrorResponse["error"]["code"]) &&
    typeof message === "string" &&
    typeof requestId === "string" &&
    requestId.length > 0
  );
}
