import { describe, expect, it } from "vitest";
import {
  calculateDeterministicOrderFinancials,
  type DeterministicOrderCalculationInput,
  type PayableComponentInput
} from "../src/domain/rinovyx-order-financial-calculation.js";
import { buildTrustedOrderCalculationInput, calculateTrustedDraftOrder } from "../src/domain/rinovyx-order-financial-input-adapter.js";
import { mapOrderFinancialEvidenceToCalculationContext } from "../src/domain/rinovyx-order-financial-evidence-mapper.js";
import type { OrderFinancialEvidenceMappingInput } from "../src/domain/rinovyx-order-financial-evidence-mapper.js";
import { calculateDraftOrderFromEvidence } from "../src/domain/rinovyx-order-financial-evidence-orchestrator.js";
import type { OrderFinancialEvidenceRepository, OrderFinancialPolicyVersionProvider } from "../src/domain/rinovyx-order-financial-evidence-ports.js";
import { createTestPrincipal } from "./security/test-principal.js";
import { withTenantTransaction, type TenantSqlClient, type TenantSqlPool, type TenantTransaction } from "../src/persistence/tenant-transaction.js";

const component = (kind: PayableComponentInput["kind"], overrides: Partial<PayableComponentInput> = {}): PayableComponentInput => ({
  componentId: `component-${kind}`,
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  kind,
  state: "KNOWN_ZERO",
  amountMinorUnits: "0",
  payable: true,
  evidenceRef: `evidence-${kind}`,
  policyVersion: "policy-v1",
  ...overrides
});

const base = (overrides: Partial<DeterministicOrderCalculationInput> = {}): DeterministicOrderCalculationInput => ({
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  calculationVersion: "calc-v1",
  discountStackingPolicyVersion: "discount-v1",
  discountAllocationAlgorithm: "largest-remainder-item-id-v1",
  lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "10000", quantity: 1 }],
  discounts: [],
  components: [component("tax"), component("shipping"), component("other")],
  ...overrides
});

