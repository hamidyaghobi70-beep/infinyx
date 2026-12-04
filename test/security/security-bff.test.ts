import { describe, expect, it, vi } from "vitest";
import { createSecurityBffServer } from "../../src/web/security-bff.js";
import { OidcBffConfigurationError } from "../../src/web/oidc-bff.js";
import type { Pool } from "pg";

describe("createSecurityBffServer", () => {
  it("rejects invalid provider configuration before creating a server or touching the database", async () => {
    const connect = vi.fn();
    const pool = { connect } as unknown as Pool;
    await expect(createSecurityBffServer({
      pool,
      configuration: {
        issuer: "http://issuer.invalid",
        clientId: "client",
        clientSecret: "secret",
        redirectUri: "http://localhost/auth/callback",
        publicOrigin: "http://localhost"
      },
      sessionEncryptionKey: Buffer.alloc(32, 1),
      transactionEncryptionKey: Buffer.alloc(32, 2)
    })).rejects.toBeInstanceOf(OidcBffConfigurationError);
    expect(connect).not.toHaveBeenCalled();
  });
});
