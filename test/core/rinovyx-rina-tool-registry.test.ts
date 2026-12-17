import { describe, expect, it, vi } from "vitest";
import {
  createRinovyxRinaToolRegistry,
  RINOVYX_RINA_TOOL_MAX_CALLS_PER_TURN,
  RINOVYX_RINA_TOOL_MAX_RESULT_BYTES
} from "../../src/core/rinovyx-rina-tool-registry.js";

const productId = "00000000-0000-4000-8000-000000000001";

function fixture() {
  const port = {
    search: vi.fn(async (input: { query: string; limit: 20 }) => ({
      query: input.query,
      limit: input.limit,
      products: [{ productId, name: "محصول فروشنده" }]
    })),
    getProduct: vi.fn(async (input: { productId: string }) => ({
      productId: input.productId,
      name: "محصول فروشنده"
    }))
  };
  return { port, registry: createRinovyxRinaToolRegistry(port) };
}

describe("Rina strict catalog tool registry", () => {
  it("publishes only the two implemented read-only catalog tools", () => {
    const { registry } = fixture();
    expect(registry.definitions.map(item => item.function.name)).toEqual([
      "catalog_search",
      "catalog_get_product"
    ]);
    expect(registry.definitions.every(item => item.function.parameters.additionalProperties === false)).toBe(true);
  });

  it("executes catalog search with a bounded query and a server-controlled result limit", async () => {
    const { port, registry } = fixture();
    const results = await registry.executeTurn([{
      name: "catalog_search",
      arguments: { query: "  محصول آزمایشی  " }
    }]);
    expect(results[0]).toMatchObject({ name: "catalog_search", ok: true });
    expect(port.search).toHaveBeenCalledWith({ query: "محصول آزمایشی", limit: 20 });
  });

  it("executes product detail lookup using a validated UUID", async () => {
    const { port, registry } = fixture();
    const results = await registry.executeTurn([{
      name: "catalog_get_product",
      arguments: { productId: productId.toUpperCase() }
    }]);
    expect(results[0]).toMatchObject({ name: "catalog_get_product", ok: true });
    expect(port.getProduct).toHaveBeenCalledWith({ productId });
  });

  it("rejects extra arguments, invalid IDs, control characters and oversized queries", async () => {
    const { port, registry } = fixture();
    const results = await registry.executeTurn([
      { name: "catalog_search", arguments: { query: "محصول", tenantId: "tenant-other" } },
      { name: "catalog_get_product", arguments: { productId: "not-a-uuid" } },
      { name: "catalog_search", arguments: { query: "bad\u0000query" } },
      { name: "catalog_search", arguments: { query: "x".repeat(81) } }
    ]);
    expect(results.every(result => !result.ok && result.error === "invalid_arguments")).toBe(true);
    expect(port.search).not.toHaveBeenCalled();
    expect(port.getProduct).not.toHaveBeenCalled();
  });

  it("never exposes unregistered tool names or tenant selectors from model arguments", async () => {
    const { port, registry } = fixture();
    const results = await registry.executeTurn([
      { name: "payments.refund", arguments: { orderId: productId } },
      { name: "research.web_search", arguments: { query: "competitors" } }
    ]);
    expect(results.every(result => !result.ok && result.error === "invalid_arguments")).toBe(true);
    expect(port.search).not.toHaveBeenCalled();
    expect(port.getProduct).not.toHaveBeenCalled();
  });

  it("bounds tool calls per turn and does not invoke any tool above the limit", async () => {
    const { port, registry } = fixture();
    const calls = Array.from({ length: RINOVYX_RINA_TOOL_MAX_CALLS_PER_TURN + 1 }, () => ({
      name: "catalog_search",
      arguments: { query: "محصول" }
    }));
    const results = await registry.executeTurn(calls);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ ok: false, error: "invalid_arguments" });
    expect(port.search).not.toHaveBeenCalled();
  });

  it("rejects missing products and oversized tool results", async () => {
    const missing = createRinovyxRinaToolRegistry({
      search: async () => ({ products: [] }),
      getProduct: async () => null
    });
    expect(await missing.executeTurn([{
      name: "catalog_get_product",
      arguments: { productId }
    }])).toMatchObject([{ name: "catalog_get_product", ok: false, error: "not_found" }]);

    const oversized = createRinovyxRinaToolRegistry({
      search: async () => ({ data: "x".repeat(RINOVYX_RINA_TOOL_MAX_RESULT_BYTES + 1) }),
      getProduct: async () => null
    });
    expect(await oversized.executeTurn([{
      name: "catalog_search",
      arguments: { query: "" }
    }])).toMatchObject([{ name: "catalog_search", ok: false, error: "result_too_large" }]);
  });

  it("converts adapter failures into bounded unavailable results without leaking internals", async () => {
    const registry = createRinovyxRinaToolRegistry({
      search: async () => { throw new Error("secret database connection string"); },
      getProduct: async () => null
    });
    const results = await registry.executeTurn([{
      name: "catalog_search",
      arguments: { query: "محصول" }
    }]);
    expect(results).toEqual([{ name: "catalog_search", ok: false, error: "unavailable" }]);
    expect(JSON.stringify(results)).not.toContain("secret");
  });
});
