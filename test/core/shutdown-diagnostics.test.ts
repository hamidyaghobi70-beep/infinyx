import { describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { CoreError } from "../../src/core/core-error.js";
import { createShutdownDiagnosticsSnapshot } from "../../src/core/shutdown-diagnostics.js";
import type { DiagnosticsAuthorizationPort } from "../../src/core/shutdown-diagnostics.js";

describe("ENG-002 sanitized shutdown diagnostics", () => {
  it("denies diagnostics when no host authorization service is configured", async () => {
    const engine = new CoreEngine({ diagnosticsScope: "runtime-a" });
    await expect(engine.readShutdownDiagnostics("operator-1", "runtime-a"))
      .resolves.toEqual({ status: "denied" });
  });

  it("authorizes a scoped read and returns only a deeply immutable allowlisted snapshot", async () => {
    const authorize = vi.fn(async () => ({
      role: "security_quality_reviewer" as const,
      principalId: "opaque-principal",
      runtimeScope: "runtime-a",
      fields: [
        "lifecycleState", "blockerCodes", "effectiveDrainDeadlineMs",
        "deadlineSource", "observedAt", "cause"
      ] as const,
      expiresAtMonotonic: Number.MAX_SAFE_INTEGER
    }));
    const authorizer: DiagnosticsAuthorizationPort = { authorize };
    const engine = new CoreEngine({
      protectedOperationShutdown: { drainDeadlineMs: 137 },
      diagnosticsAuthorizer: authorizer,
      diagnosticsScope: "runtime-a"
    });

    const result = await engine.readShutdownDiagnostics("opaque-principal", "runtime-a");
    expect(result.status).toBe("granted");
    if (result.status !== "granted") return;
    expect(authorize).toHaveBeenCalledWith(expect.objectContaining({
      principalId: "opaque-principal",
      runtimeScope: "runtime-a",
      capability: "diagnostics:read"
    }));
    expect(result.snapshot).toMatchObject({
      lifecycleState: "created",
      blockerCodes: [],
      effectiveDrainDeadlineMs: 137,
      deadlineSource: "explicit"
    });
    expect(Object.keys(result.snapshot).sort()).toEqual([
      "blockerCodes", "deadlineSource", "effectiveDrainDeadlineMs", "lifecycleState", "observedAt"
    ]);
    expect(Object.isFrozen(result.snapshot)).toBe(true);
    expect(Object.isFrozen(result.snapshot.blockerCodes)).toBe(true);
    expect(Reflect.set(result.snapshot as object, "lifecycleState", "running")).toBe(false);
  });

  it("fails closed for scope mismatch, stale grants, and authorization-service errors", async () => {
    const stale: DiagnosticsAuthorizationPort = {
      authorize: async () => ({
        role: "security_quality_reviewer",
        principalId: "reviewer",
        runtimeScope: "runtime-a",
        fields: ["lifecycleState", "blockerCodes", "effectiveDrainDeadlineMs", "deadlineSource", "observedAt", "cause"],
        expiresAtMonotonic: 0
      })
    };
    const staleEngine = new CoreEngine({
      diagnosticsAuthorizer: stale,
      diagnosticsScope: "runtime-a"
    });
    expect(await staleEngine.readShutdownDiagnostics("reviewer", "runtime-a"))
      .toEqual({ status: "denied" });
    expect(await staleEngine.readShutdownDiagnostics("reviewer", "runtime-b"))
      .toEqual({ status: "denied" });

    const broken: DiagnosticsAuthorizationPort = {
      authorize: async () => { throw new Error("sensitive authorization backend detail"); }
    };
    const brokenEngine = new CoreEngine({
      diagnosticsAuthorizer: broken,
      diagnosticsScope: "runtime-a"
    });
    expect(await brokenEngine.readShutdownDiagnostics("reviewer", "runtime-a"))
      .toEqual({ status: "denied" });
  });

  it("marks the omitted provisional deadline as default", async () => {
    const engine = new CoreEngine({
      diagnosticsScope: "runtime-a",
      diagnosticsAuthorizer: {
        authorize: async () => ({
          role: "security_quality_reviewer",
          principalId: "reviewer",
          runtimeScope: "runtime-a",
          fields: ["lifecycleState", "blockerCodes", "effectiveDrainDeadlineMs", "deadlineSource", "observedAt", "cause"],
          expiresAtMonotonic: Number.MAX_SAFE_INTEGER
        })
      }
    });
    const result = await engine.readShutdownDiagnostics("reviewer", "runtime-a");
    expect(result.status).toBe("granted");
    if (result.status === "granted") {
      expect(result.snapshot.effectiveDrainDeadlineMs).toBe(30_000);
      expect(result.snapshot.deadlineSource).toBe("default");
    }
  });
});


  it("drops error messages, stacks, nested causes, and arbitrary sensitive properties", () => {
    const sensitive = new TypeError("private caller token: secret-value");
    Object.assign(sensitive, {
      code: "PROTECTED_OPERATION_DRAIN_TIMEOUT",
      secret: "must-not-appear",
      cause: new Error("nested-secret")
    });
    const snapshot = createShutdownDiagnosticsSnapshot({
      lifecycleState: "stopping",
      blockerCodes: ["PROTECTED_OPERATION_DRAIN_TIMEOUT"],
      effectiveDrainDeadlineMs: 137,
      deadlineSource: "explicit",
      observedAt: "2026-12-03T00:00:00.000Z",
      cause: sensitive
    });
    expect(snapshot.cause).toEqual({
      name: "TypeError",
      code: "PROTECTED_OPERATION_DRAIN_TIMEOUT"
    });
    expect(JSON.stringify(snapshot)).not.toContain("secret");
    expect(JSON.stringify(snapshot)).not.toContain("nested");
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.cause)).toBe(true);
    expect(Object.isFrozen(snapshot.blockerCodes)).toBe(true);
    expect(Object.keys(snapshot.cause ?? {}).sort()).toEqual(["code", "name"]);
  });


  it("returns only fields explicitly requested and granted", async () => {
    const authorize = vi.fn(async () => ({
      role: "runtime_operator" as const,
      principalId: "operator-1",
      runtimeScope: "runtime-a",
      fields: ["lifecycleState"] as const,
      expiresAtMonotonic: Number.MAX_SAFE_INTEGER
    }));
    const engine = new CoreEngine({
      diagnosticsAuthorizer: { authorize },
      diagnosticsScope: "runtime-a"
    });
    const result = await engine.readShutdownDiagnostics(
      "operator-1", "runtime-a", ["lifecycleState"]
    );
    expect(authorize).toHaveBeenCalledWith(expect.objectContaining({
      requestedFields: ["lifecycleState"]
    }));
    expect(result).toEqual({ status: "granted", snapshot: { lifecycleState: "created" } });
  });


  it("denies unknown roles and rechecks revocation on every read", async () => {
    let granted = true;
    const authorize = vi.fn(async () => granted ? ({
      role: "runtime_operator" as const,
      principalId: "operator-1",
      runtimeScope: "runtime-a",
      fields: ["lifecycleState"] as const,
      expiresAtMonotonic: Number.MAX_SAFE_INTEGER
    }) : undefined);
    const engine = new CoreEngine({
      diagnosticsAuthorizer: { authorize },
      diagnosticsScope: "runtime-a"
    });
    expect(await engine.readShutdownDiagnostics("operator-1", "runtime-a", ["lifecycleState"]))
      .toMatchObject({ status: "granted" });
    granted = false;
    expect(await engine.readShutdownDiagnostics("operator-1", "runtime-a", ["lifecycleState"]))
      .toEqual({ status: "denied" });
    expect(authorize).toHaveBeenCalledTimes(2);

    const unknownRole = new CoreEngine({
      diagnosticsScope: "runtime-a",
      diagnosticsAuthorizer: {
        authorize: async () => ({
          role: "unknown" as never,
          principalId: "unknown",
          runtimeScope: "runtime-a",
          fields: ["lifecycleState"],
          expiresAtMonotonic: Number.MAX_SAFE_INTEGER
        })
      }
    });
    expect(await unknownRole.readShutdownDiagnostics("unknown", "runtime-a", ["lifecycleState"]))
      .toEqual({ status: "denied" });
  });


  it("does not pass diagnostics access or registries into ModuleContext", async () => {
    const engine = new CoreEngine();
    let moduleContext: unknown;
    engine.register({
      id: "diagnostics-boundary",
      version: "1.0.0",
      initialize: (context) => { moduleContext = context; }
    });
    await engine.initialize();
    expect(moduleContext).not.toHaveProperty("readShutdownDiagnostics");
    expect(moduleContext).not.toHaveProperty("diagnosticsAuthorizer");
    expect(moduleContext).not.toHaveProperty("diagnosticsRegistry");
    expect(moduleContext).not.toHaveProperty("activeInvocations");
    await engine.stop();
  });


  it("keeps invalid shutdown configuration errors stable and free of caller details", () => {
    let thrown: unknown;
    try {
      new CoreEngine({ protectedOperationShutdown: { drainDeadlineMs: Number.NaN } });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CoreError);
    expect(thrown).toMatchObject({ code: "PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID" });
    expect((thrown as CoreError).details).toBeUndefined();
    expect(JSON.stringify(thrown)).not.toContain("NaN");
    const cause = new RangeError("sensitive configuration payload");
    Object.assign(cause, { code: "PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID" });
    const snapshot = createShutdownDiagnosticsSnapshot({
      lifecycleState: "created",
      blockerCodes: ["PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID"],
      effectiveDrainDeadlineMs: 30_000,
      deadlineSource: "default",
      observedAt: "2026-12-03T00:00:00.000Z",
      cause
    });
    expect(snapshot.blockerCodes).toEqual(["PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID"]);
    expect(snapshot.cause).toEqual({
      name: "RangeError",
      code: "PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID"
    });
    expect(JSON.stringify(snapshot)).not.toContain("sensitive");
  });


  it("rejects a grant bound to a different authenticated principal", async () => {
    const engine = new CoreEngine({
      diagnosticsScope: "runtime-a",
      diagnosticsAuthorizer: {
        authorize: async () => ({
          role: "runtime_operator",
          principalId: "another-principal",
          runtimeScope: "runtime-a",
          fields: ["lifecycleState"],
          expiresAtMonotonic: Number.MAX_SAFE_INTEGER
        })
      }
    });
    expect(await engine.readShutdownDiagnostics("operator-1", "runtime-a", ["lifecycleState"]))
      .toEqual({ status: "denied" });
  });


