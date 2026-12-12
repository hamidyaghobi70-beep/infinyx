const RESERVED_STORE_SUBDOMAINS = new Set([
  "www", "app", "api", "admin", "support", "mail", "static", "cdn", "status", "auth"
]);

const STORE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])$/u;

/**
 * Resolves only a single, validated store label below the configured base domain.
 * It deliberately does not trust forwarded-host headers or infer a tenant ID.
 */
export function resolveRinovyxStorefrontSlug(
  hostHeader: string | undefined,
  configuredBaseDomain: string | undefined
): string | null {
  if (typeof hostHeader !== "string" || typeof configuredBaseDomain !== "string") return null;
  const baseDomain = configuredBaseDomain.trim().toLowerCase().replace(/\\.$/u, "");
  if (!baseDomain || baseDomain.length > 253 || baseDomain.includes(":") ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(baseDomain)) return null;

  const rawHost = hostHeader.trim().toLowerCase();
  if (!rawHost || rawHost.length > 300 || /[\\s,/@\\\\]/u.test(rawHost) ||
      /[\\u0000-\\u001f\\u007f-\\u009f]/u.test(rawHost)) return null;

  // Accept an optional numeric port, but never parse userinfo, paths or URLs.
  const host = rawHost.replace(/:\\d{1,5}$/u, "").replace(/\\.$/u, "");
  if (!host || host.includes(":")) return null;
  const suffix = `.${baseDomain}`;
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  if (!STORE_SLUG_PATTERN.test(label) || RESERVED_STORE_SUBDOMAINS.has(label)) return null;
  return label;
}

export function isValidRinovyxStorefrontSlug(value: unknown): value is string {
  return typeof value === "string" && STORE_SLUG_PATTERN.test(value) &&
    !RESERVED_STORE_SUBDOMAINS.has(value);
}
