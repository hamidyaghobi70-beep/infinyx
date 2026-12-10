import { describe, expect, it } from "vitest";
import { isValidZarinpalRedirectUrl } from "../../src/subscriptions/postgres-subscription-payment-attempt-repository.js";

const authority = "A000000000000000000000000000000000";

describe("ZarinPal checkout redirect validation", () => {
  it("accepts only exact HTTPS StartPay URLs on the official production or sandbox hosts", () => {
    expect(isValidZarinpalRedirectUrl(
      `https://www.zarinpal.com/pg/StartPay/${authority}`, authority
    )).toBe(true);
    expect(isValidZarinpalRedirectUrl(
      `https://sandbox.zarinpal.com/pg/StartPay/${authority}`, authority
    )).toBe(true);
  });

  it.each([
    `https://evil.example/pg/StartPay/${authority}`,
    `https://www.zarinpal.com.evil.example/pg/StartPay/${authority}`,
    `https://www.zarinpal.com@evil.example/pg/StartPay/${authority}`,
    `http://www.zarinpal.com/pg/StartPay/${authority}`,
    `https://www.zarinpal.com:444/pg/StartPay/${authority}`,
    `https://www.zarinpal.com/pg/StartPay/OTHER`,
    `https://www.zarinpal.com/pg/StartPay/${authority}?next=https://evil.example`,
    `https://www.zarinpal.com/pg/StartPay/${authority}#fragment`
  ])("rejects untrusted redirect URL %s", url => {
    expect(isValidZarinpalRedirectUrl(url, authority)).toBe(false);
  });

  it("rejects malformed URLs and mismatched authorities", () => {
    expect(isValidZarinpalRedirectUrl("not a URL", authority)).toBe(false);
    expect(isValidZarinpalRedirectUrl(
      `https://www.zarinpal.com/pg/StartPay/${authority}`, "B000000000000000000000000000000000"
    )).toBe(false);
  });
});
