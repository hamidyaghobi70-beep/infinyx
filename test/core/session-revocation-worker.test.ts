import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionRevocationWorkerModule } from "../../src/core/session-revocation-worker.js";

const ready = {
  role_name: "infinyx_session_revocation_worker",
  identity_function_available: true, identity_function_execute: true,
  account_function_available: true, account_function_execute: true,
  identity_failure_function_available: true, identity_failure_function_execute: true,
  account_failure_function_available: true, account_failure_function_execute: true,
  can_login: true, noinherit: true, is_superuser: false, can_create_db: false,
  can_create_role: false, can_replicate: false, bypass_rls: false,
  has_create_schema: false, is_app_role: false, is_executor_member: false,
  has_role_memberships: false, has_any_table_privileges: false, has_any_sequence_privileges: false,
  identity_table_select: false, identity_table_update: false,
  identity_outbox_id_select: true, identity_user_id_select: true,
  identity_requested_at_select: true, identity_attempts_select: true,
  identity_completed_at_select: true, identity_attempts_update: false, identity_last_error_update: false,
  identity_completed_at_update: false,
  account_table_select: false, account_table_update: false,
  account_outbox_id_select: true, account_user_id_select: true,
  account_requested_at_select: true, account_attempts_select: true,
  account_completed_at_select: true, account_attempts_update: false, account_last_error_update: false,
  account_completed_at_update: false,
  web_sessions_select: false, web_sessions_update: false
};

describe("RINOVYX session revocation worker", () => {
  afterEach(() => vi.useRealTimers());

  it("uses the isolated worker identity to complete both outboxes", async () => {
    vi.useFakeTimers();
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [ready] })
      .mockResolvedValueOnce({ rows: [{ outbox_id: "10000000-0000-4000-8000-000000000001", user_id: "20000000-0000-4000-8000-000000000001" }] })
      .mockResolvedValueOnce({ rows: [{ completed: true }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [{ outbox_id: "10000000-0000-4000-8000-000000000002", user_id: "20000000-0000-4000-8000-000000000002" }] })
      .mockResolvedValueOnce({ rows: [{ completed: true }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] });
    const logger = { info: vi.fn(), error: vi.fn() };
    const worker = createSessionRevocationWorkerModule({ query } as never, logger, {
      intervalMs: 1_000, batchSize: 20
    });

    await worker.initialize?.({} as never);
    expect(query.mock.calls[0]?.[0]).toContain("infinyx_session_revocation_worker");
    expect(query.mock.calls[0]?.[0]).toContain("has_column_privilege");
    await worker.start?.({} as never);

    expect(query).toHaveBeenCalledTimes(7);
    expect(query.mock.calls[1]?.[0]).toContain("identity_session_revocation_outbox");
    expect(query.mock.calls[2]?.[0]).toContain("complete_identity_session_revocation");
    expect(query.mock.calls[3]?.[0]).toContain("attempts >= $1");
    expect(query.mock.calls[4]?.[0]).toContain("user_account_session_revocation_outbox");
    expect(query.mock.calls[5]?.[0]).toContain("complete_user_account_session_revocation");
    expect(query.mock.calls[6]?.[0]).toContain("attempts >= $1");
    expect(query.mock.calls[1]?.[1]).toEqual([8, 20]);
    expect(logger.info).toHaveBeenCalledWith(
      { completed: 2, failed: 0, skipped: 0 },
      "RINOVYX session revocation batch processed"
    );

    await worker.stop?.({} as never);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(query).toHaveBeenCalledTimes(7);
  });

  it("records failures through a narrow SECURITY DEFINER function and alerts on exhausted rows", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [ready] })
      .mockResolvedValueOnce({ rows: [{ outbox_id: "10000000-0000-4000-8000-000000000001", user_id: "20000000-0000-4000-8000-000000000001" }] })
      .mockRejectedValueOnce(new Error("sensitive database detail"))
      .mockResolvedValueOnce({ rows: [{ recorded: true }] })
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] });
    const logger = { info: vi.fn(), error: vi.fn() };
    const worker = createSessionRevocationWorkerModule({ query } as never, logger);

    await worker.initialize?.({} as never);
    await worker.start?.({} as never);

    expect(query.mock.calls[3]?.[0]).toContain("record_identity_session_revocation_failure");
    expect(query.mock.calls[3]?.[1]).toEqual([
      "10000000-0000-4000-8000-000000000001",
      "20000000-0000-4000-8000-000000000001"
    ]);
    expect(logger.error).toHaveBeenCalledWith(
      { identityExhausted: 1, accountExhausted: 0, maxAttempts: 8 },
      "RINOVYX session revocation outbox rows exhausted retries and require operator review"
    );
    await worker.stop?.({} as never);
  });

  it("fails closed for missing functions or a broader database identity", async () => {
    const invalidRows = [
      { identity_function_execute: false },
      { account_function_available: false },
      { role_name: "rinovyx_runtime" },
      { can_login: false },
      { noinherit: false },
      { is_superuser: true },
      { bypass_rls: true },
      { is_app_role: true },
      { is_executor_member: true },
      { has_role_memberships: true },
      { has_any_table_privileges: true },
      { has_any_sequence_privileges: true },
      { identity_table_select: true },
      { identity_attempts_update: true },
      { identity_completed_at_update: true },
      { web_sessions_select: true }
    ];
    for (const invalid of invalidRows) {
      const query = vi.fn().mockResolvedValue({
        rows: [{ ...ready, ...invalid }]
      });
      const worker = createSessionRevocationWorkerModule(
        { query } as never, { info: vi.fn(), error: vi.fn() }
      );
      await expect(worker.initialize?.({} as never)).rejects.toThrow(/dedicated non-superuser/u);
    }
  });

  it("rejects unsafe polling bounds", () => {
    const pool = { query: vi.fn() } as never;
    const logger = { info: vi.fn(), error: vi.fn() };
    expect(() => createSessionRevocationWorkerModule(pool, logger, { intervalMs: 0 })).toThrow(/intervalMs/u);
    expect(() => createSessionRevocationWorkerModule(pool, logger, { batchSize: 201 })).toThrow(/batchSize/u);
  });
});
