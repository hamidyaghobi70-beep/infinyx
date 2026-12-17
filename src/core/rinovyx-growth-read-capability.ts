import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import type { TenantTransaction } from "../persistence/tenant-transaction.js";
import { getTenantTransactionContext } from "../persistence/tenant-transaction.js";

export interface RinovyxGrowthAttributionRecord {
  readonly channel: string;
  readonly landing_views: string;
  readonly unique_visitors: string;
}
export interface RinovyxGrowthReferralRecord {
  readonly link_id: string;
  readonly link_code: string;
  readonly conversions: string;
  readonly latest_conversion_at: Date | string | null;
}
export interface RinovyxGrowthLinkRecord {
  readonly link_id: string;
  readonly link_code: string;
  readonly link_kind: "store" | "product" | "customer_invite" | "seller_invite" | "campaign";
  readonly channel:
    | "seller_social" | "smart_marketing_agent" | "platform_discovery" | "search_engine"
    | "customer_referral" | "seller_referral" | "partner" | "offline_qr" | "direct";
  readonly product_id: string | null;
  readonly campaign_code: string | null;
  readonly disabled_at: Date | string | null;
  readonly expires_at: Date | string | null;
  readonly created_at: Date | string;
}
export interface RinovyxGrowthReadResult {
  readonly rows: readonly RinovyxGrowthLinkRecord[];
  readonly slug: string | null;
}
export interface RinovyxGrowthReadCapabilityPort {
  readAttribution(
    transaction: TenantTransaction, principal: AuthenticatedPrincipal
  ): Promise<readonly RinovyxGrowthAttributionRecord[]>;
  readReferrals(
    transaction: TenantTransaction, principal: AuthenticatedPrincipal
  ): Promise<readonly RinovyxGrowthReferralRecord[]>;
  readLinks(transaction: TenantTransaction, principal: AuthenticatedPrincipal): Promise<RinovyxGrowthReadResult>;
}
export class RinovyxGrowthReadCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX growth read capability is not running.");
    this.name = "RinovyxGrowthReadCapabilityUnavailableError";
  }
}

function verifiedTenant(transaction: TenantTransaction, principal: AuthenticatedPrincipal): string {
  return getTenantTransactionContext(transaction, principal).tenantId;
}

export function createRinovyxGrowthReadCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxGrowthReadCapabilityPort;
} {
  let active = false;
  const assertActive = () => {
    if (!active) throw new RinovyxGrowthReadCapabilityUnavailableError();
  };
  const portImplementation: RinovyxGrowthReadCapabilityPort = {
    async readAttribution(transaction, principal) {
      assertActive();
      const tenantId = verifiedTenant(transaction, principal);
      return transaction.query<RinovyxGrowthAttributionRecord>(
        `SELECT channel,
                count(*)::text AS landing_views,
                count(DISTINCT visitor_hash)::text AS unique_visitors
           FROM rinovyx_growth_attribution_events
          WHERE tenant_id = $1 AND event_type = 'landing_view'
          GROUP BY channel
          ORDER BY count(*) DESC, channel ASC`,
        [tenantId]
      );
    },
    async readReferrals(transaction, principal) {
      assertActive();
      const tenantId = verifiedTenant(transaction, principal);
      return transaction.query<RinovyxGrowthReferralRecord>(
        `SELECT link.link_id::text AS link_id, link.link_code,
                count(conversion.conversion_id)::text AS conversions,
                max(conversion.converted_at) AS latest_conversion_at
           FROM rinovyx_growth_links link
           LEFT JOIN rinovyx_seller_referral_conversions conversion
             ON conversion.referrer_tenant_id = link.tenant_id
            AND conversion.link_id = link.link_id
          WHERE link.tenant_id = $1
            AND link.link_kind = 'seller_invite'
            AND link.channel = 'seller_referral'
          GROUP BY link.link_id, link.link_code, link.created_at
          ORDER BY link.created_at DESC, link.link_id DESC
          LIMIT 100`,
        [tenantId]
      );
    },
    async readLinks(transaction, principal) {
      assertActive();
      const tenantId = verifiedTenant(transaction, principal);
      // Use one query at a time on the same checked-out tenant transaction client.
      const rows = await transaction.query<RinovyxGrowthLinkRecord>(
        `SELECT link_id::text AS link_id, link_code, link_kind, channel,
                product_id::text AS product_id, campaign_code, disabled_at, expires_at, created_at
           FROM rinovyx_growth_links
          WHERE tenant_id = $1
          ORDER BY created_at DESC, link_id DESC
          LIMIT 100`,
        [tenantId]
      );
      const stores = await transaction.query<{ storefront_slug: string | null; storefront_status: string }>(
        "SELECT storefront_slug, storefront_status FROM tenants WHERE id = $1",
        [tenantId]
      );
      return { rows, slug: stores[0]?.storefront_slug ?? null };
    }
  };
  const port = Object.freeze(portImplementation);
  const module: CoreModule = Object.freeze({
    id: "rinovyx-growth-read-operations",
    version: "1.0.0",
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
