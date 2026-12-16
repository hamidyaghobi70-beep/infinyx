import pino, { type DestinationStream } from "pino";

const sensitiveFieldNames = new Set([
  "password",
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessiontoken",
  "secret",
  "clientsecret",
  "apikey",
  "authorization",
  "cookie",
  "setcookie",
  "xapikey",
  "xauthtoken",
  "privatekey",
  "signingkey"
]);

function normalizeFieldName(name: string): string {
  return name.toLowerCase().replace(/[-_.]/gu, "");
}

/**
 * Redact sensitive values at every object depth, including arrays and
 * snake_case/camelCase variants. This runs in Pino's log formatter so callers
 * cannot accidentally bypass redaction by nesting credentials in context.
 */
function redactSensitiveFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveFields(item));
  }
  if (value !== null && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        sensitiveFieldNames.has(normalizeFieldName(key))
          ? "[REDACTED]"
          : redactSensitiveFields(child)
      ])
    );
  }
  return value;
}

/** Create the shared structured logger; destination injection keeps redaction testable. */
export function createLogger(destination?: DestinationStream) {
  const options = {
    level: process.env.LOG_LEVEL ?? "info",
    formatters: {
      log(object: Record<string, unknown>) {
        return redactSensitiveFields(object) as Record<string, unknown>;
      }
    }
  };
  return destination ? pino(options, destination) : pino(options);
}

export const logger = createLogger();
