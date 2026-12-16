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
        apiKey: "nested-api-key",
        auth: {
          client_secret: "deep-client-secret",
          clientSecret: "deep-camel-client-secret",
          private_key: "deep-private-key",
          session: {
            access_token: "deep-access-token"
          }
        },
        entries: [
          { authorization: "array-authorization-secret" },
          { refresh_token: "array-refresh-secret" }
        ]
      }
    }, "redaction regression");

    logger.child({
      database_url: "postgres://child-binding-secret",
      oidcClientSecret: "child-oidc-secret",
      context: {
        auth: {
          bearerToken: "child-bearer-token"
        }
      }
    }).info("child binding regression");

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
      "nested-api-key",
      "deep-client-secret",
      "deep-camel-client-secret",
      "deep-private-key",
      "deep-access-token",
      "array-authorization-secret",
      "array-refresh-secret",
      "postgres://child-binding-secret",
      "child-oidc-secret",
      "child-bearer-token"
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(serialized.match(/\[REDACTED\]/gu)?.length).toBeGreaterThanOrEqual(21);
  });

  it("safely serializes cyclic objects and arrays while redacting secrets", () => {
    const output: string[] = [];
    const logger = createLogger({
      write(chunk: string) {
        output.push(chunk);
      }
    });

    const cyclic: Record<string, unknown> = {
      password: "cyclic-password-secret"
    };
    cyclic.self = cyclic;
    const circularArray: unknown[] = [];
    circularArray.push(circularArray);
    cyclic.entries = circularArray;

    expect(() => logger.info({ context: cyclic }, "cyclic input")).not.toThrow();

    const serialized = output.join("");
    expect(serialized).not.toContain("cyclic-password-secret");
    expect(serialized).toContain("[REDACTED]");
    expect(serialized).toContain("[Circular]");
  });
});