describe("ENG-002 diagnostics role field matrix", () => {
  it("allows runtime operators operational fields but denies sanitized cause metadata", async () => {
    const engine = new CoreEngine({
      diagnosticsScope: "runtime-a",
      diagnosticsAuthorizer: {
        authorize: async () => ({
          role: "runtime_operator",
          principalId: "operator-1",
          runtimeScope: "runtime-a",
          fields: ["lifecycleState", "blockerCodes", "effectiveDrainDeadlineMs", "deadlineSource", "observedAt"],
          expiresAtMonotonic: Number.MAX_SAFE_INTEGER
        })
      }
    });
    const allowed = await engine.readShutdownDiagnostics("operator-1", "runtime-a", ["lifecycleState"]);
    expect(allowed.status).toBe("granted");
    const denied = await engine.readShutdownDiagnostics("operator-1", "runtime-a", ["cause"]);
    expect(denied).toEqual({ status: "denied" });
  });

  it("rejects duplicate grant fields and role-escalated fields", async () => {
    const duplicate = new CoreEngine({
      diagnosticsScope: "runtime-a",
      diagnosticsAuthorizer: {
        authorize: async () => ({
          role: "runtime_operator",
          principalId: "operator-1",
          runtimeScope: "runtime-a",
          fields: ["lifecycleState", "lifecycleState"],
          expiresAtMonotonic: Number.MAX_SAFE_INTEGER
        })
      }
    });
    expect(await duplicate.readShutdownDiagnostics("operator-1", "runtime-a", ["lifecycleState"]))
      .toEqual({ status: "denied" });

    const escalated = new CoreEngine({
      diagnosticsScope: "runtime-a",
      diagnosticsAuthorizer: {
        authorize: async () => ({
          role: "runtime_operator",
          principalId: "operator-1",
          runtimeScope: "runtime-a",
          fields: ["cause"],
          expiresAtMonotonic: Number.MAX_SAFE_INTEGER
        })
      }
    });
    expect(await escalated.readShutdownDiagnostics("operator-1", "runtime-a", ["cause"]))
      .toEqual({ status: "denied" });
  });
});

