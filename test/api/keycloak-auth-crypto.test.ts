import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { KeycloakAccessTokenVerifier } from "../../src/api/keycloak-auth.js";

const issuer = "https://identity.example.test/realms/infinyx";
const audience = "infinyx-api";
const kid = "test-signing-key";

function createFixture() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const exported = publicKey.export({ format: "jwk" });
  const jwk = { ...exported, kid, use: "sig", alg: "RS256", kty: "RSA" };
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return new Response(JSON.stringify({
        issuer,
        jwks_uri: `${issuer}/protocol/openid-connect/certs`
      }), { status: 200 });
    }
    if (url === `${issuer}/protocol/openid-connect/certs`) {
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  }) as typeof fetch;

  function rawToken(headerJson: string, claimsJson: string, signatureKey = privateKey): string {
    const header = Buffer.from(headerJson).toString("base64url");
    const claims = Buffer.from(claimsJson).toString("base64url");
    const signingInput = `${header}.${claims}`;
    const signature = sign("RSA-SHA256", Buffer.from(signingInput, "ascii"), signatureKey)
      .toString("base64url");
    return `${signingInput}.${signature}`;
  }

  function token(claimOverrides: Record<string, unknown> = {}, signatureKey = privateKey): string {
    const now = Math.floor(Date.now() / 1000);
    return rawToken(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid }),
      JSON.stringify({
        iss: issuer,
        sub: "user-123",
        aud: audience,
        exp: now + 60,
        iat: now,
        scope: "openid profile diagnostics:read",
        ...claimOverrides
      }),
      signatureKey
    );
  }

  return { fetcher, token, rawToken, privateKey, jwk };
}

