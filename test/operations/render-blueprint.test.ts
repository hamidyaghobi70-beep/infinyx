import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const blueprint = readFileSync(new URL("../../render.yaml", import.meta.url), "utf8");
const lines = blueprint.split(/\r?\n/u);

function envEntry(key: string): string {
  const index = lines.findIndex(line => line.trim() === `- key: ${key}`);
  if (index < 0) throw new Error(`Missing Render environment entry: ${key}`);
  return lines.slice(index, index + 3).join("\n");
}

describe("RINOVYX free-staging Render blueprint", () => {
  it("generates independent 32-byte OTP HMAC keys for seller phone verification", () => {
    const challenge = envEntry("RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64");
    const fingerprint = envEntry("RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64");

    expect(challenge).toContain("generateValue: true");
    expect(fingerprint).toContain("generateValue: true");
    expect(challenge).not.toContain("sync: false");
    expect(fingerprint).not.toContain("sync: false");
    expect(challenge).not.toBe(fingerprint);
  });

  it("keeps live money collection and the in-process deadline worker disabled", () => {
    expect(envEntry("RINOVYX_REAL_MONEY_ENABLED")).toContain('value: "false"');
    expect(envEntry("RINOVYX_DELIVERY_DEADLINE_WORKER_ENABLED")).toContain('value: "false"');
    expect(envEntry("RINOVYX_AUTHENTICATED_API_ENABLED")).toContain('value: "true"');
    expect(blueprint).toContain("autoDeployTrigger: off");
    expect(blueprint).toContain("plan: free");
  });

  it("keeps database and identity-provider credentials out of the blueprint", () => {
    for (const key of ["DATABASE_URL", "OIDC_CLIENT_SECRET", "OIDC_ISSUER", "OIDC_CLIENT_ID"]) {
      expect(envEntry(key)).toContain("sync: false");
      expect(envEntry(key)).not.toContain("value:");
    }
    const activeDepositSecrets = lines.filter(line =>
      /^\s*- key: RINOVYX_DEPOSIT_(?:DESTINATION|ACCOUNT|CARD|IBAN)/u.test(line)
    );
    expect(activeDepositSecrets).toHaveLength(0);
  });
});
