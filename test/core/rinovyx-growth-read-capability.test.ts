import { describe, expect, it } from "vitest";
import { createRinovyxGrowthReadCapability } from "../../src/core/rinovyx-growth-read-capability.js";
import { withTenantTransaction } from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";

function createPool() {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_growth_attribution_events")) {
        return { rows: [{ channel: "seller_social", landing_views: "12", unique_visitors: "9" }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_seller_referral_conversions")) {
        return { rows: [{ link_id: "00000000-0000-4000-8000-000000000031", link_code: "ABC123", conversions: "2", latest_conversion_at: "2026-12-16T10:00:00.000Z" }], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_growth_links")) {
        return { rows: [{ link_id: "00000000-0000-4000-8000-000000000031", link_code: "ABC123", link_kind: "seller_invite", channel: "seller_referral", product_id: null, campaign_code: null, disabled_at: null, expires_at: null, created_at: "2026-12-16T10:00:00.000Z" }], rowCount: 1 };
      }
      if (sql.includes("FROM tenants")) {
        return { rows: [{ storefront_slug: "shop", storefront_status: "published" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return { pool: { connect: async () => client }, calls };
}

async function principal() {
  return createTestPrincipal({
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-growth-read-core-test", userId
  });
}

describe("RINOVYX growth read Core capability", () => {
  it("executes ordered attribution, referral and link reads within the verified tenant transaction", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxGrowthReadCapability();
    await capability.module.start?.();

    const attribution = await withTenantTransaction(pool as never, actor, tenantId, tx =>
      capability.port.readAttribution(tx, actor)
    );
    const referrals = await withTenantTransaction(pool as never, actor, tenantId, tx =>
      capability.port.readReferrals(tx, actor)
    );
    const links = await withTenantTransaction(pool as never, actor, tenantId, tx =>
      capability.port.readLinks(tx, actor)
    );

    expect(attribution).toEqual([{ channel: "seller_social", landing_views: "12", unique_visitors: "9" }]);
    expect(referrals[0]).toMatchObject({ link_code: "ABC123", conversions: "2" });
    expect(links.slug).toBe("shop");
    expect(links.rows[0]).toMatchObject({ link_kind: "seller_invite", channel: "seller_referral" });
    const dataCalls = calls.filter(call =>
      /rinovyx_growth_attribution_events|rinovyx_seller_referral_conversions|FROM rinovyx_growth_links|FROM tenants/.test(call.sql)
    );
    expect(dataCalls).toHaveLength(4);
    expect(dataCalls.map(({ sql }) =>
      sql.includes("FROM tenants") ? "storefront" :
      sql.includes("SELECT link_id::text AS link_id, link_code, link_kind") ? "links" :
      sql.includes("rinovyx_seller_referral_conversions") ? "referrals" : "attribution"
    )).toEqual(["attribution", "referrals", "links", "storefront"]);
    expect(dataCalls.every(call => call.values?.[0] === tenantId)).toBe(true);
    expect(calls.some(call => call.sql.includes("LIMIT 100"))).toBe(true);

    await capability.module.stop?.();
  });

  it("fails closed when the Core lifecycle module is stopped or tenant context is absent", async () => {
    const actor = await principal();
    const capability = createRinovyxGrowthReadCapability();
    await expect(capability.port.readAttribution({ query: async () => [] } as never, actor))
      .rejects.toThrow("RINOVYX growth read capability is not running.");
    await capability.module.start?.();
    await expect(capability.port.readAttribution({ query: async () => [] } as never, actor))
      .rejects.toThrow("Tenant authorization failed.");
    await capability.module.stop?.();
  });
});
