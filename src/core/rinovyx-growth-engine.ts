import { createHash, randomBytes } from "node:crypto";
import { qrcodegen } from "./vendor/qrcodegen.js";

export const RINOVYX_GROWTH_CHANNELS = [
  "seller_social",
  "smart_marketing_agent",
  "platform_discovery",
  "search_engine",
  "customer_referral",
  "seller_referral",
  "partner",
  "offline_qr",
  "direct"
] as const;

export type RinovyxGrowthChannel = typeof RINOVYX_GROWTH_CHANNELS[number];
export type RinovyxGrowthLinkKind = "store" | "product" | "customer_invite" | "seller_invite" | "campaign";

export interface RinovyxGrowthLinkInput {
  readonly kind: RinovyxGrowthLinkKind;
  readonly tenantId: string;
  readonly storeSlug: string;
  readonly productId?: string;
  readonly campaignCode?: string;
  readonly channel: RinovyxGrowthChannel;
}

export interface RinovyxGrowthTouch {
  readonly eventId: string;
  readonly visitorKey: string;
  readonly tenantId: string;
  readonly channel: RinovyxGrowthChannel;
  readonly referralCode: string | null;
  readonly referrerId: string | null;
  readonly occurredAt: Date;
}

export interface RinovyxAttributionState {
  readonly firstTouch: RinovyxGrowthTouch;
  readonly lastNonDirectTouch: RinovyxGrowthTouch | null;
  readonly acceptedEventIds: readonly string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const CODE = /^[A-Z0-9]{10,24}$/u;
const VISITOR_HASH = /^[a-f0-9]{64}$/u;
const CHANNELS = new Set<string>(RINOVYX_GROWTH_CHANNELS);

export function createRinovyxGrowthCode(bytes = 12): string {
  if (!Number.isInteger(bytes) || bytes < 8 || bytes > 12) {
    throw new RangeError("Growth codes require 8 to 12 random bytes.");
  }
  return randomBytes(bytes).toString("hex").toUpperCase();
}

export function hashRinovyxVisitorKey(value: string): string {
  if (typeof value !== "string" || value.length < 16 || value.length > 256 || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) {
    throw new TypeError("Invalid visitor key.");
  }
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function buildRinovyxGrowthUrl(input: RinovyxGrowthLinkInput, baseOrigin: string, code: string): string {
  if (!UUID.test(input.tenantId) || !SLUG.test(input.storeSlug) || !CODE.test(code) ||
      !CHANNELS.has(input.channel) || input.channel === "direct" ||
      !["store", "product", "customer_invite", "seller_invite", "campaign"].includes(input.kind) ||
      (input.kind === "customer_invite" && input.channel !== "customer_referral") ||
      (input.kind === "seller_invite" && input.channel !== "seller_referral")) {
    throw new TypeError("Invalid growth-link input.");
  }
  const origin = new URL(baseOrigin);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" ||
      origin.search || origin.hash) {
    throw new TypeError("Growth links require a clean HTTPS origin.");
  }
  const isSellerInvite = input.kind === "seller_invite";
  const host = isSellerInvite ? origin.hostname : `${input.storeSlug}.${origin.hostname}`;
  const path = isSellerInvite ? "/seller/invite"
    : input.kind === "product"
      ? (input.productId && UUID.test(input.productId) ? "/" : null)
      : "/";
  if (!path) throw new TypeError("A valid product identifier is required.");
  const url = new URL(path, `${origin.protocol}//${host}`);
  if (input.kind === "product" && input.productId) url.hash = `product-${input.productId}`;
  if (isSellerInvite) url.searchParams.set("rvx_store", input.storeSlug);
  url.searchParams.set("rvx_ref", code);
  url.searchParams.set("rvx_channel", input.channel);
  if (input.campaignCode) {
    if (!CODE.test(input.campaignCode)) throw new TypeError("Invalid campaign code.");
    url.searchParams.set("utm_campaign", input.campaignCode);
  }
  return url.toString();
}

export function createRinovyxQrPayload(url: string): { readonly format: "url"; readonly value: string } {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.href.length > 2048) {
    throw new TypeError("QR payload must be a safe HTTPS URL.");
  }
  return { format: "url", value: parsed.toString() };
}

