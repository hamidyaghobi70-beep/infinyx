import { describe, expect, it } from "vitest";
import {
  MemoryAccessError,
  MemoryOutcomeUnknownError
} from "../../src/core/memory-error.js";
import type { MemoryOutcomeUnknownContext } from "../../src/core/memory-error.js";

const validContext: MemoryOutcomeUnknownContext = {
  logicalOperationId: "018f1f6a-6a4d-7b2c-9a15-4a5a9c7d1f21",
  executionId: "018f1f6a-6a4d-7b2c-9a15-4a5a9c7d1f22",
  operation: "write",
  phase: "audit_finalization",
  effect: "observed_succeeded"
};

describe("MemoryOutcomeUnknownError", () => {
  it("exposes a typed, safe classification while preserving the MemoryAccessError contract", () => {
    const error = new MemoryOutcomeUnknownError(validContext);

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(MemoryAccessError);
    expect(error).toBeInstanceOf(MemoryOutcomeUnknownError);
    expect(error.name).toBe("MemoryOutcomeUnknownError");
    expect(error.code).toBe("MEMORY_OUTCOME_UNKNOWN");
    expect(error.logicalOperationId).toBe(validContext.logicalOperationId);
    expect(error.executionId).toBe(validContext.executionId);
    expect(error.operation).toBe("write");
    expect(error.phase).toBe("audit_finalization");
    expect(error.effect).toBe("observed_succeeded");
    expect(error.retry).toBe("resolve_same_operation_only");
    expect(error.message).toBe(
      "Memory operation outcome is unknown; resolve the same logical operation before retrying."
    );
    expect(error.cause).toBeUndefined();
  });

  it("supports each approved operation and uncertainty classification", () => {
    const cases: readonly MemoryOutcomeUnknownContext[] = [
      { ...validContext, operation: "read", phase: "prior_operation_lookup", effect: "may_have_occurred" },
      { ...validContext, operation: "write", phase: "backend_execution", effect: "may_have_occurred" },
      { ...validContext, operation: "delete", phase: "decision_recording", effect: "not_started" },
      { ...validContext, operation: "read", phase: "audit_finalization", effect: "observed_succeeded" }
    ];

    for (const context of cases) {
      const error = new MemoryOutcomeUnknownError(context);
      expect(error.operation).toBe(context.operation);
      expect(error.phase).toBe(context.phase);
      expect(error.effect).toBe(context.effect);
      expect(error.retry).toBe("resolve_same_operation_only");
    }
  });

  it.each([
    ["invalid logical operation ID", { ...validContext, logicalOperationId: "not-a-uuid" }],
    ["invalid execution ID", { ...validContext, executionId: "not-a-uuid" }],
    ["identical logical and execution IDs", { ...validContext, executionId: validContext.logicalOperationId }],
    ["unsupported operation", { ...validContext, operation: "update" }],
    ["unsupported phase", { ...validContext, phase: "unknown" }],
    ["unsupported effect", { ...validContext, effect: "failed" }],
    ["contradictory decision phase", { ...validContext, phase: "decision_recording", effect: "observed_succeeded" }],
    ["contradictory backend phase", { ...validContext, phase: "backend_execution", effect: "not_started" }],
    ["contradictory audit phase", { ...validContext, phase: "audit_finalization", effect: "may_have_occurred" }]
  ])("rejects %s", (_label, context) => {
    expect(() => new MemoryOutcomeUnknownError(context as MemoryOutcomeUnknownContext)).toThrow(TypeError);
  });

  it("rejects a missing context", () => {
    expect(() => new MemoryOutcomeUnknownError(undefined as never)).toThrow(TypeError);
  });

  it("snapshots accessor-backed context exactly once", () => {
    let reads = 0;
    const context = {
      get logicalOperationId() {
        reads += 1;
        return validContext.logicalOperationId;
      },
      executionId: validContext.executionId,
      operation: validContext.operation,
      phase: validContext.phase,
      effect: validContext.effect
    } as MemoryOutcomeUnknownContext;

    const error = new MemoryOutcomeUnknownError(context);

    expect(reads).toBe(1);
    expect(error.logicalOperationId).toBe(validContext.logicalOperationId);
  });

  it("rejects a context whose accessor throws without exposing its value", () => {
    const context = {
      get logicalOperationId(): string {
        throw new Error("sensitive-context-detail");
      },
      executionId: validContext.executionId,
      operation: validContext.operation,
      phase: validContext.phase,
      effect: validContext.effect
    } as MemoryOutcomeUnknownContext;

    let caught: unknown;
    try {
      new MemoryOutcomeUnknownError(context);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(TypeError);
    expect((caught as Error).message).toBe("Outcome-unknown context is invalid.");
    expect((caught as Error).message).not.toContain("sensitive-context-detail");
  });
});
