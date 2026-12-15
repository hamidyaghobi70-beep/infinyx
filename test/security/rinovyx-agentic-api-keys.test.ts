import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  authenticateRinovyxAgenticApiKey,
  parseRinovyxAgenticApiKey,
  verifyRinovyxAgenticApiKeyDigest
} from "../../src/security/rinovyx-agentic-api-keys.js";

const token = "rvx_live_" + "a".repeat(24) + "." + "b".repeat(43);

describe("RINOVYX Agentic API key credential boundary", () => {
  it("parses only the versioned high-entropy bearer token format", () => {
    const parsed = parseRinovyxAgenticApiKey(token);
    expect(parsed?.keyId).toBe("a".repeat(24));
    expect(parsed?.digest).toEqual(createHash("sha256").update(token).digest());
    expect(parseRinovyxAgenticApiKey("rvx_live_short.secret")).toBeNull();
    expect(parseRinovyxAgenticApiKey("rvx_test_" + "a".repeat(24) + "." + "b".repeat(43))).toBeNull();
    expect(parseRinovyxAgenticApiKey("rvx_live_" + "A".repeat(24) + "." + "b".repeat(43))).toBeNull();
    expect(parseRinovyxAgenticApiKey("rvx_live_" + "a".repeat(24) + "." + "b".repeat(42))).toBeNull();
    expect(parseRinovyxAgenticApiKey("x".repeat(129))).toBeNull();
  });

  it("compares fixed-size key digests with constant-time comparison", () => {
    const digest = createHash("sha256").update(token).digest();
    expect(verifyRinovyxAgenticApiKeyDigest(digest, Buffer.from(digest))).toBe(true);
    expect(verifyRinovyxAgenticApiKeyDigest(digest, Buffer.alloc(32))).toBe(false);
    expect(verifyRinovyxAgenticApiKeyDigest(digest, Buffer.alloc(31))).toBe(false);
  });

  it("authenticates a valid key and returns only tenant scope metadata", async () => {
    const parsed = parseRinovyxAgenticApiKey(token)!;
    const calls: string[] = [];
    const result = await authenticateRinovyxAgenticApiKey({
      query: async <Row>(sql: string): Promise<readonly Row[]> => {
        calls.push(sql);
        if (sql.includes("api_key_lookup")) return [{
          tenant_id: "tenant-a",
          key_hash: parsed.digest,
          scopes: ["marketing.draft"],
          expires_at: "2027-01-01T00:00:00.000Z",
          revoked_at: null
        }] as unknown as Row[];
        return [{ touched: true }] as unknown as Row[];
      }
    }, token, new Date("2026-12-15T00:00:00.000Z"));
    expect(result).toEqual({
      tenantId: "tenant-a",
      keyId: "a".repeat(24),
      scopes: ["marketing.draft"]
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("api_key_lookup");
    expect(calls[1]).toContain("api_key_touch");
  });

  it("fails closed for mismatched, expired, revoked or invalid-scope credentials", async () => {
    const parsed = parseRinovyxAgenticApiKey(token)!;
    const lookup = (row: Record<string, unknown>) => ({
      query: async <Row>(sql: string): Promise<readonly Row[]> => {
        if (sql.includes("api_key_lookup")) return [row] as unknown as Row[];
        return [{ touched: true }] as unknown as Row[];
      }
    });
    const base = {
      tenant_id: "tenant-a",
      key_hash: parsed.digest,
      scopes: ["marketing.draft"],
      expires_at: "2027-01-01T00:00:00.000Z",
      revoked_at: null
    };
    const now = new Date("2026-12-15T00:00:00.000Z");
    expect(await authenticateRinovyxAgenticApiKey(lookup({ ...base, key_hash: Buffer.alloc(32) }), token, now)).toBeNull();
    expect(await authenticateRinovyxAgenticApiKey(lookup({ ...base, expires_at: "2026-12-14T00:00:00.000Z" }), token, now)).toBeNull();
    expect(await authenticateRinovyxAgenticApiKey(lookup({ ...base, revoked_at: "2026-12-14T00:00:00.000Z" }), token, now)).toBeNull();
    expect(await authenticateRinovyxAgenticApiKey(lookup({ ...base, scopes: ["admin"] }), token, now)).toBeNull();
  });
});