describe("RINOVYX OFG-02 deterministic calculation — CALC-001..036", () => {
  it("CALC-001: calculates a single line with explicit zero charges", () => {
    const result = calculateDeterministicOrderFinancials(base());
    expect(result.netMerchandiseMinorUnits).toBe("10000");
    expect(result.customerPayableMinorUnits).toBe("10000");
  });

  it("CALC-002: allocates a fixed discount across two lines", () => {
    const result = calculateDeterministicOrderFinancials(base({
      lines: [
        { orderItemId: "item-a", unitPriceMinorUnits: "6000", quantity: 1 },
        { orderItemId: "item-b", unitPriceMinorUnits: "4000", quantity: 1 }
      ],
      discounts: [{ discountId: "discount-a", amountMinorUnits: "1000", stackingOrder: 1, policyVersion: "discount-policy-v1" }]
    }));
    expect(result.merchandiseDiscountMinorUnits).toBe("1000");
    expect(result.netMerchandiseMinorUnits).toBe("9000");
    expect(result.discountAllocations[0]?.allocations.reduce((n, x) => n + BigInt(x.amountMinorUnits), 0n)).toBe(1000n);
  });

  it("CALC-003: resolves equal remainders by stable item ID", () => {
    const result = calculateDeterministicOrderFinancials(base({
      lines: ["item-c", "item-a", "item-b"].map(orderItemId => ({ orderItemId, unitPriceMinorUnits: "1", quantity: 1 })),
      discounts: [{ discountId: "discount-a", amountMinorUnits: "2", stackingOrder: 1, policyVersion: "discount-policy-v1" }]
    }));
    expect(result.lineAllocations.filter(x => x.discountMinorUnits === "1").map(x => x.orderItemId)).toEqual(["item-a", "item-b"]);
  });

  it("CALC-004: permits a fully discounted order", () => {
    const result = calculateDeterministicOrderFinancials(base({
      discounts: [{ discountId: "discount-a", amountMinorUnits: "10000", stackingOrder: 1, policyVersion: "discount-policy-v1" }]
    }));
    expect(result.netMerchandiseMinorUnits).toBe("0");
    expect(result.customerPayableMinorUnits).toBe("0");
  });

  it("CALC-005: rejects a discount larger than merchandise", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      discounts: [{ discountId: "discount-a", amountMinorUnits: "10001", stackingOrder: 1, policyVersion: "discount-policy-v1" }]
    }))).toThrow();
  });

  it("CALC-006: accepts a zero-price line with no discount", () => {
    expect(calculateDeterministicOrderFinancials(base({
      lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "0", quantity: 1 }]
    })).netMerchandiseMinorUnits).toBe("0");
  });

  it("CALC-007: rejects a positive discount against zero eligible merchandise", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "0", quantity: 1 }],
      discounts: [{ discountId: "discount-a", amountMinorUnits: "1", stackingOrder: 1, policyVersion: "discount-policy-v1" }]
    }))).toThrow();
  });

  it("CALC-008: adds payable tax, shipping and other charges separately", () => {
    const result = calculateDeterministicOrderFinancials(base({
      lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "9000", quantity: 1 }],
      components: [
        component("tax", { amountMinorUnits: "500", state: "KNOWN_NONZERO" }),
        component("shipping", { amountMinorUnits: "300", state: "KNOWN_NONZERO" }),
        component("other", { amountMinorUnits: "200", state: "KNOWN_NONZERO" })
      ]
    }));
    expect(result.customerPayableMinorUnits).toBe("10000");
    expect(result.netMerchandiseMinorUnits).toBe("9000");
  });

  it("CALC-009: excludes an explicitly non-payable component", () => {
    const result = calculateDeterministicOrderFinancials(base({
      components: [component("tax"), component("shipping"), component("other", { state: "KNOWN_NONZERO", amountMinorUnits: "500", payable: false })]
    }));
    expect(result.payableOtherChargesMinorUnits).toBe("0");
  });

  it("CALC-010: blocks UNKNOWN component evidence", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      components: [component("tax", { state: "UNKNOWN", amountMinorUnits: undefined, evidenceRef: undefined, policyVersion: undefined }), component("shipping"), component("other")]
    }))).toThrow(/unknown/i);
  });

  it("CALC-011: accepts KNOWN_ZERO only with evidence", () => {
    expect(calculateDeterministicOrderFinancials(base()).payableTaxMinorUnits).toBe("0");
    expect(() => calculateDeterministicOrderFinancials(base({
      components: [component("tax", { evidenceRef: undefined }), component("shipping"), component("other")]
    }))).toThrow();
  });

  it("CALC-012: accepts NOT_APPLICABLE with a non-payable policy-backed evidence record", () => {
    const result = calculateDeterministicOrderFinancials(base({
      components: [
        component("tax", { state: "NOT_APPLICABLE", amountMinorUnits: undefined, payable: false }),
        component("shipping"), component("other")
      ]
    }));
    expect(result.payableTaxMinorUnits).toBe("0");
  });

  it("CALC-013: blocks CONFLICTED component evidence", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      components: [component("tax", { state: "CONFLICTED", amountMinorUnits: undefined }), component("shipping"), component("other")]
    }))).toThrow(/conflicted/i);
  });

  it("CALC-014: rejects a component currency mismatch", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      components: [component("tax", { currencyCode: "USD" }), component("shipping"), component("other")]
    }))).toThrow();
  });

  it("CALC-015: rejects a component exponent mismatch", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      components: [component("tax", { currencyMinorUnitExponent: 2 }), component("shipping"), component("other")]
    }))).toThrow();
  });

  it("CALC-016: performs fixed-discount allocation in exact minor units", () => {
    const result = calculateDeterministicOrderFinancials(base({
      lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "7", quantity: 1 }, { orderItemId: "item-b", unitPriceMinorUnits: "3", quantity: 1 }],
      discounts: [{ discountId: "discount-a", amountMinorUnits: "3", stackingOrder: 1, policyVersion: "discount-policy-v1" }]
    }));
    expect(result.merchandiseDiscountMinorUnits).toBe("3");
    expect(result.lineAllocations.reduce((n, x) => n + BigInt(x.discountMinorUnits), 0n)).toBe(3n);
  });

  it("CALC-017: rejects fractional minor-unit discount input rather than rounding implicitly", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      discounts: [{ discountId: "discount-a", amountMinorUnits: "1.5", stackingOrder: 1, policyVersion: "discount-policy-v1" }]
    }))).toThrow();
  });

  it("CALC-018: replays identical inputs deterministically", () => {
    const input = base({ discounts: [{ discountId: "discount-a", amountMinorUnits: "333", stackingOrder: 1, policyVersion: "discount-policy-v1" }] });
    expect(JSON.stringify(calculateDeterministicOrderFinancials(input))).toBe(JSON.stringify(calculateDeterministicOrderFinancials(input)));
  });

  it("CALC-019: preserves calculation and policy versions in output", () => {
    const result = calculateDeterministicOrderFinancials(base({ calculationVersion: "calc-v2", discountStackingPolicyVersion: "discount-v2" }));
    expect(result.calculationVersion).toBe("calc-v2");
    expect(result.discountStackingPolicyVersion).toBe("discount-v2");
  });

  it("CALC-020: rejects multiplication and aggregate overflow", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "999999999999999999", quantity: 2 }]
    }))).toThrow();
  });

  it("CALC-021: rejects a missing explicit tax state", () => {
    expect(() => calculateDeterministicOrderFinancials(base({ components: [component("shipping"), component("other")] }))).toThrow();
  });

  it("CALC-022: rejects a missing explicit shipping state", () => {
    expect(() => calculateDeterministicOrderFinancials(base({ components: [component("tax"), component("other")] }))).toThrow();
  });

  it("CALC-023: rejects a missing explicit other-charge state", () => {
    expect(() => calculateDeterministicOrderFinancials(base({ components: [component("tax"), component("shipping")] }))).toThrow();
  });

  it("CALC-024: rejects duplicate order-item identity", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "1", quantity: 1 }, { orderItemId: "item-a", unitPriceMinorUnits: "2", quantity: 1 }]
    }))).toThrow();
  });

  it("CALC-025: rejects duplicate discount identity", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      discounts: [
        { discountId: "discount-a", amountMinorUnits: "1", stackingOrder: 1, policyVersion: "discount-policy-v1" },
        { discountId: "discount-a", amountMinorUnits: "1", stackingOrder: 2, policyVersion: "discount-policy-v1" }
      ]
    }))).toThrow();
  });

  it("CALC-026: rejects duplicate discount stacking positions", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      discounts: [
        { discountId: "discount-a", amountMinorUnits: "1", stackingOrder: 1, policyVersion: "discount-policy-v1" },
        { discountId: "discount-b", amountMinorUnits: "1", stackingOrder: 1, policyVersion: "discount-policy-v1" }
      ]
    }))).toThrow();
  });

  it("CALC-027: rejects discounts referencing unknown item IDs", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      discounts: [{ discountId: "discount-a", amountMinorUnits: "1", stackingOrder: 1, eligibleOrderItemIds: ["missing-item"], policyVersion: "discount-policy-v1" }]
    }))).toThrow();
  });

  it("CALC-028: allocates no discount to an ineligible line", () => {
    const result = calculateDeterministicOrderFinancials(base({
      lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "100", quantity: 1 }, { orderItemId: "item-b", unitPriceMinorUnits: "100", quantity: 1 }],
      discounts: [{ discountId: "discount-a", amountMinorUnits: "20", stackingOrder: 1, eligibleOrderItemIds: ["item-a"], policyVersion: "discount-policy-v1" }]
    }));
    expect(result.lineAllocations.find(x => x.orderItemId === "item-b")?.discountMinorUnits).toBe("0");
  });

  it("CALC-029: applies explicitly ordered stacked discounts sequentially", () => {
    const result = calculateDeterministicOrderFinancials(base({
      lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "100", quantity: 1 }],
      discounts: [
        { discountId: "discount-first", amountMinorUnits: "20", stackingOrder: 1, policyVersion: "discount-policy-v1" },
        { discountId: "discount-second", amountMinorUnits: "10", stackingOrder: 2, policyVersion: "discount-policy-v1" }
      ]
    }));
    expect(result.netMerchandiseMinorUnits).toBe("70");
  });

  it("CALC-030: rejects a discount exceeding its eligible subset", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      lines: [{ orderItemId: "item-a", unitPriceMinorUnits: "10", quantity: 1 }, { orderItemId: "item-b", unitPriceMinorUnits: "90", quantity: 1 }],
      discounts: [{ discountId: "discount-a", amountMinorUnits: "11", stackingOrder: 1, eligibleOrderItemIds: ["item-a"], policyVersion: "discount-policy-v1" }]
    }))).toThrow();
  });

  it("CALC-031: does not infer toman/IRR conversion", () => {
    expect(() => calculateDeterministicOrderFinancials(base({ currencyCode: "TOMAN" }))).toThrow();
  });

  it("CALC-032: keeps explicitly declared currency denomination unchanged", () => {
    const result = calculateDeterministicOrderFinancials(base({ currencyCode: "USD", currencyMinorUnitExponent: 2, components: [component("tax", { currencyCode: "USD", currencyMinorUnitExponent: 2 }), component("shipping", { currencyCode: "USD", currencyMinorUnitExponent: 2 }), component("other", { currencyCode: "USD", currencyMinorUnitExponent: 2 })] }));
    expect(result.currencyCode).toBe("USD");
    expect(result.customerPayableMinorUnits).toBe("10000");
  });

  it("CALC-033: rejects unsupported implicit denomination or exponent changes", () => {
    expect(() => calculateDeterministicOrderFinancials(base({
      currencyMinorUnitExponent: 0,
      components: [component("tax", { currencyMinorUnitExponent: 2 }), component("shipping"), component("other")]
    }))).toThrow();
  });

  it("CALC-034: does not mutate the caller's input while calculating", () => {
    const input = base({ lines: [{ orderItemId: "item-b", unitPriceMinorUnits: "2", quantity: 1 }, { orderItemId: "item-a", unitPriceMinorUnits: "1", quantity: 1 }] });
    const before = JSON.stringify(input);
    calculateDeterministicOrderFinancials(input);
    expect(JSON.stringify(input)).toBe(before);
  });

  it("CALC-035: adapter rejects cross-tenant persisted item evidence", () => {
    expect(() => buildTrustedOrderCalculationInput({
      order: { tenantId: "tenant-a", orderId: "order-a", status: "draft", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
      items: [{ tenantId: "tenant-b", orderId: "order-a", orderItemId: "item-a", quantity: 1, unitPriceMinorUnits: "100", currencyCode: "IRR", currencyMinorUnitExponent: 0 }],
      discounts: [], components: [], calculationVersion: "calc-v1", discountStackingPolicyVersion: "discount-v1"
    })).toThrow(/tenant|identity|currency/i);
  });

  it("CALC-036: adapter rejects cross-order component evidence", () => {
    expect(() => buildTrustedOrderCalculationInput({
      order: { tenantId: "tenant-a", orderId: "order-a", status: "draft", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
      items: [{ tenantId: "tenant-a", orderId: "order-a", orderItemId: "item-a", quantity: 1, unitPriceMinorUnits: "100", currencyCode: "IRR", currencyMinorUnitExponent: 0 }],
      discounts: [],
      components: [{ ...component("tax"), tenantId: "tenant-a", orderId: "order-b" }],
      calculationVersion: "calc-v1", discountStackingPolicyVersion: "discount-v1"
    })).toThrow(/identity|currency/i);
  });
});

