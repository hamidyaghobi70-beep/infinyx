const test = require("node:test");
const assert = require("node:assert/strict");

const {
  isApiErrorResponse,
  isCoreEngineServiceState,
  isDashboardSummaryResponse,
  isMeResponse,
} = require("../.test-build/api/contracts.js");
const { mockApi } = require("../.test-build/api/mockApi.js");

test("accepts only documented Core Engine service states", () => {
  for (const state of ["unknown", "starting", "operational", "degraded", "unavailable"]) {
    assert.equal(isCoreEngineServiceState(state), true);
  }
  for (const state of ["online", "healthy", "", null, 1]) {
    assert.equal(isCoreEngineServiceState(state), false);
  }
});

test("validates identity responses and rejects malformed identities", () => {
  assert.equal(isMeResponse({ id: "user-1", displayName: "Demo", email: null }), true);
  assert.equal(isMeResponse({ id: "" }), false);
  assert.equal(isMeResponse(null), false);
  assert.equal(isMeResponse({ id: "user-1", email: 42 }), false);
});

test("validates dashboard state and timestamp", () => {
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
    isDashboardSummaryResponse({ service: { state: "unknown", updatedAt: "not-a-date" } }),
    false,
  );
});

test("validates the stable API error envelope", () => {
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
