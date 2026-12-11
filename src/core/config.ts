import { isAbsolute, posix } from "node:path";
import { z } from "zod";

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  RINOVYX_DEPLOYMENT_ENV: z.enum(["local", "private-staging"]).default("local"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  AUDIT_DB_PATH: z.string().min(1).refine(isAbsolute, "AUDIT_DB_PATH must be an absolute path"),
  RINOVYX_AUTHENTICATED_API_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  DATABASE_URL: z.string().min(1).max(4096).optional(),
  PLATFORM_FINANCE_DATABASE_URL: z.string().min(1).max(4096).optional(),
  PLATFORM_FINANCE_MFA_KEY_ID: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/u).optional(),
  PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64: z.string().optional(),
  DATABASE_SSL: z.enum(["require", "disable"]).optional(),
  DATABASE_SSL_CA: z.string().min(1).max(64 * 1024).optional(),
  DATABASE_SSL_SERVERNAME: z.string().min(1).max(253).optional(),
  OIDC_ISSUER: z.string().min(1).max(2048).optional(),
  OIDC_CLIENT_ID: z.string().min(1).max(256).optional(),
  OIDC_CLIENT_SECRET: z.string().min(1).max(4096).optional(),
  OIDC_REDIRECT_URI: z.string().min(1).max(2048).optional(),
  PUBLIC_ORIGIN: z.string().min(1).max(2048).optional(),
  OIDC_MFA_REQUIRED_ACR: z.string().min(1).max(256).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)).optional(),
  OIDC_MFA_REQUIRED_AMR: z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/u).optional(),
  OIDC_MFA_MAX_AGE_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
  API_AUDIENCE: z.string().min(1).max(256).optional(),
  SESSION_ENCRYPTION_KEY_BASE64: z.string().optional(),
  TRANSACTION_ENCRYPTION_KEY_BASE64: z.string().optional(),
  RATE_LIMIT_HASH_KEY_BASE64: z.string().optional(),
  RINOVYX_MEDIA_ROOT: z.string().min(1).max(2048).refine(isAbsolute, "RINOVYX_MEDIA_ROOT must be an absolute path").optional(),
  RINOVYX_MEDIA_DURABLE_VOLUME_CONFIRMED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  RINOVYX_MEDIA_PRODUCTION_ACTIVATION_APPROVED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  RINOVYX_CLAMAV_HOST: z.string().min(1).max(253).regex(/^[A-Za-z0-9.-]+$/u).optional(),
  RINOVYX_CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  RINOVYX_META_INSTAGRAM_EMBED_URL: z.string().min(1).max(4096).optional(),
  RINOVYX_META_INSTAGRAM_REDIRECT_URI: z.string().min(1).max(2048).optional(),
  RINOVYX_META_INSTAGRAM_APP_SECRET: z.string().min(1).max(4096).optional(),
  RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64: z.string().optional()
}).superRefine((config, context) => {
  // Production remains loopback-only. Private Staging has its own explicit
  // deployment mode and does not weaken any Production validation.
  if (config.NODE_ENV === "production" &&
      !["127.0.0.1", "::1", "localhost"].includes(config.HOST)) {
    context.addIssue({
      code: "custom",
      path: ["HOST"],
      message: "Production Core/API must bind to loopback until authenticated route integration is approved."
    });
  }

  if (config.RINOVYX_DEPLOYMENT_ENV === "private-staging") {
    if (config.NODE_ENV !== "staging") {
      context.addIssue({
        code: "custom",
        path: ["NODE_ENV"],
        message: "Private Staging requires NODE_ENV=staging; Production settings remain isolated."
      });
    }
    if (config.HOST !== "0.0.0.0") {
      context.addIssue({
        code: "custom",
        path: ["HOST"],
        message: "Private Staging must bind to 0.0.0.0 for the platform ingress."
      });
    }
    if (!config.RINOVYX_AUTHENTICATED_API_ENABLED) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_AUTHENTICATED_API_ENABLED"],
        message: "Private Staging requires the authenticated RINOVYX API."
      });
    }
    const auditRelativePath = posix.relative("/data", posix.resolve(config.AUDIT_DB_PATH));
    if (!auditRelativePath || auditRelativePath === "." ||
        auditRelativePath.startsWith("..") || isAbsolute(auditRelativePath)) {
      context.addIssue({
        code: "custom",
        path: ["AUDIT_DB_PATH"],
        message: "Private Staging Audit database must be stored under the persistent /data mount."
      });
    }
    if (config.DATABASE_SSL === "disable" || !config.DATABASE_SSL_CA ||
        !config.DATABASE_SSL_SERVERNAME) {
      context.addIssue({
        code: "custom",
        path: ["DATABASE_SSL"],
        message: "Private Staging requires PostgreSQL TLS with an explicit CA and DNS server name."
      });
    }
  }


  const metaInstagramValues = [
    config.RINOVYX_META_INSTAGRAM_EMBED_URL,
    config.RINOVYX_META_INSTAGRAM_REDIRECT_URI,
    config.RINOVYX_META_INSTAGRAM_APP_SECRET,
    config.RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64
  ];
  const metaInstagramConfigured = metaInstagramValues.some(value => value !== undefined);
  if (metaInstagramConfigured) {
    if (!metaInstagramValues.every(value => typeof value === "string" && value.length > 0) ||
        !config.RINOVYX_AUTHENTICATED_API_ENABLED) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_META_INSTAGRAM_EMBED_URL"],
        message: "Instagram OAuth requires the Embed URL, exact callback URI, app secret, independent token-encryption key, and authenticated API."
      });
    }
    if (config.RINOVYX_META_INSTAGRAM_REDIRECT_URI && config.PUBLIC_ORIGIN) {
      try {
        const callback = new URL(config.RINOVYX_META_INSTAGRAM_REDIRECT_URI);
        const origin = new URL(config.PUBLIC_ORIGIN);
        if (callback.protocol !== "https:" || callback.origin !== origin.origin ||
            callback.pathname !== "/api/integrations/meta/instagram/callback" ||
            callback.search || callback.hash || callback.username || callback.password) {
          throw new Error("Invalid Meta callback URI.");
        }
      } catch {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_META_INSTAGRAM_REDIRECT_URI"],
          message: "Meta callback must be the exact HTTPS callback path on PUBLIC_ORIGIN."
        });
      }
    }
  }

  if (config.RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64 !== undefined) {
    const encoded = config.RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64;
    const decoded = Buffer.from(encoded, "base64");
    if (!/^[A-Za-z0-9+/]{43}=$/u.test(encoded) ||
        decoded.length !== 32 || decoded.toString("base64") !== encoded ||
        [
          config.SESSION_ENCRYPTION_KEY_BASE64,
          config.TRANSACTION_ENCRYPTION_KEY_BASE64,
          config.RATE_LIMIT_HASH_KEY_BASE64,
          config.PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64
        ].some(other => other !== undefined && other === encoded)) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64"],
        message: "Meta provider token encryption requires an independent canonical base64 key of exactly 32 bytes."
      });
    }
  }

  const mediaSettingsPresent = config.RINOVYX_MEDIA_ROOT !== undefined ||
    config.RINOVYX_CLAMAV_HOST !== undefined || config.RINOVYX_CLAMAV_PORT !== undefined ||
    config.RINOVYX_MEDIA_DURABLE_VOLUME_CONFIRMED ||
    config.RINOVYX_MEDIA_PRODUCTION_ACTIVATION_APPROVED;
  if (mediaSettingsPresent) {
    if (!config.RINOVYX_AUTHENTICATED_API_ENABLED ||
        (config.NODE_ENV === "production" && !config.RINOVYX_MEDIA_PRODUCTION_ACTIVATION_APPROVED) ||
        !config.RINOVYX_MEDIA_ROOT ||
        !config.RINOVYX_MEDIA_DURABLE_VOLUME_CONFIRMED ||
        !config.RINOVYX_CLAMAV_HOST ||
        config.RINOVYX_CLAMAV_PORT === undefined) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_MEDIA_ROOT"],
        message: "Product media requires authenticated runtime, an explicitly confirmed durable private volume, a configured ClamAV endpoint, and separate production approval when NODE_ENV is production."
      });
    }
    if (config.RINOVYX_DEPLOYMENT_ENV === "private-staging" && config.RINOVYX_MEDIA_ROOT) {
      const mediaRelativePath = posix.relative("/data", posix.resolve(config.RINOVYX_MEDIA_ROOT));
      if (!mediaRelativePath || mediaRelativePath === "." ||
          mediaRelativePath.startsWith("..") || isAbsolute(mediaRelativePath)) {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_MEDIA_ROOT"],
          message: "Private Staging product media must be stored under the persistent /data mount."
        });
      }
    }
  }

  const financeMfaKeyIdPresent = config.PLATFORM_FINANCE_MFA_KEY_ID !== undefined;
  const financeMfaKeyPresent = config.PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64 !== undefined;
  if (financeMfaKeyIdPresent !== financeMfaKeyPresent) {
    context.addIssue({
      code: "custom",
      path: [financeMfaKeyIdPresent ? "PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64" : "PLATFORM_FINANCE_MFA_KEY_ID"],
      message: "Database-verifiable finance MFA requires both the key identifier and signing key."
    });
  }
  if ((financeMfaKeyIdPresent || financeMfaKeyPresent) && !config.RINOVYX_AUTHENTICATED_API_ENABLED) {
    context.addIssue({
      code: "custom",
      path: ["RINOVYX_AUTHENTICATED_API_ENABLED"],
      message: "Finance MFA signing material requires the authenticated RINOVYX runtime."
    });
  }
  if ((financeMfaKeyIdPresent || financeMfaKeyPresent) && !config.PLATFORM_FINANCE_DATABASE_URL) {
    context.addIssue({
      code: "custom",
      path: ["PLATFORM_FINANCE_DATABASE_URL"],
      message: "Finance MFA signing material must not be configured without the isolated finance database."
    });
  }
  if (config.PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64 !== undefined) {
    const value = config.PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64;
    const decoded = Buffer.from(value, "base64");
    if (!/^[A-Za-z0-9+/]{43}=$/u.test(value) ||
        decoded.length !== 32 ||
        decoded.toString("base64") !== value) {
      context.addIssue({
        code: "custom",
        path: ["PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64"],
        message: "Finance MFA signing key must be canonical base64 encoding of exactly 32 bytes."
      });
    }
    const otherKeys = [
      config.SESSION_ENCRYPTION_KEY_BASE64,
      config.TRANSACTION_ENCRYPTION_KEY_BASE64,
      config.RATE_LIMIT_HASH_KEY_BASE64
    ];
    if (otherKeys.some(key => key !== undefined && key === value)) {
      context.addIssue({
        code: "custom",
        path: ["PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64"],
        message: "Finance MFA signing key must be independent from all application encryption and hashing keys."
      });
    }
  }

  if (!config.RINOVYX_AUTHENTICATED_API_ENABLED) return;

  if (config.NODE_ENV === "production") {
    context.addIssue({
      code: "custom",
      path: ["RINOVYX_AUTHENTICATED_API_ENABLED"],
      message: "Authenticated RINOVYX runtime activation is restricted to non-production environments."
    });
  }
  if (config.RINOVYX_DEPLOYMENT_ENV !== "private-staging" &&
      !["127.0.0.1", "::1", "localhost"].includes(config.HOST)) {
    context.addIssue({
      code: "custom",
      path: ["HOST"],
      message: "Private authenticated runtime must bind to loopback unless explicit Private Staging mode is selected."
    });
  }

  const required: Array<keyof typeof config> = [
    "DATABASE_URL", "OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET",
    "OIDC_REDIRECT_URI", "PUBLIC_ORIGIN", "API_AUDIENCE",
    "OIDC_MFA_REQUIRED_ACR", "OIDC_MFA_REQUIRED_AMR",
    "SESSION_ENCRYPTION_KEY_BASE64", "TRANSACTION_ENCRYPTION_KEY_BASE64",
    "RATE_LIMIT_HASH_KEY_BASE64"
  ];
  for (const key of required) {
    const value = config[key];
    if (typeof value !== "string" || value.length === 0) {
      context.addIssue({
        code: "custom",
        path: [key],
        message: "Required when authenticated RINOVYX runtime is enabled."
      });
    }
  }

  if (config.API_AUDIENCE !== undefined &&
      (config.API_AUDIENCE !== config.API_AUDIENCE.trim() ||
       /[\u0000-\u001f\u007f-\u009f]/u.test(config.API_AUDIENCE))) {
    context.addIssue({ code: "custom", path: ["API_AUDIENCE"], message: "API_AUDIENCE is invalid." });
  }

  for (const key of [
    "SESSION_ENCRYPTION_KEY_BASE64",
    "TRANSACTION_ENCRYPTION_KEY_BASE64",
    "RATE_LIMIT_HASH_KEY_BASE64"
  ] as const) {
    const value = config[key];
    if (value === undefined) continue;
    const decoded = Buffer.from(value, "base64");
    if (!/^[A-Za-z0-9+/]{43}=$/.test(value) ||
        decoded.length !== 32 ||
        decoded.toString("base64") !== value) {
      context.addIssue({
        code: "custom",
        path: [key],
        message: "Key must be canonical base64 encoding of exactly 32 bytes."
      });
    }
  }

  const configuredKeys = [
    config.SESSION_ENCRYPTION_KEY_BASE64,
    config.TRANSACTION_ENCRYPTION_KEY_BASE64,
    config.RATE_LIMIT_HASH_KEY_BASE64
  ];
  if (configuredKeys.every((value) => typeof value === "string") &&
      new Set(configuredKeys).size !== configuredKeys.length) {
    for (const key of [
      "SESSION_ENCRYPTION_KEY_BASE64",
      "TRANSACTION_ENCRYPTION_KEY_BASE64",
      "RATE_LIMIT_HASH_KEY_BASE64"
    ] as const) {
      context.addIssue({
        code: "custom",
        path: [key],
        message: "Session, transaction and rate-limit keys must be independent values."
      });
    }
  }

  if (config.OIDC_ISSUER && config.OIDC_REDIRECT_URI && config.PUBLIC_ORIGIN) {
    try {
      const issuer = new URL(config.OIDC_ISSUER);
      const redirect = new URL(config.OIDC_REDIRECT_URI);
      const origin = new URL(config.PUBLIC_ORIGIN);
      if (issuer.protocol !== "https:" || issuer.username || issuer.password ||
          issuer.search || issuer.hash ||
          origin.protocol !== "https:" || origin.origin !== config.PUBLIC_ORIGIN ||
          origin.pathname !== "/" || origin.search || origin.hash ||
          redirect.protocol !== "https:" || redirect.origin !== origin.origin ||
          redirect.pathname !== "/auth/callback" || redirect.search || redirect.hash ||
          redirect.username || redirect.password) {
        throw new Error("Invalid OIDC endpoint relationship.");
      }
    } catch {
      context.addIssue({
        code: "custom",
        path: ["OIDC_ISSUER"],
        message: "OIDC issuer, public origin and callback must be valid HTTPS endpoints on the configured origin."
      });
    }
  }
});

export type AppConfig = z.infer<typeof environmentSchema>;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  return environmentSchema.parse(environment);
}