describe("RINOVYX OFG-02 trusted evidence mapper — MAP-001..008", () => {
  const mappingInput = (overrides: Partial<OrderFinancialEvidenceMappingInput> = {}): OrderFinancialEvidenceMappingInput => ({
    order: { tenantId: "tenant-a", orderId: "order-a", status: "draft", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
    items: [{ tenantId: "tenant-a", orderId: "order-a", orderItemId: "item-a", quantity: 1, unitPriceMinorUnits: "10000", currencyCode: "IRR", currencyMinorUnitExponent: 0 }],
    discountEvaluation: { status: "evaluated_none", policyVersion: "discount-eval-v1", evidenceRef: "discount-eval-record-1" },
    componentEvaluation: {
      status: "complete",
      sourceVersion: "charges-source-v1",
      components: [
        { ...component("tax"), tenantId: "tenant-a", orderId: "order-a" },
        { ...component("shipping"), tenantId: "tenant-a", orderId: "order-a" },
        { ...component("other"), tenantId: "tenant-a", orderId: "order-a" }
      ]
    },
    calculationVersion: "calc-v1",
    discountStackingPolicyVersion: "discount-stack-v1",
    ...overrides
  });

  it("MAP-001: preserves a successful no-discount evaluation and its provenance", () => {
    const mapped = mapOrderFinancialEvidenceToCalculationContext(mappingInput());
    expect(mapped.calculationContext.discounts).toEqual([]);
    expect(mapped.provenance.discountEvaluationPolicyVersion).toBe("discount-eval-v1");
    expect(mapped.provenance.discountEvaluationEvidenceRef).toBe("discount-eval-record-1");
  });

  it("MAP-002: scopes evaluated discounts to the locked order tenant", () => {
    const mapped = mapOrderFinancialEvidenceToCalculationContext(mappingInput({
      discountEvaluation: {
        status: "evaluated_with_discounts",
        policyVersion: "discount-eval-v2",
        evidenceRef: "discount-eval-record-2",
        discounts: [{
          discountId: "discount-a",
          amountMinorUnits: "500",
          stackingOrder: 1,
          policyVersion: "discount-policy-v2"
        }]
      }
    }));
    expect(mapped.calculationContext.discounts[0]).toMatchObject({
      tenantId: "tenant-a",
      orderId: "order-a",
      discountId: "discount-a",
      amountMinorUnits: "500"
    });
  });

  it("MAP-003: fails closed when discount evaluation is unavailable", () => {
    expect(() => mapOrderFinancialEvidenceToCalculationContext(mappingInput({
      discountEvaluation: { status: "unavailable", reasonCode: "source_timeout" }
    }))).toThrow(/unavailable/i);
  });

  it("MAP-004: fails closed when discount evidence is conflicted", () => {
    expect(() => mapOrderFinancialEvidenceToCalculationContext(mappingInput({
      discountEvaluation: { status: "conflicted", reasonCode: "multiple_active_policies" }
    }))).toThrow(/conflicted/i);
  });

  it("MAP-005: fails closed when payable component evidence is incomplete", () => {
    expect(() => mapOrderFinancialEvidenceToCalculationContext(mappingInput({
      componentEvaluation: { status: "incomplete", reasonCode: "tax_source_missing" }
    }))).toThrow(/incomplete/i);
  });

  it("MAP-006: fails closed when payable component evidence is conflicted", () => {
    expect(() => mapOrderFinancialEvidenceToCalculationContext(mappingInput({
      componentEvaluation: { status: "conflicted", reasonCode: "shipping_source_conflict" }
    }))).toThrow(/conflicted/i);
  });

  it("MAP-007: refuses a complete envelope that omits a required component kind", () => {
    expect(() => mapOrderFinancialEvidenceToCalculationContext(mappingInput({
      componentEvaluation: {
        status: "complete",
        sourceVersion: "charges-source-v1",
        components: [
          { ...component("tax"), tenantId: "tenant-a", orderId: "order-a" },
          { ...component("other"), tenantId: "tenant-a", orderId: "order-a" }
        ]
      }
    }))).toThrow(/shipping/i);
  });

  it("MAP-008: preserves UNKNOWN component state so the calculation kernel blocks it", () => {
    const mapped = mapOrderFinancialEvidenceToCalculationContext(mappingInput({
      componentEvaluation: {
        status: "complete",
        sourceVersion: "charges-source-v1",
        components: [
          { ...component("tax", { state: "UNKNOWN", amountMinorUnits: undefined, evidenceRef: undefined, policyVersion: undefined }), tenantId: "tenant-a", orderId: "order-a" },
          { ...component("shipping"), tenantId: "tenant-a", orderId: "order-a" },
          { ...component("other"), tenantId: "tenant-a", orderId: "order-a" }
        ]
      }
    }));
    expect(() => calculateTrustedDraftOrder(mapped.calculationContext)).toThrow(/unknown/i);
  });
});

const orchestrationPrincipal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "rinovyx-ofg-02-orchestrator",
  userId: "10000000-0000-4000-8000-000000000001"
});

