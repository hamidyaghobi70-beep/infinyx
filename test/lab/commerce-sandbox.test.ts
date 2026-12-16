import { describe, expect, it } from "vitest";
import { LabCommerceWorkspace } from "./support/commerce-sandbox.js";

describe("RINOVYX synthetic commerce workspace", () => {
  it("simulates isolated stores, product inventory and an order lifecycle without payment side effects", () => {
    const lab = new LabCommerceWorkspace();
    lab.createStore("synthetic-store-a", "Demo handmade shop");
    lab.createStore("synthetic-store-b", "Second demo shop");
    lab.addProduct("synthetic-store-a", {
      id: "product-1", title: "Handmade notebook", priceMinor: 125_000, stock: 5
    });
    lab.addProduct("synthetic-store-b", {
      id: "product-1", title: "Independent store notebook", priceMinor: 150_000, stock: 2
    });

    expect(lab.createOrder("synthetic-store-a", {
      id: "order-1", productId: "product-1", quantity: 2
    })).toMatchObject({ status: "created" });
    expect(lab.transitionOrder("synthetic-store-a", "order-1", "accepted"))
      .toMatchObject({ status: "accepted" });
    expect(lab.transitionOrder("synthetic-store-a", "order-1", "fulfilled"))
      .toMatchObject({ status: "fulfilled" });
    expect(lab.snapshot("synthetic-store-a")?.products[0]?.stock).toBe(3);
    expect(lab.snapshot("synthetic-store-b")?.products[0]?.stock).toBe(2);
    expect(lab.snapshot("synthetic-store-a")?.events).toEqual([
      "store.created", "product.created", "order.created", "order.accepted", "order.fulfilled"
    ]);
  });

  it("restores synthetic inventory on cancellation and rejects invalid lifecycle transitions", () => {
    const lab = new LabCommerceWorkspace();
    lab.createStore("store-c", "Cancellation fixture");
    lab.addProduct("store-c", { id: "p", title: "Sample", priceMinor: 1, stock: 3 });
    lab.createOrder("store-c", { id: "o", productId: "p", quantity: 2 });
    expect(lab.snapshot("store-c")?.products[0]?.stock).toBe(1);
    lab.transitionOrder("store-c", "o", "cancelled");
    expect(lab.snapshot("store-c")?.products[0]?.stock).toBe(3);
    expect(() => lab.transitionOrder("store-c", "o", "fulfilled")).toThrow("not permitted");
  });

  it("prevents cross-tenant product/order access and malformed test fixtures", () => {
    const lab = new LabCommerceWorkspace();
    lab.createStore("tenant-one", "One");
    lab.createStore("tenant-two", "Two");
    lab.addProduct("tenant-one", { id: "private-product", title: "Private", priceMinor: 100, stock: 1 });
    expect(() => lab.createOrder("tenant-two", {
      id: "foreign-order", productId: "private-product", quantity: 1
    })).toThrow("not found in this tenant");
    expect(lab.snapshot("tenant-two")?.products).toHaveLength(0);
    expect(() => lab.addProduct("tenant-one", {
      id: "../escape", title: "Invalid", priceMinor: 1, stock: 1
    })).toThrow("identifier is invalid");
  });

  it("can reset all synthetic state between experiments", () => {
    const lab = new LabCommerceWorkspace();
    lab.createStore("reset-me", "Temporary");
    lab.reset();
    expect(lab.snapshot("reset-me")).toBeNull();
  });
});
