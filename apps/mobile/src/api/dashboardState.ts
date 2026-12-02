import type { DashboardData } from "./dashboardLoader";

export type DashboardViewState =
  | { status: "loading" }
  | { status: "success"; data: DashboardData }
  | { status: "error"; message: string };

export type DashboardViewAction =
  | { type: "loading" }
  | { type: "loaded"; data: DashboardData }
  | { type: "failed"; message: string };

export const initialDashboardViewState: DashboardViewState = {
  status: "loading",
};

/**
 * Keep loading, success, and error transitions explicit and independently testable.
 */
export function reduceDashboardViewState(
  _state: DashboardViewState,
  action: DashboardViewAction,
): DashboardViewState {
  switch (action.type) {
    case "loading":
      return { status: "loading" };
    case "loaded":
      return { status: "success", data: action.data };
    case "failed":
      return { status: "error", message: action.message };
  }
}