async function withAuthorizedOrderTransaction<Result>(
  work: (transaction: TenantTransaction) => Promise<Result>
): Promise<Result> {
  const client: TenantSqlClient = {
    async query<Row>(sql: string): Promise<{ rows: readonly Row[]; rowCount: number | null }> {
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return {
          rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          } as Row],
          rowCount: 1
        };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {}
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return withTenantTransaction(pool, orchestrationPrincipal, "tenant-a", work);
}

describe("RINOVYX OFG-02 evidence orchestration — ORCH-001..005", () => {
  const orderId = "10000000-0000-4000-8000-000000000099";
  const order = {
    tenantId: "tenant-a",
    orderId,
    status: "draft" as const,
    currencyCode: "IRR",
    currencyMinorUnitExponent: 0
  };
  const items = [{
    tenantId: "tenant-a",
    orderId,
    orderItemId: "item-a",
    quantity: 1,
    unitPriceMinorUnits: "10000",
    currencyCode: "IRR",
    currencyMinorUnitExponent: 0
  }];
  const discounts = { status: "evaluated_none" as const, policyVersion: "discount-eval-v1", evidenceRef: "discount-eval-record-1" };
  const components = {
    status: "complete" as const,
    sourceVersion: "charges-source-v1",
    components: [
      { ...component("tax"), tenantId: "tenant-a", orderId },
      { ...component("shipping"), tenantId: "tenant-a", orderId },
      { ...component("other"), tenantId: "tenant-a", orderId }
    ]
  };
  const makePorts = (
    overrides: Partial<OrderFinancialEvidenceRepository> = {},
    versionOverrides: Partial<OrderFinancialPolicyVersionProvider> = {}
  ) => {
    const calls: string[] = [];
    const seenTransactions: TenantTransaction[] = [];
    const repository: OrderFinancialEvidenceRepository = {
      async lockDraftOrder(tx, requestedOrderId) { calls.push("lock"); seenTransactions.push(tx); expect(requestedOrderId).toBe(orderId); return order; },
      async loadPersistedItems(tx) { calls.push("items"); seenTransactions.push(tx); return items; },
      async loadApprovedDiscountEvidence(tx) { calls.push("discounts"); seenTransactions.push(tx); return discounts; },
      async loadPayableComponentEvidence(tx) { calls.push("components"); seenTransactions.push(tx); return components; },
      ...overrides
    };
    const versions: OrderFinancialPolicyVersionProvider = {
      async getCalculationVersion(tx) { calls.push("calculation-version"); seenTransactions.push(tx); return "calc-v1"; },
      async getDiscountStackingPolicyVersion(tx) { calls.push("discount-version"); seenTransactions.push(tx); return "discount-stack-v1"; },
      ...versionOverrides
    };
    return { repository, versions, calls, seenTransactions };
  };

  it("ORCH-001: loads evidence sequentially on the exact same authenticated transaction", async () => {
    await withAuthorizedOrderTransaction(async transaction => {
      const ports = makePorts();
      const result = await calculateDraftOrderFromEvidence(
        transaction, orchestrationPrincipal, orderId, ports.repository, ports.versions
      );
      expect(result.calculation.customerPayableMinorUnits).toBe("10000");
      expect(ports.calls).toEqual(["lock", "items", "discounts", "components", "calculation-version", "discount-version"]);
      expect(ports.seenTransactions.length).toBe(6);
      expect(ports.seenTransactions.every(tx => tx === transaction)).toBe(true);
      expect(result.provenance.componentEvidenceSourceVersion).toBe("charges-source-v1");
    });
  });

  it("ORCH-002: stops immediately when the draft order is not found", async () => {
    await withAuthorizedOrderTransaction(async transaction => {
      const seen: TenantTransaction[] = [];
      const ports = makePorts({
        async lockDraftOrder(tx) { seen.push(tx); return null; }
      });
      await expect(calculateDraftOrderFromEvidence(
        transaction, orchestrationPrincipal, orderId, ports.repository, ports.versions
      )).rejects.toThrow(/not found/i);
      expect(seen).toEqual([transaction]);
      expect(ports.calls).toEqual([]);
    });
  });

  it("ORCH-003: rejects an order returned outside the authenticated tenant scope", async () => {
    await withAuthorizedOrderTransaction(async transaction => {
      const ports = makePorts({
        async lockDraftOrder(tx) {
          portsSeen.push(tx);
          return { ...order, tenantId: "tenant-b" };
        }
      });
      const portsSeen: TenantTransaction[] = [];
      await expect(calculateDraftOrderFromEvidence(
        transaction, orchestrationPrincipal, orderId, ports.repository, ports.versions
      )).rejects.toThrow(/scope/i);
      expect(portsSeen).toEqual([transaction]);
      expect(ports.calls).toEqual([]);
    });
  });

  it("ORCH-004: does not calculate when a discount source is unavailable", async () => {
    await withAuthorizedOrderTransaction(async transaction => {
      const ports = makePorts({
        async loadApprovedDiscountEvidence(tx) {
          ports.seenTransactions.push(tx);
          ports.calls.push("discounts");
          return { status: "unavailable", reasonCode: "source_timeout" };
        }
      });
      await expect(calculateDraftOrderFromEvidence(
        transaction, orchestrationPrincipal, orderId, ports.repository, ports.versions
      )).rejects.toThrow(/unavailable/i);
      expect(ports.calls).toEqual(["lock", "items", "discounts", "components", "calculation-version", "discount-version"]);
    });
  });

  it("ORCH-005: rejects forged transactions and invalid order selectors before calling repositories", async () => {
    const ports = makePorts();
    const forged = { query: async () => [] } as unknown as TenantTransaction;
    await expect(calculateDraftOrderFromEvidence(
      forged, orchestrationPrincipal, orderId, ports.repository, ports.versions
    )).rejects.toThrow(/transaction/i);
    expect(ports.calls).toEqual([]);
    const forgedPrincipal = { ...orchestrationPrincipal } as typeof orchestrationPrincipal;
    await withAuthorizedOrderTransaction(async transaction => {
      await expect(calculateDraftOrderFromEvidence(
        transaction, forgedPrincipal, orderId, ports.repository, ports.versions
      )).rejects.toThrow(/transaction/i);
      expect(ports.calls).toEqual([]);
      await expect(calculateDraftOrderFromEvidence(
        transaction, orchestrationPrincipal, "not-a-uuid", ports.repository, ports.versions
      )).rejects.toThrow(/transaction/i);
      expect(ports.calls).toEqual([]);
    });
  });
});