describe("Keycloak access token verifier", () => {
  it("requires an HTTPS issuer", () => {
    expect(() => new KeycloakAccessTokenVerifier(
      "http://identity.example.test/realms/infinyx",
      audience
    )).toThrow(/HTTPS/);
  });

  it("rejects malformed tokens before making network requests", async () => {
    const fetcher = (async () => {
      throw new Error("Unexpected network request.");
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await expect(verifier.verify("not-a-jwt")).rejects.toThrow(/Malformed JWT/);
  });

  it("rejects oversized tokens before making network requests", async () => {
    const fetcher = (async () => {
      throw new Error("Unexpected network request.");
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await expect(verifier.verify("a".repeat(17 * 1024))).rejects.toThrow(/too large/);
  });

  it("accepts a correctly signed RS256 access token and returns a minimal immutable principal", async () => {
    const fixture = createFixture();
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fixture.fetcher);
    const principal = await verifier.verify(fixture.token());

    expect(principal).toEqual({
      issuer,
      subject: "user-123",
      scopes: ["openid", "profile", "diagnostics:read"]
    });
    expect(Object.isFrozen(principal)).toBe(true);
    expect(Object.isFrozen(principal.scopes)).toBe(true);
  });

  it("rejects a token with an invalid signature", async () => {
    const fixture = createFixture();
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fixture.fetcher);
    await expect(verifier.verify(fixture.token({}, other.privateKey)))
      .rejects.toThrow(/signature/);
  });

  it.each([
    ["issuer", { iss: "https://attacker.example.test/realms/infinyx" }],
    ["audience", { aud: "another-api" }],
    ["expiry", { exp: Math.floor(Date.now() / 1000) - 60 }],
    ["not-before", { nbf: Math.floor(Date.now() / 1000) + 60 }],
    ["issued-at", { iat: Math.floor(Date.now() / 1000) + 60 }],
    ["subject", { sub: "   " }]
  ])("rejects invalid %s claims", async (_name, claims) => {
    const fixture = createFixture();
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fixture.fetcher);
    await expect(verifier.verify(fixture.token(claims)))
      .rejects.toThrow();
  });

  it.each([
    ["JWT header", '{"alg":"RS256","typ":"JWT","kid":"test-signing-key","kid":"other"}',
      '{"iss":"https://identity.example.test/realms/infinyx","sub":"user-123","aud":"infinyx-api","exp":9999999999}'],
    ["JWT claims", '{"alg":"RS256","typ":"JWT","kid":"test-signing-key"}',
      '{"iss":"https://identity.example.test/realms/infinyx","sub":"user-123","aud":"infinyx-api","exp":9999999999,"sub":"attacker"}'],
    ["nested JSON object", '{"alg":"RS256","typ":"JWT","kid":"test-signing-key"}',
      '{"iss":"https://identity.example.test/realms/infinyx","sub":"user-123","aud":"infinyx-api","exp":9999999999,"meta":{"role":"user","role":"admin"}}']
  ])("rejects duplicate keys in %s before making network requests", async (_name, header, claims) => {
    const fixture = createFixture();
    const fetcher = (async () => {
      throw new Error("Unexpected network request.");
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await expect(verifier.verify(fixture.rawToken(header, claims)))
      .rejects.toThrow(/Duplicate JSON object key/);
  });

  it("refreshes JWKS once when a token references a rotated signing key", async () => {
    const fixture = createFixture();
    let jwksRequests = 0;
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        return new Response(JSON.stringify({ keys: [fixture.jwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    const token = fixture.rawToken(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid: "rotated-signing-key" }),
      JSON.stringify({
        iss: issuer,
        sub: "user-123",
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 60
      })
    );

    await expect(verifier.verify(token)).rejects.toThrow(/Signing key not found/);
    expect(jwksRequests).toBe(2);
  });

  it("rejects OIDC discovery metadata whose issuer does not exactly match configuration", async () => {
    const fixture = createFixture();
    const fetcher = (async () => new Response(JSON.stringify({
      issuer: "https://attacker.example.test/realms/infinyx",
      jwks_uri: `${issuer}/protocol/openid-connect/certs`
    }), { status: 200 })) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);

    await expect(verifier.verify(fixture.token())).rejects.toThrow(/discovery issuer mismatch/);
  });

  it("rejects non-HTTPS JWKS endpoints before fetching keys", async () => {
    const fixture = createFixture();
    const requested: string[] = [];
    const fetcher = (async (input: string | URL | Request) => {
      requested.push(String(input));
      return new Response(JSON.stringify({
        issuer,
        jwks_uri: "http://identity.example.test/keys"
      }), { status: 200 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);

    await expect(verifier.verify(fixture.token())).rejects.toThrow(/HTTPS/);
    expect(requested).toEqual([`${issuer}/.well-known/openid-configuration`]);
  });

  it("rejects malformed audience arrays", async () => {
    const fixture = createFixture();
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fixture.fetcher);
    await expect(verifier.verify(fixture.token({ aud: [audience, 42] }))).rejects.toThrow(/audience/);
    await expect(verifier.verify(fixture.token({ aud: [audience, audience] }))).rejects.toThrow(/audience/);
  });

  it("rejects malformed base64url segments before making network requests", async () => {
    const fetcher = (async () => {
      throw new Error("Unexpected network request.");
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await expect(verifier.verify("a*.e30.signature")).rejects.toThrow();
  });

  it("rejects a 256-byte RSA modulus whose actual bit length is only 2047", async () => {
    const fixture = createFixture();
    // Exactly 256 bytes, but the high bit is clear: (255 * 8) + 7 = 2047 bits.
    const boundaryModulus = Buffer.concat([
      Buffer.from([0x7f]),
      Buffer.alloc(255, 0xff)
    ]).toString("base64url");
    const weakJwk = {
      ...fixture.jwk,
      n: boundaryModulus,
      e: Buffer.from([0x01, 0x00, 0x01]).toString("base64url")
    };
    expect(Buffer.from(weakJwk.n, "base64url")).toHaveLength(256);

    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        return new Response(JSON.stringify({ keys: [weakJwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);

    await expect(verifier.verify(fixture.token()))
      .rejects.toThrow(/Invalid RS256 signing key/);
  });

  it("rejects signing keys below the 2048-bit RSA minimum", async () => {
    const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const weakJwk = {
      ...publicKey.export({ format: "jwk" }),
      kid,
      use: "sig",
      alg: "RS256",
      kty: "RSA"
    };
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        return new Response(JSON.stringify({ keys: [weakJwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const fixture = createFixture();
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await expect(verifier.verify(fixture.token())).rejects.toThrow(/Invalid RS256 signing key/);
  });

  it.each([
    ["critical parameters", { alg: "RS256", typ: "JWT", kid, crit: ["exp"] }],
    ["remote key URLs", { alg: "RS256", typ: "JWT", kid, jku: "https://attacker.example/jwks" }],
    ["certificate URLs", { alg: "RS256", typ: "JWT", kid, x5u: "https://attacker.example/cert" }]
  ])("rejects JWT headers containing %s before making network requests", async (_name, headerValue) => {
    const fixture = createFixture();
    const token = fixture.token();
    const [, payload, signature] = token.split(".");
    const header = Buffer.from(JSON.stringify(headerValue)).toString("base64url");
    const fetcher = (async () => {
      throw new Error("Unexpected network request.");
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await expect(verifier.verify(`${header}.${payload}.${signature}`))
      .rejects.toThrow(/header/);
  });

  it("rejects duplicate JWKS key IDs instead of choosing the first key", async () => {
    const fixture = createFixture();
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const otherJwk = {
      ...other.publicKey.export({ format: "jwk" }),
      kid,
      use: "sig",
      alg: "RS256",
      kty: "RSA"
    };
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        const first = JSON.parse(JSON.stringify({
          ...other.publicKey.export({ format: "jwk" }),
          kid,
          use: "sig",
          alg: "RS256",
          kty: "RSA"
        }));
        return new Response(JSON.stringify({ keys: [first, otherJwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await expect(verifier.verify(fixture.token())).rejects.toThrow(/Duplicate signing key ID/);
  });


  it("keeps the last known-good cache when a refresh contains duplicate key IDs", async () => {
    const fixture = createFixture();
    let jwksRequests = 0;
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        if (jwksRequests === 1) return new Response(JSON.stringify({ keys: [fixture.jwk] }), { status: 200 });
        return new Response(JSON.stringify({ keys: [fixture.jwk, { ...fixture.jwk }] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await verifier.verify(fixture.token());

    const unknownKidToken = fixture.rawToken(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid: "unknown-signing-key" }),
      JSON.stringify({
        iss: issuer,
        sub: "user-123",
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 60
      })
    );
    await expect(verifier.verify(unknownKidToken)).rejects.toThrow(/Duplicate signing key ID/);
    await expect(verifier.verify(fixture.token())).resolves.toMatchObject({ subject: "user-123" });
    expect(jwksRequests).toBe(2);
  });

  it("keeps the last known-good cache when a refresh contains an invalid RS256 signing key", async () => {
    const fixture = createFixture();
    let jwksRequests = 0;
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        if (jwksRequests === 1) return new Response(JSON.stringify({ keys: [fixture.jwk] }), { status: 200 });
        return new Response(JSON.stringify({
          keys: [{ ...fixture.jwk, n: "AQ" }]
        }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await verifier.verify(fixture.token());

    const unknownKidToken = fixture.rawToken(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid: "unknown-signing-key" }),
      JSON.stringify({
        iss: issuer,
        sub: "user-123",
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 60
      })
    );
    await expect(verifier.verify(unknownKidToken)).rejects.toThrow(/Invalid RS256 signing key/);
    await expect(verifier.verify(fixture.token())).resolves.toMatchObject({ subject: "user-123" });
    expect(jwksRequests).toBe(2);
  });

  it("refreshes cached JWKS when a provider rotates key material under the same kid", async () => {
    const fixture = createFixture();
    const rotated = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rotatedJwk = {
      ...rotated.publicKey.export({ format: "jwk" }),
      kid,
      use: "sig",
      alg: "RS256",
      kty: "RSA"
    };
    let publishedJwk = fixture.jwk;
    let jwksRequests = 0;
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        return new Response(JSON.stringify({ keys: [publishedJwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);

    await verifier.verify(fixture.token());
    publishedJwk = rotatedJwk;
    const principal = await verifier.verify(fixture.token({}, rotated.privateKey));

    expect(principal.subject).toBe("user-123");
    expect(jwksRequests).toBe(2);
  });

  it("does not repeatedly fetch JWKS when a signature-triggered refresh fails", async () => {
    const fixture = createFixture();
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    let jwksRequests = 0;
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        if (jwksRequests > 1) return new Response("temporarily unavailable", { status: 503 });
        return new Response(JSON.stringify({ keys: [fixture.jwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await verifier.verify(fixture.token());
    const invalidSignatureToken = fixture.token({}, other.privateKey);

    await expect(verifier.verify(invalidSignatureToken)).rejects.toThrow(/JWKS request failed/);
    await expect(verifier.verify(invalidSignatureToken)).rejects.toThrow(/signature/);
    await expect(verifier.verify(fixture.token())).resolves.toMatchObject({ subject: "user-123" });
    expect(jwksRequests).toBe(2);
  });

  it("rejects JWKS documents containing more than the configured key limit", async () => {
    const fixture = createFixture();
    const tooManyKeys = Array.from({ length: 101 }, (_, index) => ({
      ...fixture.jwk,
      kid: `key-${index}`
    }));
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        return new Response(JSON.stringify({ keys: tooManyKeys }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);

    await expect(verifier.verify(fixture.token()))
      .rejects.toThrow(/Invalid or oversized JWKS/);
  });

  it.each([256 * 1024, 256 * 1024 + 1])(
    "enforces the JWKS byte limit at %i bytes",
    async (targetBytes) => {
      const fixture = createFixture();
      const document = { keys: [fixture.jwk], padding: "" };
      const baseBytes = Buffer.byteLength(JSON.stringify(document));
      document.padding = "x".repeat(targetBytes - baseBytes);
      const body = JSON.stringify(document);
      expect(Buffer.byteLength(body)).toBe(targetBytes);

      const fetcher = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url === `${issuer}/.well-known/openid-configuration`) {
          return new Response(JSON.stringify({
            issuer,
            jwks_uri: `${issuer}/protocol/openid-connect/certs`
          }), { status: 200 });
        }
        if (url === `${issuer}/protocol/openid-connect/certs`) {
          return new Response(body, { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      }) as typeof fetch;
      const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);

      if (targetBytes === 256 * 1024) {
        await expect(verifier.verify(fixture.token())).resolves.toMatchObject({ subject: "user-123" });
      } else {
        await expect(verifier.verify(fixture.token())).rejects.toThrow(/JWKS response is too large/);
      }
    }
  );

  it("cancels a JWKS response body when Content-Length exceeds the byte limit", async () => {
    const fixture = createFixture();
    let cancelled = false;
    const oversizedBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1));
      },
      cancel() {
        cancelled = true;
      }
    });
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        return new Response(oversizedBody, {
          status: 200,
          headers: { "content-length": String(256 * 1024 + 1) }
        });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);

    await expect(verifier.verify(fixture.token())).rejects.toThrow(/JWKS response is too large/);
    expect(cancelled).toBe(true);
  });

  it("cancels the JWKS response stream immediately after the byte limit is exceeded", async () => {
    const fixture = createFixture();
    let cancelled = false;
    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(256 * 1024 + 1));
      },
      cancel() {
        cancelled = true;
      }
    });
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        return new Response(oversizedStream, { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);

    await expect(verifier.verify(fixture.token())).rejects.toThrow(/JWKS response is too large/);
    expect(cancelled).toBe(true);
  });

  it("rejects non-RS256 JWT headers before making network requests", async () => {
    const fixture = createFixture();
    const token = fixture.token();
    const [, payload, signature] = token.split(".");
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT", kid })).toString("base64url");
    const fetcher = (async () => {
      throw new Error("Unexpected network request.");
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await expect(verifier.verify(`${header}.${payload}.${signature}`))
      .rejects.toThrow(/header/);
  });

  it("preserves the last known-good JWKS when an unknown kid refresh fails", async () => {
    const fixture = createFixture();
    let jwksRequests = 0;
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        if (jwksRequests > 1) return new Response("temporarily unavailable", { status: 503 });
        return new Response(JSON.stringify({ keys: [fixture.jwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await verifier.verify(fixture.token());
    const unknownKidToken = fixture.rawToken(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid: "unknown-signing-key" }),
      JSON.stringify({
        iss: issuer,
        sub: "user-123",
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 60
      })
    );

    await expect(verifier.verify(unknownKidToken)).rejects.toThrow(/JWKS request failed/);
    await expect(verifier.verify(fixture.token())).resolves.toMatchObject({ subject: "user-123" });
    expect(jwksRequests).toBe(2);
  });

  it("shares one signature-triggered JWKS refresh across concurrent verifications", async () => {
    const fixture = createFixture();
    const rotated = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rotatedJwk = {
      ...rotated.publicKey.export({ format: "jwk" }),
      kid,
      use: "sig",
      alg: "RS256",
      kty: "RSA"
    };
    let publishedJwk = fixture.jwk;
    let jwksRequests = 0;
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        return new Response(JSON.stringify({ keys: [publishedJwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await verifier.verify(fixture.token());
    publishedJwk = rotatedJwk;

    const rotatedToken = fixture.token({}, rotated.privateKey);
    const principals = await Promise.all([
      verifier.verify(rotatedToken),
      verifier.verify(rotatedToken),
      verifier.verify(rotatedToken),
      verifier.verify(rotatedToken)
    ]);

    expect(principals).toHaveLength(4);
    expect(principals.every((principal) => principal.subject === "user-123")).toBe(true);
    expect(jwksRequests).toBe(2);
  });

  it("shares one in-flight refresh between signature rotation and unknown-kid lookup", async () => {
    const fixture = createFixture();
    const rotated = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const additional = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rotatedJwk = {
      ...rotated.publicKey.export({ format: "jwk" }),
      kid,
      use: "sig",
      alg: "RS256",
      kty: "RSA"
    };
    const additionalKid = "new-signing-key";
    const additionalJwk = {
      ...additional.publicKey.export({ format: "jwk" }),
      kid: additionalKid,
      use: "sig",
      alg: "RS256",
      kty: "RSA"
    };
    let jwksRequests = 0;
    let releaseRefresh!: () => void;
    let signalRefreshStarted!: () => void;
    const refreshGate = new Promise<void>((resolve) => { releaseRefresh = resolve; });
    const refreshStarted = new Promise<void>((resolve) => { signalRefreshStarted = resolve; });
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        if (jwksRequests === 1) return new Response(JSON.stringify({ keys: [fixture.jwk] }), { status: 200 });
        if (jwksRequests === 2) {
          signalRefreshStarted();
          await refreshGate;
          return new Response(JSON.stringify({ keys: [rotatedJwk, additionalJwk] }), { status: 200 });
        }
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    await verifier.verify(fixture.token());

    const rotatedToken = fixture.token({}, rotated.privateKey);
    const rotationVerification = verifier.verify(rotatedToken);
    await refreshStarted;
    const unknownKidToken = fixture.rawToken(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid: additionalKid }),
      JSON.stringify({
        iss: issuer,
        sub: "user-123",
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 60
      }),
      additional.privateKey
    );
    const unknownKidVerification = verifier.verify(unknownKidToken);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(jwksRequests).toBe(2);

    releaseRefresh();
    const principals = await Promise.all([rotationVerification, unknownKidVerification]);
    expect(principals.map((principal) => principal.subject)).toEqual(["user-123", "user-123"]);
    expect(jwksRequests).toBe(2);
  });

  it("enforces the five-second signature refresh cooldown boundary", async () => {
    const fixture = createFixture();
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    let jwksRequests = 0;
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        if (jwksRequests > 1) return new Response("temporarily unavailable", { status: 503 });
        return new Response(JSON.stringify({ keys: [fixture.jwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    const initialTime = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(initialTime);
    try {
      await verifier.verify(fixture.token());
      const invalidToken = fixture.token({}, other.privateKey);

      await expect(verifier.verify(invalidToken)).rejects.toThrow(/JWKS request failed/);
      clock.mockReturnValue(initialTime + 4_999);
      await expect(verifier.verify(invalidToken)).rejects.toThrow(/signature/);
      expect(jwksRequests).toBe(2);

      clock.mockReturnValue(initialTime + 5_000);
      await expect(verifier.verify(invalidToken)).rejects.toThrow(/JWKS request failed/);
      expect(jwksRequests).toBe(3);
    } finally {
      clock.mockRestore();
    }
  });

  it("expires JWKS at the configured TTL and never serves an expired cache after refresh failure", async () => {
    const fixture = createFixture();
    let jwksRequests = 0;
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return new Response(JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`
        }), { status: 200 });
      }
      if (url === `${issuer}/protocol/openid-connect/certs`) {
        jwksRequests += 1;
        if (jwksRequests === 2) return new Response("temporarily unavailable", { status: 503 });
        return new Response(JSON.stringify({ keys: [fixture.jwk] }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);
    const initialTime = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(initialTime);
    try {
      await verifier.verify(fixture.token());
      clock.mockReturnValue(initialTime + 5 * 60 * 1000 - 1);
      await verifier.verify(fixture.token());
      expect(jwksRequests).toBe(1);

      clock.mockReturnValue(initialTime + 5 * 60 * 1000);
      await expect(verifier.verify(fixture.token())).rejects.toThrow(/JWKS request failed/);
      expect(jwksRequests).toBe(2);

      await expect(verifier.verify(fixture.token())).resolves.toMatchObject({ subject: "user-123" });
      expect(jwksRequests).toBe(3);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([32 * 1024, 32 * 1024 + 1])(
    "enforces the OIDC discovery byte limit at %i bytes",
    async (targetBytes) => {
      const fixture = createFixture();
      const metadata = {
        issuer,
        jwks_uri: `${issuer}/protocol/openid-connect/certs`,
        padding: ""
      };
      const baseBytes = Buffer.byteLength(JSON.stringify(metadata));
      metadata.padding = "x".repeat(targetBytes - baseBytes);
      const body = JSON.stringify(metadata);
      expect(Buffer.byteLength(body)).toBe(targetBytes);

      let jwksRequests = 0;
      const fetcher = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url === `${issuer}/.well-known/openid-configuration`) {
          return new Response(body, { status: 200 });
        }
        if (url === `${issuer}/protocol/openid-connect/certs`) {
          jwksRequests += 1;
          return new Response(JSON.stringify({ keys: [fixture.jwk] }), { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      }) as typeof fetch;
      const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fetcher);

      if (targetBytes === 32 * 1024) {
        await expect(verifier.verify(fixture.token())).resolves.toMatchObject({ subject: "user-123" });
        expect(jwksRequests).toBe(1);
      } else {
        await expect(verifier.verify(fixture.token())).rejects.toThrow(/discovery response is too large/);
        expect(jwksRequests).toBe(0);
      }
    }
  );

  it("accepts legacy-compatible tokens that omit optional nbf and iat claims", async () => {
    const fixture = createFixture();
    const verifier = new KeycloakAccessTokenVerifier(issuer, audience, fixture.fetcher);
    const token = fixture.rawToken(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid }),
      JSON.stringify({
        iss: issuer,
        sub: "user-123",
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 60
      })
    );

    await expect(verifier.verify(token)).resolves.toMatchObject({
      issuer,
      subject: "user-123",
      scopes: []
    });
  });

});
