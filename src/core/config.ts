import { z } from "zod";

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  OIDC_ISSUER_URL: z.string().url().optional(),
  OIDC_AUDIENCE: z.string().trim().min(1).optional(),
  POSTGRES_IDENTITY_ENABLED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  POSTGRES_URL: z.string().url().optional(),
  POSTGRES_RUNTIME_SCOPE: z.string().trim().min(1).max(128).optional()
}).superRefine((value, context) => {
  if (Boolean(value.OIDC_ISSUER_URL) !== Boolean(value.OIDC_AUDIENCE)) {
    context.addIssue({
      code: "custom",
      message: "OIDC_ISSUER_URL and OIDC_AUDIENCE must be configured together.",
      path: ["OIDC_ISSUER_URL"]
    });
  }
  if (value.OIDC_ISSUER_URL && new URL(value.OIDC_ISSUER_URL).protocol !== "https:") {
    context.addIssue({
      code: "custom",
      message: "OIDC_ISSUER_URL must use HTTPS.",
      path: ["OIDC_ISSUER_URL"]
    });
  }

  if (value.POSTGRES_IDENTITY_ENABLED) {
    if (!value.POSTGRES_URL) {
      context.addIssue({
        code: "custom",
        message: "POSTGRES_URL is required when PostgreSQL identity integration is enabled.",
        path: ["POSTGRES_URL"]
      });
    } else {
      const databaseUrl = new URL(value.POSTGRES_URL);
      if (databaseUrl.protocol !== "postgres:" && databaseUrl.protocol !== "postgresql:") {
        context.addIssue({
          code: "custom",
          message: "POSTGRES_URL must use the PostgreSQL protocol.",
          path: ["POSTGRES_URL"]
        });
      }
      if (databaseUrl.searchParams.get("sslmode") !== "verify-full") {
        context.addIssue({
          code: "custom",
          message: "POSTGRES_URL must require sslmode=verify-full.",
          path: ["POSTGRES_URL"]
        });
      }
    }
    if (!value.POSTGRES_RUNTIME_SCOPE) {
      context.addIssue({
        code: "custom",
        message: "POSTGRES_RUNTIME_SCOPE is required when PostgreSQL identity integration is enabled.",
        path: ["POSTGRES_RUNTIME_SCOPE"]
      });
    }
  }
});

export type AppConfig = z.infer<typeof environmentSchema>;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  return environmentSchema.parse(environment);
}
