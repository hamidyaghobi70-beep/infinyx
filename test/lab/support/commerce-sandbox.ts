export type LabOrderStatus = "created" | "accepted" | "fulfilled" | "cancelled";

export interface LabProduct {
  readonly id: string;
  readonly title: string;
  readonly priceMinor: number;
  readonly stock: number;
}

export interface LabOrder {
  readonly id: string;
  readonly productId: string;
  readonly quantity: number;
  readonly status: LabOrderStatus;
}

export interface LabStoreSnapshot {
  readonly tenantId: string;
  readonly storeName: string;
  readonly products: readonly LabProduct[];
  readonly orders: readonly LabOrder[];
  readonly events: readonly string[];
}

/**
 * Synthetic in-memory marketplace fixture. It deliberately has no payment,
 * messaging, shipping, seller-panel, or production persistence adapter.
 */
export class LabCommerceWorkspace {
  readonly #stores = new Map<string, {
    storeName: string;
    products: Map<string, LabProduct>;
    orders: Map<string, LabOrder>;
    events: string[];
  }>();

  createStore(tenantId: string, storeName: string): void {
    this.#assertId(tenantId, "Tenant");
    if (typeof storeName !== "string" || !storeName.trim() || storeName.length > 100) {
      throw new TypeError("Lab store name is invalid.");
    }
    if (this.#stores.has(tenantId)) throw new Error("Lab store already exists.");
    this.#stores.set(tenantId, {
      storeName: storeName.trim(),
      products: new Map(),
      orders: new Map(),
      events: ["store.created"]
    });
  }

  addProduct(tenantId: string, product: LabProduct): void {
    const store = this.#requireStore(tenantId);
    this.#assertId(product.id, "Product");
    if (typeof product.title !== "string" || !product.title.trim() || product.title.length > 160 ||
        !Number.isSafeInteger(product.priceMinor) || product.priceMinor < 1 ||
        !Number.isSafeInteger(product.stock) || product.stock < 0) {
      throw new TypeError("Lab product is invalid.");
    }
    if (store.products.has(product.id)) throw new Error("Lab product already exists.");
    store.products.set(product.id, Object.freeze({ ...product, title: product.title.trim() }));
    store.events.push("product.created");
  }

  createOrder(tenantId: string, order: Omit<LabOrder, "status">): LabOrder {
    const store = this.#requireStore(tenantId);
    this.#assertId(order.id, "Order");
    this.#assertId(order.productId, "Product");
    if (!Number.isSafeInteger(order.quantity) || order.quantity < 1) {
      throw new TypeError("Lab order quantity is invalid.");
    }
    if (store.orders.has(order.id)) throw new Error("Lab order already exists.");
    const product = store.products.get(order.productId);
    if (!product) throw new Error("Lab product was not found in this tenant.");
    if (product.stock < order.quantity) throw new Error("Lab stock is insufficient.");
    store.products.set(product.id, Object.freeze({ ...product, stock: product.stock - order.quantity }));
    const created = Object.freeze({ ...order, status: "created" as const });
    store.orders.set(order.id, created);
    store.events.push("order.created");
    return created;
  }

  transitionOrder(tenantId: string, orderId: string, next: LabOrderStatus): LabOrder {
    const store = this.#requireStore(tenantId);
    this.#assertId(orderId, "Order");
    const current = store.orders.get(orderId);
    if (!current) throw new Error("Lab order was not found in this tenant.");
    const allowed: Readonly<Record<LabOrderStatus, readonly LabOrderStatus[]>> = {
      created: ["accepted", "cancelled"],
      accepted: ["fulfilled", "cancelled"],
      fulfilled: [],
      cancelled: []
    };
    if (!allowed[current.status].includes(next)) {
      throw new Error("Lab order transition is not permitted.");
    }
    const updated = Object.freeze({ ...current, status: next });
    store.orders.set(orderId, updated);
    if (next === "cancelled") {
      const product = store.products.get(current.productId);
      if (product) store.products.set(product.id, Object.freeze({
        ...product,
        stock: product.stock + current.quantity
      }));
    }
    store.events.push(`order.${next}`);
    return updated;
  }

  snapshot(tenantId: string): LabStoreSnapshot | null {
    const store = this.#stores.get(tenantId);
    if (!store) return null;
    return Object.freeze({
      tenantId,
      storeName: store.storeName,
      products: Object.freeze([...store.products.values()].map((item) => Object.freeze({ ...item }))),
      orders: Object.freeze([...store.orders.values()].map((item) => Object.freeze({ ...item }))),
      events: Object.freeze([...store.events])
    });
  }

  reset(): void {
    this.#stores.clear();
  }

  #requireStore(tenantId: string) {
    this.#assertId(tenantId, "Tenant");
    const store = this.#stores.get(tenantId);
    if (!store) throw new Error("Lab store was not found in this tenant.");
    return store;
  }

  #assertId(value: string, label: string): void {
    if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u.test(value)) {
      throw new TypeError(`Lab ${label.toLowerCase()} identifier is invalid.`);
    }
  }
}
