import { describe, expect, it, vi } from "vitest";
import { createZarinpalClient, tomanToRial } from "../../src/payments/zarinpal-client.js";

function providerResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const callbackUrl = "https://rinovyx.ir/api/payments/zarinpal/callback";
const authority = "A000000000000000000000000000000000";

describe("ZarinPal REST v4 client", () => {
  it("converts whole Toman to Rial exactly", () => {
    expect(tomanToRial("448500")).toBe("4485000");
    expect(tomanToRial("0")).toBe("0");
    expect(() => tomanToRial("448500.5")).toThrow(TypeError);
    expect(() => tomanToRial("-1")).toThrow(TypeError);
  });

  it("creates a sandbox authority and checkout URL", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(providerResponse({
      data: { code: 100, authority }, errors: []
    }));
    const client = createZarinpalClient({ merchantId: "sandbox-merchant", mode: "sandbox", callbackUrl, fetchImpl });
    await expect(client.createPayment({ amountRial: "4485000", description: "RINOVYX subscription" }))
      .resolves.toEqual({
        authority,
        redirectUrl: "https://sandbox.zarinpal.com/pg/StartPay/" + authority
      });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toMatchObject({
      merchant_id: "sandbox-merchant", amount: 4485000, callback_url: callbackUrl
    });
  });

  it("verifies using the original exact Rial amount", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(providerResponse({
      data: { code: 100, ref_id: 987654321 }, errors: []
    }));
    const client = createZarinpalClient({ merchantId: "sandbox-merchant", mode: "sandbox", callbackUrl, fetchImpl });
    await expect(client.verifyPayment({ authority, amountRial: "4485000" })).resolves.toEqual({
      status: "verified", authority, referenceId: "987654321"
    });
    const [, init] = fetchImpl.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toMatchObject({ amount: 4485000, authority });
  });

  it("distinguishes an already-verified authority", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(providerResponse({
      data: { code: 101, ref_id: 12345 }, errors: []
    }));
    const client = createZarinpalClient({ merchantId: "sandbox-merchant", mode: "sandbox", callbackUrl, fetchImpl });
    await expect(client.verifyPayment({ authority, amountRial: "4485000" }))
      .resolves.toMatchObject({ status: "already_verified", referenceId: "12345" });
  });

  it("does not treat a failed verification as paid", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(providerResponse({
      data: { code: -51 }, errors: []
    }));
    const client = createZarinpalClient({ merchantId: "sandbox-merchant", mode: "sandbox", callbackUrl, fetchImpl });
    await expect(client.verifyPayment({ authority, amountRial: "4485000" }))
      .resolves.toMatchObject({ status: "rejected", providerCode: -51 });
  });

  it("rejects non-HTTPS callback URLs and unsafe amounts before network access", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(() => createZarinpalClient({
      merchantId: "sandbox-merchant", mode: "sandbox",
      callbackUrl: "http://rinovyx.ir/callback", fetchImpl
    })).toThrow(TypeError);
    const client = createZarinpalClient({ merchantId: "sandbox-merchant", mode: "sandbox", callbackUrl, fetchImpl });
    await expect(client.createPayment({ amountRial: "9007199254740992", description: "invalid" }))
      .rejects.toThrow(TypeError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not leak provider response details on HTTP errors", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(providerResponse({
      data: {}, errors: { code: -9, message: "private provider detail" }
    }, 422));
    const client = createZarinpalClient({ merchantId: "sandbox-merchant", mode: "sandbox", callbackUrl, fetchImpl });
    await expect(client.createPayment({ amountRial: "1000", description: "test" }))
      .rejects.toMatchObject({ name: "ZarinpalGatewayError", httpStatus: 422, providerCode: -9 });
  });
});