describe("ENG-002 diagnostics cleanup regression", () => {
  it("clears blocker and cause diagnostics after a timed-out drain later succeeds", async () => {
    const engine = new CoreEngine({
      protectedOperationShutdown: { drainDeadlineMs: 5 },
      policy: { evaluate: async () => ({ effect: "allow" as const, reason: "test allow" }) },
      diagnosticsScope: "runtime-a",
      diagnosticsAuthorizer: {
        authorize: async (request) => ({
          role: "security_quality_reviewer",
          principalId: request.principalId,
          runtimeScope: request.runtimeScope,
          fields: request.requestedFields,
          expiresAtMonotonic: Number.MAX_SAFE_INTEGER
        })
      }
    });
    let release!: () => void;
    let handlerStarted!: () => void;
    const started = new Promise<void>((resolve) => { handlerStarted = resolve; });
    const operation = engine.registerProtectedOperation({
      id: "diagnostics-cleanup-probe",
      action: "record.write",
      resource: "record:diagnostics-cleanup",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => {
        handlerStarted();
        await new Promise<void>((resolve) => { release = resolve; });
        return "done";
      }
    });

    await engine.initialize();
    await engine.start();
    const pending = engine.protectedOperations.execute(
      operation, { actorId: "diagnostics-cleanup-test" }, "input"
    );
    await started;

    await expect(engine.stop()).rejects.toMatchObject({
      code: "PROTECTED_OPERATION_DRAIN_TIMEOUT"
    });
    const timedOut = await engine.readShutdownDiagnostics(
      "reviewer", "runtime-a", ["lifecycleState", "blockerCodes", "cause"]
    );
    expect(timedOut).toMatchObject({
      status: "granted",
      snapshot: {
        lifecycleState: "stopping",
        blockerCodes: ["PROTECTED_OPERATION_DRAIN_TIMEOUT"]
      }
    });

    release();
    await expect(pending).resolves.toMatchObject({ status: "executed", value: "done" });
    await engine.stop();

    const recovered = await engine.readShutdownDiagnostics(
      "reviewer", "runtime-a", ["lifecycleState", "blockerCodes", "cause"]
    );
    expect(recovered).toEqual({
      status: "granted",
      snapshot: {
        lifecycleState: "stopped",
        blockerCodes: []
      }
    });
  });
});
