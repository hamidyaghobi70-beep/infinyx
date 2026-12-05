import { z } from "zod";
import {
  validateOidcBffConfiguration,
  type OidcBffConfiguration
} from "../web/oidc-bff.js";

const modeSchema = z.enum(["core", "private-pilot"]).default("core");
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

export function assertRinovyxPrivatePilotHost(host: string): void {
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new TypeError("RINOVYX private-pilot runtime must bind to loopback.");
  }
}

const privatePilotEnvironmentSchema = z.object({
  RINOVYX_OIDC_ISSUER: z.string().min(1).max(2048),
  RINOVYX_OIDC_CLIENT_ID: z.string().min(1).max(256),
  RINOVYX_OIDC_CLIENT_SECRET: z.string().min(1).max(4096),
  RINOVYX_OIDC_REDIRECT_URI: z.string().min(1).max(2048),
  RINOVYX_PUBLIC_ORIGIN: z.string().min(1).max(2048),
  RINOVYX_API_AUDIENCE: z.string().min(1).max(256),
  RINOVYX_SESSION_ENCRYPTION_KEY_BASE64: z.string().min(1).max(128),
  RINOVYX_TRANSACTION_ENCRYPTION_KEY_BASE64: z.string().min(1).max(128),
  RINOVYX_RATE_LIMIT_HASH_KEY_BASE64: z.string().min(1).max(128)
});

export type RinovyxRuntimeConfig =
  | Readonly<{ mode: "core" }>
  | Readonly<{
      mode: "private-pilot";
      oidc: OidcBffConfiguration;
      apiAudience: string;
      sessionEncryptionKey: Buffer;
      transactionEncryptionKey: Buffer;
      rateLimitHashKey: Buffer;
    }>;

function decodeKey(value: string): Buffer {
  // Accept canonical standard Base64 only; Buffer.from() alone is permissive.
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    throw new TypeError("RINOVYX runtime key configuration is invalid.");
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw new TypeError("RINOVYX runtime key configuration is invalid.");
  }
  return Buffer.from(key);
}

/**
 * The default runtime remains the existing private Core/API application.
 * The authenticated seller MVP is an explicit opt-in and requires all
 * identity, encryption, CSRF/session and shared-rate-limit configuration.
 * No defaults or generated production secrets are supplied here.
 */
export function loadRinovyxRuntimeConfig(
  environment: NodeJS.ProcessEnv = process.env
): RinovyxRuntimeConfig {
  const mode = modeSchema.parse(environment.RINOVYX_RUNTIME_MODE);
  if (mode === "core") return { mode };

  const result = privatePilotEnvironmentSchema.safeParse(environment);
  if (!result.success) {
    // Do not surface environment values or secret material in startup errors.
    throw new TypeError("RINOVYX private-pilot configuration is invalid.");
  }
  const parsed = result.data;
  const oidc: OidcBffConfiguration = {
    issuer: parsed.RINOVYX_OIDC_ISSUER,
    clientId: parsed.RINOVYX_OIDC_CLIENT_ID,
    clientSecret: parsed.RINOVYX_OIDC_CLIENT_SECRET,
    redirectUri: parsed.RINOVYX_OIDC_REDIRECT_URI,
    publicOrigin: parsed.RINOVYX_PUBLIC_ORIGIN
  };
  validateOidcBffConfiguration(oidc);

  const sessionEncryptionKey = decodeKey(parsed.RINOVYX_SESSION_ENCRYPTION_KEY_BASE64);
  const transactionEncryptionKey = decodeKey(parsed.RINOVYX_TRANSACTION_ENCRYPTION_KEY_BASE64);
  const rateLimitHashKey = decodeKey(parsed.RINOVYX_RATE_LIMIT_HASH_KEY_BASE64);
  if (sessionEncryptionKey.equals(transactionEncryptionKey) ||
      sessionEncryptionKey.equals(rateLimitHashKey) ||
      transactionEncryptionKey.equals(rateLimitHashKey)) {
    throw new TypeError("RINOVYX runtime keys must be distinct.");
  }

  return {
    mode,
    oidc,
    apiAudience: parsed.RINOVYX_API_AUDIENCE,
    sessionEncryptionKey,
    transactionEncryptionKey,
    rateLimitHashKey
  };
}
