import { describe, expect, it } from "vitest";
import type { MetaProviderConnectionRecord } from "../../src/persistence/meta-provider-connection-repository.js";
import { decryptMetaProviderAccessToken, encryptMetaProviderAccessToken } from "../../src/security/meta-provider-token-crypto.js";
import { refreshAndRotateMetaInstagramConnection } from "../../src/security/meta-instagram-token-rotation.js";

const key = Buffer.alloc(32, 7);
const issuedAt = new Date("2026-12-10T00:00:00.000Z");
const expiresAt = new Date("2026-12-20T00:00:00.000Z");
const now = new Date("2026-12-12T00:00:00.000Z");

function connection(): MetaProviderConnectionRecord {
  return {
    tenantId: "tenant-a",
    provider: "instagram_login",
    providerAccountId: "instagram-account-a",
    accountUsername: "rinovyx",
    encryptedAccessToken: encryptMetaProviderAccessToken("old-access-token", key),
    grantedScopes: ["instagram_business_basic"],
    tokenIssuedAt: issuedAt,
    tokenExpiresAt: expiresAt,
    connectedByUserId: "11111111-1111-4111-8111-111111111111"
  };
}

describe("Meta Instagram token rotation orchestration", () => {
  it("refreshes outside persistence and submits an encrypted compare-and-swap replacement", async () => {
    let persisted: Parameters<NonNullable<Parameters<typeof refreshAndRotateMetaInstagramConnection>[0]["persist"]>>[0] | undefined;
    const fetcher: typeof fetch = async url => {
      const requested = new URL(String(url));
      expect(requested.searchParams.get("access_token")).toBe("old-access-token");
      return new Response(JSON.stringify({
        access_token: "new-access-token",
        token_type: "bearer",
        expires_in: 5_183_944
      }), { status: 200 });
    };
    const result = await refreshAndRotateMetaInstagramConnection({
      connection: connection(),
      encryptionKey: key,
      fetcher,
      now,
      persist: async rotation => { persisted = rotation; return true; }
    });
    expect(result).toBe("rotated");
    expect(persisted?.providerAccountId).toBe("instagram-account-a");
    expect(persisted?.expectedTokenIssuedAt).toEqual(issuedAt);
    expect(persisted?.expectedTokenExpiresAt).toEqual(expiresAt);
    expect(decryptMetaProviderAccessToken(persisted!.encryptedAccessToken, key)).toBe("new-access-token");
    expect(persisted?.tokenIssuedAt).toEqual(now);
    expect(persisted?.tokenExpiresAt.getTime()).toBeGreaterThan(expiresAt.getTime());
  });

  it("reports a compare-and-swap conflict without claiming success", async () => {
    const result = await refreshAndRotateMetaInstagramConnection({
      connection: connection(),
      encryptionKey: key,
      fetcher: async () => new Response(JSON.stringify({
        access_token: "new-access-token",
        token_type: "bearer",
        expires_in: 5_183_944
      }), { status: 200 }),
      now,
      persist: async () => false
    });
    expect(result).toBe("conflict");
  });

  it("does not persist when the provider refresh fails", async () => {
    let persisted = false;
    await expect(refreshAndRotateMetaInstagramConnection({
      connection: connection(),
      encryptionKey: key,
      fetcher: async () => new Response("{}", { status: 503 }),
      now,
      persist: async () => { persisted = true; return true; }
    })).rejects.toThrow();
    expect(persisted).toBe(false);
  });

  it("rejects a ciphertext that cannot be authenticated", async () => {
    const invalid = { ...connection(), encryptedAccessToken: Buffer.from("not-an-envelope") };
    await expect(refreshAndRotateMetaInstagramConnection({
      connection: invalid,
      encryptionKey: key,
      persist: async () => true,
      now
    })).rejects.toThrow();
  });
});
