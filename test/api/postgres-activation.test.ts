import { describe, expect, it, vi } from "vitest";
import { createPostgresCompositionIfEnabled } from "../../src/api/postgres-activation.js";

describe("PostgreSQL default-off activation boundary", () => {
  it("does not invoke the pool factory when integration is disabled", async () => {
    const createPool = vi.fn(async () => ({
      query: vi.fn(),
      end: vi.fn(async () => undefined)
    }));

    await expect(createPostgresCompositionIfEnabled({
      POSTGRES_IDENTITY_ENABLED: false
    }, createPool)).resolves.toBeUndefined();

    expect(createPool).not.toHaveBeenCalled();
  });

  it("validates all activation settings before invoking the pool factory", async () => {
    const createPool = vi.fn();

    await expect(createPostgresCompositionIfEnabled({
      POSTGRES_IDENTITY_ENABLED: true,
      POSTGRES_URL: "postgresql://app:secret@db.example.test/infinyx?sslmode=verify-full"
    }, createPool)).rejects.toThrow("POSTGRES_RUNTIME_SCOPE is required");

    expect(createPool).not.toHaveBeenCalled();
  });

  it("rejects a PostgreSQL URL without full TLS verification before pool creation", async () => {
    const createPool = vi.fn();

    await expect(createPostgresCompositionIfEnabled({
      POSTGRES_IDENTITY_ENABLED: true,
      POSTGRES_URL: "postgresql://app:secret@db.example.test/infinyx?sslmode=require",
      POSTGRES_RUNTIME_SCOPE: "test-runtime"
    }, createPool)).rejects.toThrow("sslmode=verify-full");

    expect(createPool).not.toHaveBeenCalled();
  });

  it("uses the injected pool factory only after explicit enablement", async () => {
    const pool = {
      query: vi.fn(async () => ({ rows: [] })),
      end: vi.fn(async () => undefined)
    };
    const createPool = vi.fn(async () => pool);
    const connectionString = "postgresql://app:secret@db.example.test/infinyx?sslmode=verify-full";

    const composition = await createPostgresCompositionIfEnabled({
      POSTGRES_IDENTITY_ENABLED: true,
      POSTGRES_URL: connectionString,
      POSTGRES_RUNTIME_SCOPE: "test-runtime"
    }, createPool);

    expect(createPool).toHaveBeenCalledOnce();
    expect(createPool).toHaveBeenCalledWith(connectionString);
    expect(composition?.core).toBeDefined();
    await composition?.closeDatabase();
    expect(pool.end).toHaveBeenCalledOnce();
  });
});