/** Generate a self-contained SVG QR code; no third-party network request is made. */
export function createRinovyxQrSvg(url: string): string {
  const safeUrl = createRinovyxQrPayload(url).value;
  const qr = qrcodegen.QrCode.encodeText(safeUrl, qrcodegen.QrCode.Ecc.MEDIUM);
  const quietZone = 4;
  const dimension = qr.size + quietZone * 2;
  const commands: string[] = [];
  for (let y = 0; y < qr.size; y += 1) {
    let x = 0;
    while (x < qr.size) {
      if (!qr.getModule(x, y)) { x += 1; continue; }
      const start = x;
      while (x < qr.size && qr.getModule(x, y)) x += 1;
      const run = x - start;
      commands.push(`M${start + quietZone} ${y + quietZone}h${run}v1h-${run}z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 ${dimension} ${dimension}" role="img" aria-label="RINOVYX growth link QR code" shape-rendering="crispEdges"><rect width="${dimension}" height="${dimension}" fill="#fff"/><path d="${commands.join("")}" fill="#000"/></svg>`;
}

export function parseRinovyxGrowthTouch(value: {
  eventId: string; visitorKey: string; tenantId: string; channel: string;
  referralCode?: string | null; referrerId?: string | null; occurredAt: Date;
}): RinovyxGrowthTouch {
  if (!UUID.test(value.eventId) || !UUID.test(value.tenantId) || !VISITOR_HASH.test(value.visitorKey) ||
      !CHANNELS.has(value.channel) || !(value.occurredAt instanceof Date) || Number.isNaN(value.occurredAt.getTime())) {
    throw new TypeError("Invalid growth touch.");
  }
  const referralCode = value.referralCode ?? null;
  const referrerId = value.referrerId ?? null;
  if (referralCode !== null && !CODE.test(referralCode)) throw new TypeError("Invalid referral code.");
  if (referrerId !== null && !UUID.test(referrerId)) throw new TypeError("Invalid referrer identifier.");
  return { ...value, channel: value.channel as RinovyxGrowthChannel, referralCode, referrerId };
}

/** Duplicate events are idempotent. Direct visits never overwrite a known non-direct source. */
export function recordRinovyxAttribution(
  current: RinovyxAttributionState | null,
  touch: RinovyxGrowthTouch
): RinovyxAttributionState {
  if (current && (current.firstTouch.tenantId !== touch.tenantId || current.firstTouch.visitorKey !== touch.visitorKey)) {
    throw new TypeError("Attribution state cannot cross tenant or visitor boundaries.");
  }
  if (current?.acceptedEventIds.includes(touch.eventId)) return current;
  if (!current) return { firstTouch: touch, lastNonDirectTouch: touch.channel === "direct" ? null : touch, acceptedEventIds: [touch.eventId] };
  const acceptedEventIds = [...current.acceptedEventIds, touch.eventId].slice(-100);
  return {
    firstTouch: current.firstTouch,
    lastNonDirectTouch: touch.channel === "direct" ? current.lastNonDirectTouch : touch,
    acceptedEventIds
  };
}

export function isRinovyxReferralEligible(input: {
  readonly referrerId: string;
  readonly buyerId: string;
  readonly orderStatus: string;
  readonly paymentVerified: boolean;
  readonly refunded: boolean;
}): boolean {
  if (!UUID.test(input.referrerId) || !UUID.test(input.buyerId)) return false;
  return input.referrerId !== input.buyerId &&
    input.orderStatus === "completed" && input.paymentVerified === true && input.refunded === false;
}

export function buildRinovyxShareText(storeName: string, url: string): string {
  const name = storeName.trim();
  const parsed = new URL(url);
  if (!name || name.length > 120 || parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new TypeError("Invalid share content.");
  }
  return `${name}
برای مشاهده محصولات و جزئیات فروشگاه:
${parsed.toString()}`;
}
