import { describe, expect, it, vi } from "vitest";
import { createHostIdentityResolver, type HostPrincipalDirectory } from "../../src/api/host-identity.js";
import type { AuthenticatedPrincipal } from "../../src/api/keycloak-auth.js";

const authenticated: AuthenticatedPrincipal = Object.freeze({
  issuer: "https://identity.example.test/realms/infinyx",
  subject: "subject-123",
  scopes: Object.freeze(["openid"])
});

describe("host identity resolver", () => {
  it("maps the exact verified issuer and subject to an immutable internal principal", async () => {
    const resolvePrincipalId = vi.fn(async (issuer: string, subject: string) => {
      expect(issuer).toBe(authenticated.issuer);
      expect(subject).toBe(authenticated.subject);
      return "principal-opaque-123";
    });
    const resolve = createHostIdentityResolver({ resolvePrincipalId });
    const principal = await resolve(authenticated);

    expect(principal).toEqual({
      principalId: "principal-opaque-123",
      issuer: authenticated.issuer,
      subject: authenticated.subject
    });
    expect(Object.isFrozen(principal)).toBe(true);
    expect(resolvePrincipalId).toHaveBeenCalledTimes(1);
  });

  it("keeps identities from different issuers separate", async () => {
    const resolvePrincipalId = vi.fn(async (issuer: string, subject: string) =>
      issuer.endsWith("/tenant-a") ? "principal-a" : "principal-b"
    );
    const resolve = createHostIdentityResolver({ resolvePrincipalId });
    const first = await resolve({ ...authenticated, issuer: "https://id.test/tenant-a" });
    const second = await resolve({ ...authenticated, issuer: "https://id.test/tenant-b" });

    expect(first?.principalId).toBe("principal-a");
    expect(second?.principalId).toBe("principal-b");
  });

  it("denies identities absent from the trusted directory", async () => {
    const directory: HostPrincipalDirectory = {
      resolvePrincipalId: async () => undefined
    };
    await expect(createHostIdentityResolver(directory)(authenticated)).resolves.toBeUndefined();
  });

  it("propagates directory outages so the API boundary can return 503", async () => {
    const directory: HostPrincipalDirectory = {
      resolvePrincipalId: async () => { throw new Error("directory unavailable"); }
    };
    await expect(createHostIdentityResolver(directory)(authenticated))
      .rejects.toThrow("directory unavailable");
  });

  it("passes the caller AbortSignal to the host directory", async () => {
    const controller = new AbortController();
    const resolvePrincipalId = vi.fn(async () => "principal-opaque-123");
    const resolve = createHostIdentityResolver({ resolvePrincipalId });
    await resolve(authenticated, controller.signal);
    expect(resolvePrincipalId).toHaveBeenCalledWith(
      authenticated.issuer,
      authenticated.subject,
      controller.signal
    );
  });

  it("does not start directory work when the caller signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("caller disconnected"));
    const resolvePrincipalId = vi.fn(async () => "principal-opaque-123");
    const resolve = createHostIdentityResolver({ resolvePrincipalId });
    await expect(resolve(authenticated, controller.signal)).rejects.toThrow("caller disconnected");
    expect(resolvePrincipalId).not.toHaveBeenCalled();
  });

  it("does not return a mapping if cancellation occurs while directory work is pending", async () => {
    const controller = new AbortController();
    let finish!: (value: string | undefined) => void;
    const resolvePrincipalId = vi.fn(() => new Promise<string | undefined>((resolve) => {
      finish = resolve;
    }));
    const resolve = createHostIdentityResolver({ resolvePrincipalId });
    const pending = resolve(authenticated, controller.signal);
    controller.abort(new Error("caller disconnected"));
    finish("principal-opaque-123");
    await expect(pending).rejects.toThrow("caller disconnected");
  });

  it.each(["", "  ", "x".repeat(257), "principal\u0000forged"])(
    "denies malformed internal principal identifiers",
    async (principalId) => {
      const directory: HostPrincipalDirectory = {
        resolvePrincipalId: async () => principalId
      };
      await expect(createHostIdentityResolver(directory)(authenticated)).resolves.toBeUndefined();
    }
  );
});
