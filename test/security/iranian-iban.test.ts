import { describe, expect, it } from "vitest";
import { isValidIranianIban } from "../../src/api/rinovyx-payment-instruction-router.js";

describe("Iranian IBAN validation", () => {
  it("accepts a structurally valid IBAN with a valid ISO 13616 checksum", () => {
    expect(isValidIranianIban("IR490000000000000000000000")).toBe(true);
  });

  it("rejects an invalid checksum", () => {
    expect(isValidIranianIban("IR480000000000000000000000")).toBe(false);
  });

  it("rejects non-Iranian and malformed account identifiers", () => {
    expect(isValidIranianIban("GB82WEST12345698765432")).toBe(false);
    expect(isValidIranianIban("IR49000000000000000000000")).toBe(false);
    expect(isValidIranianIban("IR49abcdefghijklmnopqrstuv")).toBe(false);
  });
});
