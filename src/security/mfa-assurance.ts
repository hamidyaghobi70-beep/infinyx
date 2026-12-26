export interface MfaAssurance {
  readonly authTime: number;
  readonly acr: string;
  readonly amr: readonly string[];
}
export interface PlatformFinanceMfaPolicy {
  readonly requiredAcr: string;
  readonly requiredAmr: string;
  readonly maxAgeSeconds: number;
}
export function validatePlatformFinanceMfaPolicy(value: PlatformFinanceMfaPolicy): void {
  if (!value || typeof value.requiredAcr !== "string" ||
      value.requiredAcr.trim().length < 1 || value.requiredAcr.length > 256 ||
      value.requiredAcr !== value.requiredAcr.trim() ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value.requiredAcr) ||
      typeof value.requiredAmr !== "string" ||
      !/^[A-Za-z0-9._:-]{1,64}$/u.test(value.requiredAmr) ||
      !Number.isSafeInteger(value.maxAgeSeconds) ||
      value.maxAgeSeconds < 30 || value.maxAgeSeconds > 900) {
    throw new TypeError("Invalid platform finance MFA policy.");
  }
}
export function parseOidcMfaAssurance(claims: unknown): MfaAssurance | undefined {
  if (!claims || typeof claims !== "object") return undefined;
  const value = claims as Record<string, unknown>;
  const amr = Array.isArray(value.amr)
    ? value.amr
    : typeof value.amr === "string" && value.amr.length <= 1024
      ? value.amr.split(" ")
      : undefined;
  if (!Number.isSafeInteger(value.auth_time) || (value.auth_time as number) < 1 ||
      typeof value.acr !== "string" || value.acr.length < 1 || value.acr.length > 256 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value.acr) ||
      !amr || amr.length < 1 || amr.length > 16 ||
      !amr.every(item => typeof item === "string" && /^[A-Za-z0-9._:-]{1,64}$/u.test(item))) {
    return undefined;
  }
  return Object.freeze({
    authTime: value.auth_time as number,
    acr: value.acr,
    amr: Object.freeze([...amr] as string[])
  });
}
export function isFreshPlatformFinanceMfa(
  assurance: MfaAssurance | undefined,
  policy: PlatformFinanceMfaPolicy | undefined,
  now: Date = new Date()
): boolean {
  if (!assurance || !policy || !(now instanceof Date) || !Number.isFinite(now.getTime())) return false;
  try { validatePlatformFinanceMfaPolicy(policy); } catch { return false; }
  const ageSeconds = Math.floor(now.getTime() / 1000) - assurance.authTime;
  return assurance.acr === policy.requiredAcr && assurance.amr.includes(policy.requiredAmr) &&
    Number.isSafeInteger(assurance.authTime) && ageSeconds >= 0 && ageSeconds <= policy.maxAgeSeconds;
}
