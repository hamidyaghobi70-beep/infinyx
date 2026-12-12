import { describe, expect, it } from "vitest";
import {
  DEFAULT_ACTIVE_PRODUCT_LIMIT,
  getActiveProductLimit,
  MAX_PILOT_STORES,
  parsePilotStoreIds,
  PILOT_ACTIVE_PRODUCT_LIMIT
} from "../../src/subscriptions/product-capacity.js";

describe("RINOVYX V1.0 pilot product capacity", () => {
  it("keeps every store on the ordinary three-product limit by default", () => {
    expect(getActiveProductLimit("store-a", undefined)).toBe(DEFAULT_ACTIVE_PRODUCT_LIMIT);
    expect(getActiveProductLimit("store-a", "")).toBe(DEFAULT_ACTIVE_PRODUCT_LIMIT);
  });

  it("grants twenty active products only to explicitly allowlisted pilot stores", () => {
    const ids = Array.from({ length: MAX_PILOT_STORES }, (_, index) => `store-${index + 1}`);
    const config = ids.join(",");

    for (const id of ids) {
      expect(getActiveProductLimit(id, config)).toBe(PILOT_ACTIVE_PRODUCT_LIMIT);
    }
    expect(getActiveProductLimit("store-11", config)).toBe(DEFAULT_ACTIVE_PRODUCT_LIMIT);
    expect(getActiveProductLimit("unlisted-store", config)).toBe(DEFAULT_ACTIVE_PRODUCT_LIMIT);
  });

  it("fails closed for malformed, duplicate, empty, or over-limit allowlists", () => {
    expect(parsePilotStoreIds("store-a,,store-b").size).toBe(0);
    expect(parsePilotStoreIds("store-a,store-a").size).toBe(0);
    expect(parsePilotStoreIds("store-a,store-b,").size).toBe(0);
    expect(parsePilotStoreIds("store-a,invalid id").size).toBe(0);
    expect(parsePilotStoreIds(
      Array.from({ length: MAX_PILOT_STORES + 1 }, (_, index) => `store-${index}`).join(",")
    ).size).toBe(0);
  });

  it("does not grant the pilot allowance from an untrusted partial or substring match", () => {
    expect(getActiveProductLimit("store-1", "xstore-1")).toBe(DEFAULT_ACTIVE_PRODUCT_LIMIT);
    expect(getActiveProductLimit("store-1", "store-10")).toBe(DEFAULT_ACTIVE_PRODUCT_LIMIT);
  });
});
