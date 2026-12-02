const test = require("node:test");
const assert = require("node:assert/strict");

const {
  isApiErrorResponse,
  isCoreEngineServiceState,
  isDashboardSummaryResponse,
  isMeResponse,
} = require("../.test-build/api/contracts.js");
const { mockApi } = require("../.test-build/api/mockApi.js");
const { loadDashboard } = require("../.test-build/api/dashboardLoader.js");
const {
  initialDashboardViewState,
  reduceDashboardViewState,
} = require("../.test-build/api/dashboardState.js");

test("accepts only documented Core Engine service states", () => {
  for (const state of ["unknown", "starting", "operational", "degraded", "unavailable"]) {
    assert.equal(isCoreEngineServiceState(state), true);
  }
  for (const state of ["online", "healthy", "", null, 1]) {
    assert.equal(isCoreEngineServiceState(state), false);
  }
});

test("validates identity responses and rejects malformed or expanded identities", () => {
  assert.equal(isMeResponse({ id: "user-1", displayName: "Demo", email: null }), true);
  assert.equal(isMeResponse({ id: "" }), false);
  assert.equal(isMeResponse(null), false);
  assert.equal(isMeResponse({ id: "user-1", email: 42 }), false);
  assert.equal(isMeResponse({ id: "user-1", roles: ["admin"] }), false);
});

test("validates dashboard state, strict UTC timestamp, and response shape", () => {
  assert.equal(
    isDashboardSummaryResponse({
      service: { state: "unknown", updatedAt: "2026-12-02T00:00:00.000Z" },
    }),
    true,
  );
  assert.equal(
    isDashboardSummaryResponse({
      service: { state: "online", updatedAt: "2026-12-02T00:00:00.000Z" },
    }),
    false,
  );
  assert.equal(
    isDashboardSummaryResponse({
      service: { state: "unknown", updatedAt: "2026-12-02T00:00:00.000Z", host: "internal" },
    }),
    false,
  );
  assert.equal(
    isDashboardSummaryResponse({
      service: { state: "unknown", updatedAt: "2026-12-02T00:00:00" },
    }),
    false,
  );
  assert.equal(
    isDashboardSummaryResponse({
      service: { state: "unknown", updatedAt: "not-a-date" },
    }),
    false,
  );
  for (const updatedAt of [
    "2026-02-30T00:00:00Z",
    "2025-02-29T00:00:00Z",
    "2026-13-01T00:00:00Z",
    "2026-12-02T24:00:00Z",
    "2026-12-02T00:60:00Z",
    "2026-12-02T00:00:60Z",
  ]) {
    assert.equal(
      isDashboardSummaryResponse({
        service: { state: "unknown", updatedAt },
      }),
      false,
      `expected invalid timestamp to be rejected: ${updatedAt}`,
    );
  }
  assert.equal(
    isDashboardSummaryResponse({
      service: { state: "unknown", updatedAt: "2024-02-29T23:59:59.123Z" },
    }),
    true,
  );
});

test("validates the stable API error envelope and rejects extra fields", () => {
  assert.equal(
    isApiErrorResponse({
      error: {
        code: "AUTHENTICATION_REQUIRED",
        message: "Authentication required",
        requestId: "req-1",
      },
    }),
    true,
  );
  assert.equal(
    isApiErrorResponse({
      error: { code: "UNAUTHORIZED", message: "No", requestId: "req-2" },
    }),
    false,
  );
  assert.equal(
    isApiErrorResponse({
      error: { code: "FORBIDDEN", message: "No", requestId: "req-3", debug: "secret" },
    }),
    false,
  );
});

test("mock adapter returns valid local-only contract fixtures", async () => {
  const [identity, dashboard] = await Promise.all([
    mockApi.getMe(),
    mockApi.getDashboardSummary(),
  ]);
  assert.equal(isMeResponse(identity), true);
  assert.equal(isDashboardSummaryResponse(dashboard), true);
  assert.equal(dashboard.service.state, "unknown");
});


test("dashboard loader returns both resources from the API adapter", async () => {
  const dashboard = await loadDashboard(mockApi);
  assert.equal(dashboard.me.id, "mock-user");
  assert.equal(dashboard.summary.service.state, "unknown");
});

test("dashboard loader rejects partial results when either resource fails", async () => {
  const failingApi = {
    getMe: async () => ({ id: "user-1" }),
    getDashboardSummary: async () => {
      throw new Error("simulated service failure");
    },
  };
  await assert.rejects(loadDashboard(failingApi), /simulated service failure/);
});


test("dashboard view state starts in loading state", () => {
  assert.deepEqual(initialDashboardViewState, { status: "loading" });
});

test("dashboard view state transitions from loading to success", () => {
  const data = {
    me: { id: "mock-user", displayName: "INFINYX Demo", email: null },
    summary: { service: { state: "unknown", updatedAt: "1970-01-01T00:00:00.000Z" } },
  };
  const state = reduceDashboardViewState(initialDashboardViewState, {
    type: "loaded",
    data,
  });
  assert.deepEqual(state, { status: "success", data });
});

test("dashboard view state exposes a recoverable error state", () => {
  const failed = reduceDashboardViewState(initialDashboardViewState, {
    type: "failed",
    message: "Demo data could not be loaded.",
  });
  assert.deepEqual(failed, {
    status: "error",
    message: "Demo data could not be loaded.",
  });
  const retried = reduceDashboardViewState(failed, { type: "loading" });
  assert.deepEqual(retried, { status: "loading" });
});
