import type {
  ApiErrorResponse,
  CoreEngineServiceState,
  DashboardSummaryResponse,
  MeResponse,
} from "./contracts";

// Compile-time contract fixtures: these are checked by the existing TypeScript CI.
const validIdentity = {
  id: "contract-user",
  displayName: "Contract User",
  email: null,
} satisfies MeResponse;

const validDashboard = {
  service: {
    state: "unknown",
    updatedAt: "2026-12-02T00:00:00.000Z",
  },
} satisfies DashboardSummaryResponse;

const validError = {
  error: {
    code: "AUTHENTICATION_REQUIRED",
    message: "Authentication is required.",
    requestId: "request-contract",
  },
} satisfies ApiErrorResponse;

const validServiceStates = [
  "unknown",
  "starting",
  "operational",
  "degraded",
  "unavailable",
] satisfies CoreEngineServiceState[];

// @ts-expect-error Unknown service states must not enter the v1 contract.
const invalidServiceState: CoreEngineServiceState = "online";

// @ts-expect-error Error codes must use the stable v1 vocabulary.
const invalidErrorCode: ApiErrorResponse["error"]["code"] = "UNAUTHORIZED";

void [
  validIdentity,
  validDashboard,
  validError,
  validServiceStates,
  invalidServiceState,
  invalidErrorCode,
];
