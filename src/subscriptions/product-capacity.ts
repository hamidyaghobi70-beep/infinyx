/**
 * RINOVYX V1.0 pilot product capacity.
 *
 * The pilot allowance is explicit and tenant-scoped. Only the ten store IDs
 * supplied by trusted server configuration receive 20 active products.
 * Every other store retains the ordinary Free allowance of 3.
 *
 * Do not accept this allowlist from a request, browser, or store profile.
 */
export const DEFAULT_ACTIVE_PRODUCT_LIMIT = 3;
export const PILOT_ACTIVE_PRODUCT_LIMIT = 20;
export const MAX_PILOT_STORES = 10;

const STORE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u;

export function parsePilotStoreIds(raw: string | undefined): ReadonlySet<string> {
  if (raw === undefined || raw.length === 0) return new Set();

  const entries = raw.split(",");
  if (entries.length > MAX_PILOT_STORES) return new Set();

  const normalized = entries.map((entry) => entry.trim());
  if (
    normalized.some((entry) => entry.length === 0 || !STORE_ID_PATTERN.test(entry)) ||
    new Set(normalized).size !== normalized.length
  ) {
    return new Set();
  }

  return new Set(normalized);
}

export function getActiveProductLimit(
  tenantId: string,
  rawPilotStoreIds: string | undefined
): number {
  return parsePilotStoreIds(rawPilotStoreIds).has(tenantId)
    ? PILOT_ACTIVE_PRODUCT_LIMIT
    : DEFAULT_ACTIVE_PRODUCT_LIMIT;
}
