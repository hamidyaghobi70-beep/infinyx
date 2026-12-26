import { isAbsolute, posix } from "node:path";
import { z } from "zod";

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  RINOVYX_DEPLOYMENT_ENV: z.enum(["local", "private-staging", "free-staging"]).default("local"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  AUDIT_DB_PATH: z.string().min(1).refine(isAbsolute, "AUDIT_DB_PATH must be an absolute path").optional(),
  RINOVYX_AUDIT_STORAGE: z.enum(["sqlite", "postgres"]).default("sqlite"),
  RINOVYX_DELIVERY_DEADLINE_WORKER_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  RINOVYX_AUTHENTICATED_API_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  DATABASE_URL: z.string().min(1).max(4096).optional(),
  RINOVYX_FINANCIAL_WORKER_DATABASE_URL: z.string().min(1).max(4096).optional(),
  RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL: z.string().min(1).max(4096).optional(),
  RINOVYX_RINA_PROSPECT_WORKER_ENABLED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL: z.preprocess(
    value => value === "" ? undefined : value,
    z.string().min(1).max(4096).optional()
  ),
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
  RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64: z.string().optional(),
  RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64: z.string().optional(),
  RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY: z.string().optional(),
  RINOVYX_RINA_CONVERSATION_ENABLED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  RINOVYX_RINA_PROVIDER_BASE_URL: z.string().min(1).max(2048).optional(),
  RINOVYX_RINA_PROVIDER_API_KEY: z.string().min(1).max(4096).optional(),
  RINOVYX_RINA_PROVIDER_MODEL: z.string().min(1).max(160).optional(),
  RINOVYX_RINA_PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(90_000).default(60_000)
}).superRefine((config, context) => {
  if (config.RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL) {
    if (!config.RINOVYX_AUTHENTICATED_API_ENABLED || !config.DATABASE_URL) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL"],
        message: "The isolated session-revocation worker connection requires the authenticated RINOVYX runtime."
      });
    } else {
      try {
        const appDatabase = new URL(config.DATABASE_URL);
        const workerDatabase = new URL(config.RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL);
        if (!["postgres:", "postgresql:"].includes(workerDatabase.protocol) ||
            !workerDatabase.hostname || !workerDatabase.username || !workerDatabase.password ||
            workerDatabase.username !== "infinyx_session_revocation_worker" ||
            workerDatabase.hostname !== appDatabase.hostname ||
            workerDatabase.port !== appDatabase.port ||
            workerDatabase.pathname !== appDatabase.pathname ||
            workerDatabase.username === appDatabase.username ||
            [...workerDatabase.searchParams.keys()].some(key => key.toLowerCase().startsWith("ssl"))) {
          throw new Error("Invalid isolated session-revocation worker database identity.");
        }
      } catch {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL"],
          message: "Session-revocation worker URL must target the same PostgreSQL database through the dedicated infinyx_session_revocation_worker login and must not override TLS options."
        });
      }
    }
  } else if (["private-staging", "free-staging"].includes(config.RINOVYX_DEPLOYMENT_ENV)) {
    context.addIssue({
      code: "custom",
      path: ["RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL"],
      message: "Authenticated staging requires the dedicated session-revocation worker login; session revocation must not silently remain queued."
    });
  }

  if (config.RINOVYX_FINANCIAL_WORKER_DATABASE_URL) {
    if (!config.RINOVYX_AUTHENTICATED_API_ENABLED || !config.DATABASE_URL) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_FINANCIAL_WORKER_DATABASE_URL"],
        message: "The isolated financial worker connection requires the authenticated RINOVYX runtime."
      });
    } else {
      try {
        const appDatabase = new URL(config.DATABASE_URL);
        const workerDatabase = new URL(config.RINOVYX_FINANCIAL_WORKER_DATABASE_URL);
        if (!["postgres:", "postgresql:"].includes(workerDatabase.protocol) ||
            !workerDatabase.hostname || !workerDatabase.username || !workerDatabase.password ||
            workerDatabase.hostname !== appDatabase.hostname ||
            workerDatabase.port !== appDatabase.port ||
            workerDatabase.pathname !== appDatabase.pathname ||
            workerDatabase.username === appDatabase.username ||
            [...workerDatabase.searchParams.keys()].some(key => key.toLowerCase().startsWith("ssl"))) {
          throw new Error("Invalid isolated financial worker database identity.");
        }
      } catch {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_FINANCIAL_WORKER_DATABASE_URL"],
          message: "Financial worker URL must target the same PostgreSQL database through a distinct login identity and must not override TLS options."
        });
      }
    }
  }

  if (config.RINOVYX_RINA_PROSPECT_WORKER_ENABLED) {
    if (!config.RINOVYX_AUTHENTICATED_API_ENABLED || !config.DATABASE_URL ||
        config.NODE_ENV === "production") {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_RINA_PROSPECT_WORKER_ENABLED"],
        message: "Rina prospect worker requires the non-production authenticated RINOVYX runtime."
      });
    }
    if (!config.RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL"],
        message: "A dedicated Rina worker database login is required when the worker is enabled."
      });
    } else if (config.DATABASE_URL) {
      try {
        const appDatabase = new URL(config.DATABASE_URL);
        const workerDatabase = new URL(config.RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL);
        if (!["postgres:", "postgresql:"].includes(workerDatabase.protocol) ||
            !workerDatabase.hostname || !workerDatabase.password ||
            workerDatabase.hostname !== appDatabase.hostname ||
            workerDatabase.port !== appDatabase.port ||
            workerDatabase.pathname !== appDatabase.pathname ||
            workerDatabase.username !== "rinovyx_rina_worker" ||
            workerDatabase.username === appDatabase.username ||
            [...workerDatabase.searchParams.keys()].some(key => key.toLowerCase().startsWith("ssl"))) {
          throw new Error("Invalid dedicated Rina worker database identity.");
        }
      } catch {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL"],
          message: "Rina worker URL must target the same PostgreSQL database using the dedicated rinovyx_rina_worker login and must not override TLS options."
        });
      }
    }
  } else if (config.RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL) {
    context.addIssue({
      code: "custom",
      path: ["RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL"],
      message: "A Rina worker database URL cannot be configured while the worker is disabled."
    });
  }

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

  if (config.RINOVYX_AUDIT_STORAGE === "sqlite" && !config.AUDIT_DB_PATH) {
    context.addIssue({
      code: "custom",
      path: ["AUDIT_DB_PATH"],
      message: "An absolute AUDIT_DB_PATH is required when SQLite Audit storage is selected."
    });
  }
  if (config.RINOVYX_AUDIT_STORAGE === "postgres" && !config.RINOVYX_AUTHENTICATED_API_ENABLED) {
    context.addIssue({
      code: "custom",
      path: ["RINOVYX_AUDIT_STORAGE"],
      message: "PostgreSQL Audit storage requires the authenticated PostgreSQL runtime."
    });
  }

  if (config.RINOVYX_DEPLOYMENT_ENV === "private-staging" ||
      config.RINOVYX_DEPLOYMENT_ENV === "free-staging") {
    const isFreeStaging = config.RINOVYX_DEPLOYMENT_ENV === "free-staging";
    if (config.NODE_ENV !== "staging") {
      context.addIssue({
        code: "custom",
        path: ["NODE_ENV"],
        message: "Staging deployment modes require NODE_ENV=staging; Production settings remain isolated."
      });
    }
    if (config.HOST !== "0.0.0.0") {
      context.addIssue({
        code: "custom",
        path: ["HOST"],
        message: "Staging deployment modes must bind to 0.0.0.0 for platform ingress."
      });
    }
    if (!config.RINOVYX_AUTHENTICATED_API_ENABLED) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_AUTHENTICATED_API_ENABLED"],
        message: "Staging deployment modes require the authenticated RINOVYX API."
      });
    }
    if (isFreeStaging) {
      if (config.RINOVYX_AUDIT_STORAGE !== "postgres") {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_AUDIT_STORAGE"],
          message: "Free Staging has no persistent disk and therefore requires PostgreSQL Audit storage."
        });
      }
      if (config.RINOVYX_DELIVERY_DEADLINE_WORKER_ENABLED) {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_DELIVERY_DEADLINE_WORKER_ENABLED"],
          message: "In-process deadline workers must remain disabled on a sleep-capable free web service; use a verified scheduled trigger."
        });
      }
    } else {
      if (config.RINOVYX_AUDIT_STORAGE !== "sqlite" || !config.AUDIT_DB_PATH) {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_AUDIT_STORAGE"],
          message: "Private Staging retains its dedicated SQLite Audit database on the persistent /data mount."
        });
      } else {
        const auditRelativePath = posix.relative("/data", posix.resolve(config.AUDIT_DB_PATH));
        if (!auditRelativePath || auditRelativePath === "." ||
            auditRelativePath.startsWith("..") || isAbsolute(auditRelativePath)) {
          context.addIssue({
            code: "custom",
            path: ["AUDIT_DB_PATH"],
            message: "Private Staging Audit database must be stored under the persistent /data mount."
          });
        }
      }
    }
    if (config.DATABASE_SSL === "disable" || !config.DATABASE_SSL_CA ||
        !config.DATABASE_SSL_SERVERNAME) {
      context.addIssue({
        code: "custom",
        path: ["DATABASE_SSL"],
        message: "Staging requires PostgreSQL TLS with an explicit CA and DNS server name."
      });
    }
  }

  if (config.RINOVYX_RINA_CONVERSATION_ENABLED) {
    if (!config.RINOVYX_AUTHENTICATED_API_ENABLED) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_RINA_CONVERSATION_ENABLED"],
        message: "Rina conversations require the authenticated RINOVYX API."
      });
    }
    for (const key of [
      "RINOVYX_RINA_PROVIDER_BASE_URL",
      "RINOVYX_RINA_PROVIDER_API_KEY",
      "RINOVYX_RINA_PROVIDER_MODEL"
    ] as const) {
      const value = config[key];
      if (typeof value !== "string" || value.trim().length === 0) {
        context.addIssue({
          code: "custom",
          path: [key],
          message: "Required when Rina conversation capability is enabled."
        });
      }
    }
    if (config.RINOVYX_RINA_PROVIDER_BASE_URL) {
      try {
        const endpoint = new URL(config.RINOVYX_RINA_PROVIDER_BASE_URL);
        const loopbackHttp = endpoint.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
        if (!loopbackHttp || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
          throw new Error("Unsafe Rina provider endpoint.");
        }
      } catch {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_RINA_PROVIDER_BASE_URL"],
          message: "Rina V1 provider must use loopback-only HTTP; remote inference is disabled by the zero-AI-spend policy."
        });
      }
    }
  }

  if (!config.RINOVYX_AUTHENTICATED_API_ENABLED) return;

  // Neon migration credentials are intentionally privileged and must never be
  // accepted as the authenticated application's runtime database identity.
  if (config.DATABASE_URL) {
    try {
      const databaseUsername = decodeURIComponent(new URL(config.DATABASE_URL).username).toLowerCase();
      if (databaseUsername === "rinovyx_app") {
        context.addIssue({
          code: "custom",
          path: ["DATABASE_URL"],
          message: "The rinovyx_app identity is migration-only and cannot be used by the authenticated application runtime."
        });
      }
    } catch {
      // Connection-string syntax is validated by the PostgreSQL pool boundary.
    }
  }

  if (config.RINOVYX_AUDIT_STORAGE === "postgres" && config.DATABASE_URL) {
    try {
      const databaseUsername = decodeURIComponent(new URL(config.DATABASE_URL).username).toLowerCase();
      if (databaseUsername !== "rinovyx_runtime") {
        context.addIssue({
          code: "custom",
          path: ["DATABASE_URL"],
          message: "PostgreSQL Audit storage requires the dedicated rinovyx_runtime login."
        });
      }
    } catch {
      // Connection-string syntax is validated by the PostgreSQL pool boundary.
    }
  }

  if (config.NODE_ENV === "production") {
    context.addIssue({
      code: "custom",
      path: ["RINOVYX_AUTHENTICATED_API_ENABLED"],
      message: "Authenticated RINOVYX runtime activation is restricted to non-production environments."
    });
  }
  if (!["private-staging", "free-staging"].includes(config.RINOVYX_DEPLOYMENT_ENV) &&
      !["127.0.0.1", "::1", "localhost"].includes(config.HOST)) {
    context.addIssue({
      code: "custom",
      path: ["HOST"],
      message: "Authenticated runtime must bind to loopback unless an explicit staging deployment mode is selected."
    });
  }

  const required: Array<keyof typeof config> = [
    "DATABASE_URL", "OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET",
    "OIDC_REDIRECT_URI", "PUBLIC_ORIGIN", "API_AUDIENCE",
    "OIDC_MFA_REQUIRED_ACR", "OIDC_MFA_REQUIRED_AMR",
    "SESSION_ENCRYPTION_KEY_BASE64", "TRANSACTION_ENCRYPTION_KEY_BASE64",
    "RATE_LIMIT_HASH_KEY_BASE64", "RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY"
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
    "RATE_LIMIT_HASH_KEY_BASE64",
    "RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY"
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

  const otpKeyNames = [
    "RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64",
    "RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64"
  ] as const;
  const configuredOtpKeys = otpKeyNames.map(key => config[key]);
  if (configuredOtpKeys.some(value => value !== undefined) &&
      configuredOtpKeys.some(value => value === undefined || value.length === 0)) {
    for (const key of otpKeyNames) {
      context.addIssue({
        code: "custom",
        path: [key],
        message: "Both dedicated phone OTP HMAC keys must be configured together."
      });
    }
  }
  for (const key of otpKeyNames) {
    const value = config[key];
    if (value === undefined) continue;
    const decoded = Buffer.from(value, "base64");
    if (!/^[A-Za-z0-9+/]{43}=$/.test(value) ||
        decoded.length !== 32 ||
        decoded.toString("base64") !== value) {
      context.addIssue({
        code: "custom",
        path: [key],
        message: "Phone OTP key must be canonical base64 encoding of exactly 32 bytes."
      });
    }
  }

  const configuredKeys = [
    config.SESSION_ENCRYPTION_KEY_BASE64,
    config.TRANSACTION_ENCRYPTION_KEY_BASE64,
    config.RATE_LIMIT_HASH_KEY_BASE64,
    config.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY,
    ...configuredOtpKeys
  ].filter((value): value is string => typeof value === "string");
  if (new Set(configuredKeys).size !== configuredKeys.length) {
    for (const key of [
      "SESSION_ENCRYPTION_KEY_BASE64",
      "TRANSACTION_ENCRYPTION_KEY_BASE64",
      "RATE_LIMIT_HASH_KEY_BASE64",
      "RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY",
      ...otpKeyNames
    ] as const) {
      if (config[key] === undefined) continue;
      context.addIssue({
        code: "custom",
        path: [key],
        message: "Session, transaction, rate-limit, buyer-contact and phone OTP keys must be independent values."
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
