/**
 * RINOVYX V1.0 pilot product capacity.
 *
 * The pilot allowance is explicit and tenant-scoped. Every store starts with
 * 15 active products. Only the five store IDs supplied by trusted server
 * configuration may be raised to 20 after explicit pilot approval.
 *
 * Do not accept this allowlist from a request, browser, or store profile.
 */
export const DEFAULT_ACTIVE_PRODUCT_LIMIT = 15;
export const PILOT_ACTIVE_PRODUCT_LIMIT = 20;
export const MAX_PILOT_STORES = 5;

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
