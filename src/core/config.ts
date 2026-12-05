import { isAbsolute } from "node:path";
import { z } from "zod";

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  AUDIT_DB_PATH: z.string().min(1).refine(isAbsolute, "AUDIT_DB_PATH must be an absolute path")
}).superRefine((config, context) => {
  // The current Core/API runtime does not yet mount the authenticated BFF or
  // protected-route authorization. Keep production binds private until that
  // integration and its release gates are complete.
  if (config.NODE_ENV === "production" &&
      !["127.0.0.1", "::1", "localhost"].includes(config.HOST)) {
    context.addIssue({
      code: "custom",
      path: ["HOST"],
      message: "Production Core/API must bind to loopback until authenticated route integration is approved."
    });
  }
});

export type AppConfig = z.infer<typeof environmentSchema>;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  return environmentSchema.parse(environment);
}
