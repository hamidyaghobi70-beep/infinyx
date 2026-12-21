import { describe, expect, it } from "vitest";
import {
  formatMinorUnitsAsDecimal,
  getCurrencyMetadata,
  MoneyInputError,
  parseMoneyToMinorUnits
} from "../../src/money/iso4217.js";

describe("ISO 4217 money primitives", () => {
  it.each([
    ["USD", 2],
    ["JPY", 0],
    ["KWD", 3]
  ])("resolves %s with its currency minor-unit exponent", (code, exponent) => {
    expect(getCurrencyMetadata(code)).toEqual({
      code,
      minorUnitExponent: exponent
    });
  });

  it.each(["usd", "US", "ZZZ", "", " USD"])(
    "rejects unsupported or non-canonical currency code %s",
    code => {
      expect(() => getCurrencyMetadata(code)).toThrow(MoneyInputError);
    }
  );

  it("parses exact amounts without floating-point arithmetic", () => {
    const usd = getCurrencyMetadata("USD");
    expect(parseMoneyToMinorUnits("123.45", usd)).toBe(12345n);
    expect(parseMoneyToMinorUnits("0.07", usd)).toBe(7n);
    expect(parseMoneyToMinorUnits("123", usd)).toBe(12300n);
  });

  it("supports zero-, two- and three-digit currency precision", () => {
    expect(parseMoneyToMinorUnits("123", getCurrencyMetadata("JPY"))).toBe(123n);
    expect(parseMoneyToMinorUnits("123.456", getCurrencyMetadata("KWD"))).toBe(123456n);
  });

  it("rejects excess fractional precision rather than rounding", () => {
    expect(() => parseMoneyToMinorUnits("12.345", getCurrencyMetadata("USD")))
      .toThrow(MoneyInputError);
    expect(() => parseMoneyToMinorUnits("12.1", getCurrencyMetadata("JPY")))
      .toThrow(MoneyInputError);
  });

  it("enforces the 15-digit integer ceiling", () => {
    expect(parseMoneyToMinorUnits(
      "999999999999999.999",
      getCurrencyMetadata("KWD")
    )).toBe(999999999999999999n);
    expect(() => parseMoneyToMinorUnits(
      "1000000000000000",
      getCurrencyMetadata("USD")
    )).toThrow(MoneyInputError);
  });

  it("round-trips minor units to a canonical decimal string", () => {
    const currency = getCurrencyMetadata("KWD");
    const minorUnits = parseMoneyToMinorUnits("42.007", currency);
    expect(formatMinorUnitsAsDecimal(minorUnits, currency)).toBe("42.007");
    expect(formatMinorUnitsAsDecimal(7n, getCurrencyMetadata("USD"))).toBe("0.07");
    expect(formatMinorUnitsAsDecimal(7n, getCurrencyMetadata("JPY"))).toBe("7");
  });

  it("rejects malformed amounts and invalid minor-unit values", () => {
    const usd = getCurrencyMetadata("USD");
    for (const amount of ["", "-1", "+1", "01.00", "1e3", "1.000", "1.2.3", "1000000000000000"]) {
      expect(() => parseMoneyToMinorUnits(amount, usd)).toThrow(MoneyInputError);
    }
    expect(() => formatMinorUnitsAsDecimal(-1n, usd)).toThrow(MoneyInputError);
  });
});
