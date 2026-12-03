import type { CoreEngineState, DashboardViewState } from "../api/contracts";

export type DashboardInput =
  | { kind: "loading" }
  | { kind: "unauthorized" }
  | { kind: "server-error" }
  | { kind: "offline" }
  | {
      kind: "success";
      displayName: string | null;
      serviceState: CoreEngineState;
      observedAt: string;
    };

export function toDashboardViewState(input: DashboardInput): DashboardViewState {
  switch (input.kind) {
    case "loading":
      return { kind: "loading" };
    case "unauthorized":
      return { kind: "unauthorized" };
    case "server-error":
      return { kind: "server-error" };
    case "offline":
      return { kind: "offline" };
    case "success":
      return {
        kind: "ready",
        displayName: input.displayName?.trim() || "INFINYX user",
        serviceState: input.serviceState,
        observedAt: input.observedAt,
      };
  }
}
