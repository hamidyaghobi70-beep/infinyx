import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: [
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
    ],
    censor: "[REDACTED]"
  }
});
