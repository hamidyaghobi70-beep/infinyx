export type CoreEngineState =
  | "ready"
  | "degraded"
  | "unavailable"
  | "unknown";

export interface DashboardSummaryResponse {
  data: {
    core_engine: {
      state: CoreEngineState;
      observed_at: string;
    };
  };
  request_id: string;
}

export interface CurrentUserResponse {
  data: {
    subject: string;
    display_name: string | null;
  };
  request_id: string;
}

export type DashboardViewState =
  | { kind: "loading" }
  | { kind: "ready"; displayName: string; serviceState: CoreEngineState; observedAt: string }
  | { kind: "empty" }
  | { kind: "unauthorized" }
  | { kind: "server-error" }
  | { kind: "offline" };

export function isCoreEngineState(value: unknown): value is CoreEngineState {
  return (
    value === "ready" ||
    value === "degraded" ||
    value === "unavailable" ||
    value === "unknown"
  );
}
