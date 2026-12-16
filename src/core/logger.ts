import pino, { type DestinationStream } from "pino";

const redactionPaths = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers.set-cookie",
  "req.headers.x-api-key",
  "req.headers.x-auth-token",
  "req.body.password",
  "req.body.token",
  "req.body.access_token",
  "req.body.refresh_token",
  "req.body.client_secret",
  "password",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "apiKey",
  "*.password",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.secret",
  "*.apiKey",
  "*.authorization",
  "*.cookie"
] as const;

/** Create the shared structured logger; destination injection keeps redaction testable. */
export function createLogger(destination?: DestinationStream) {
  const options = {
    level: process.env.LOG_LEVEL ?? "info",
    redact: {
      paths: [...redactionPaths],
      censor: "[REDACTED]"
    }
  };
  return destination ? pino(options, destination) : pino(options);
}

export const logger = createLogger();
