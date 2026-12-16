import { describe, expect, it } from "vitest";
import { createLogger } from "../../src/core/logger.js";

describe("structured logger redaction", () => {
  it("censors credentials, session material, and secret-bearing request fields", () => {
    const output: string[] = [];
    const logger = createLogger({
      write(chunk: string) {
        output.push(chunk);
      }
    });

    logger.info({
      req: {
        headers: {
          authorization: "Bearer authorization-secret",
          cookie: "session=cookie-secret",
          "x-api-key": "header-api-key",
          "x-auth-token": "header-auth-token"
        },
        body: {
          password: "body-password",
          access_token: "body-access-token",
          refresh_token: "body-refresh-token",
          client_secret: "body-client-secret"
        }
      },
      credentials: {
        accessToken: "nested-access-token",
        refreshToken: "nested-refresh-token",
        secret: "nested-secret",
        apiKey: "nested-api-key"
      }
    }, "redaction regression");

    const serialized = output.join("");
    for (const secret of [
      "authorization-secret",
      "cookie-secret",
      "header-api-key",
      "header-auth-token",
      "body-password",
      "body-access-token",
      "body-refresh-token",
      "body-client-secret",
      "nested-access-token",
      "nested-refresh-token",
      "nested-secret",
      "nested-api-key"
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(serialized.match(/\[REDACTED\]/gu)?.length).toBeGreaterThanOrEqual(12);
  });
});
