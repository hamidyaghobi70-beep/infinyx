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
  RINOVYX_LLM_ENABLED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  RINOVYX_LLM_TERMS_APPROVED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  RINOVYX_LLM_PROVIDER_ID: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/u).optional(),
  RINOVYX_LLM_BASE_URL: z.string().min(1).max(2048).optional(),
  RINOVYX_LLM_API_KEY: z.string().min(1).max(4096).optional(),
  RINOVYX_LLM_EFFICIENT_MODEL: z.string().min(1).max(256).optional(),
  RINOVYX_LLM_ADVANCED_MODEL: z.string().min(1).max(256).optional(),
  RINOVYX_LLM_INPUT_COST_PER_MILLION_MICROUSD: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
  RINOVYX_LLM_OUTPUT_COST_PER_MILLION_MICROUSD: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
  RINOVYX_LLM_MAX_TURN_COST_MICROUSD: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
  DATABASE_URL: z.string().min(1).max(4096).optional(),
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
  RATE_LIMIT_HASH_KEY_BASE64: z.string().optional()
}).superRefine((config, context) => {
  if (config.NODE_ENV === "production" &&
      !["127.0.0.1", "::1", "localhost"].includes(config.HOST)) {
    context.addIssue({
      code: "custom",
      path: ["HOST"],
      message: "Production Core/API must bind to loopback until authenticated route integration is approved."
    });
  }

  if (config.RINOVYX_LLM_ENABLED) {
    if (!config.RINOVYX_AUTHENTICATED_API_ENABLED) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_AUTHENTICATED_API_ENABLED"],
        message: "The companion model may only run behind the authenticated private API."
      });
    }
    const requiredLlm: Array<keyof typeof config> = [
      "RINOVYX_LLM_PROVIDER_ID",
      "RINOVYX_LLM_BASE_URL",
      "RINOVYX_LLM_API_KEY",
      "RINOVYX_LLM_EFFICIENT_MODEL",
      "RINOVYX_LLM_INPUT_COST_PER_MILLION_MICROUSD",
      "RINOVYX_LLM_OUTPUT_COST_PER_MILLION_MICROUSD",
      "RINOVYX_LLM_MAX_TURN_COST_MICROUSD"
    ];
    for (const key of requiredLlm) {
      if (config[key] === undefined || config[key] === "") {
        context.addIssue({
          code: "custom",
          path: [key],
          message: "Required when the RINOVYX companion model is enabled."
        });
      }
    }
    if (!config.RINOVYX_LLM_TERMS_APPROVED) {
      context.addIssue({
        code: "custom",
        path: ["RINOVYX_LLM_TERMS_APPROVED"],
        message: "Explicit provider terms and data-processing approval is required before model activation."
      });
    }
    if (config.RINOVYX_LLM_BASE_URL) {
      try {
        const endpoint = new URL(config.RINOVYX_LLM_BASE_URL);
        if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
            endpoint.search || endpoint.hash) throw new Error("unsafe endpoint");
      } catch {
        context.addIssue({
          code: "custom",
          path: ["RINOVYX_LLM_BASE_URL"],
          message: "Model provider endpoint must be a clean HTTPS URL."
        });
      }
    }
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
