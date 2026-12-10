import {
  createRinovyxMarketingPlan,
  type RinovyxMarketingProductContext
} from "./rinovyx-marketing-agent.js";
import {
  createRinovyxSalesReplySuggestion,
  type RinovyxSalesReplyContext
} from "./rinovyx-sales-assistant.js";
import {
  createRinovyxAcquisitionFollowUpPlan,
  type RinovyxAcquisitionFollowUpContext
} from "./rinovyx-acquisition-follow-up-agent.js";

export type RinovyxLocalAgentRequest =
  | { readonly agent: "marketing"; readonly context: RinovyxMarketingProductContext }
  | { readonly agent: "sales"; readonly context: RinovyxSalesReplyContext }
  | { readonly agent: "acquisition_follow_up"; readonly context: RinovyxAcquisitionFollowUpContext }
  | {
      readonly agent: "analytics";
      readonly metrics: {
        readonly leads: string;
        readonly customers: string;
        readonly orders: string;
        readonly revenueMinorUnits: string;
        readonly currencyCode: string;
      };
    };

export type RinovyxAnalyticsResult = {
  readonly agent: "RINOVYX Analytics Agent";
  readonly version: "0.1.0";
  readonly mode: "local_rules_no_external_ai";
  readonly metrics: {
    readonly leads: string;
    readonly customers: string;
    readonly orders: string;
    readonly revenueMinorUnits: string;
    readonly currencyCode: string;
    readonly leadToCustomerBasisPoints: number | null;
    readonly customerToOrderBasisPoints: number | null;
    readonly averageOrderValueMinorUnits: string | null;
  };
  readonly findings: readonly string[];
  readonly safetyNotes: readonly string[];
};

export type RinovyxLocalAgentResult =
  | ReturnType<typeof createRinovyxMarketingPlan>
  | ReturnType<typeof createRinovyxSalesReplySuggestion>
  | ReturnType<typeof createRinovyxAcquisitionFollowUpPlan>
  | RinovyxAnalyticsResult;

const COUNT = /^(0|[1-9][0-9]{0,17})$/u;
const MONEY = /^(0|[1-9][0-9]{0,23})$/u;
const CURRENCY = /^[A-Z]{3}$/u;

function basisPoints(numerator: bigint, denominator: bigint): number | null {
  if (denominator === 0n) return null;
  return Number((numerator * 10_000n) / denominator);
}

function analytics(metrics: Extract<RinovyxLocalAgentRequest, { agent: "analytics" }>["metrics"]): RinovyxAnalyticsResult {
  if (!COUNT.test(metrics.leads) || !COUNT.test(metrics.customers) ||
      !COUNT.test(metrics.orders) || !MONEY.test(metrics.revenueMinorUnits) ||
      !CURRENCY.test(metrics.currencyCode)) {
    throw new TypeError("Analytics metrics are invalid.");
  }
  const leads = BigInt(metrics.leads);
  const customers = BigInt(metrics.customers);
  const orders = BigInt(metrics.orders);
  const revenue = BigInt(metrics.revenueMinorUnits);
  if (customers > leads) throw new RangeError("Customers cannot exceed attributed leads.");
  const findings: string[] = [];
  if (leads === 0n) findings.push("برای ارزیابی جذب مشتری، هنوز سرنخ منتسب ثبت نشده است.");
  else if (customers === 0n) findings.push("سرنخ ثبت شده اما مشتری منتسب ثبت نشده؛ کیفیت سرنخ و پیگیری بررسی شود.");
  if (customers > 0n && orders === 0n) findings.push("مشتری ثبت شده اما سفارشی ثبت نشده؛ مسیر تبدیل و پیشنهاد فروش بررسی شود.");
  if (orders > 0n && revenue === 0n) findings.push("سفارش ثبت شده اما مبلغ فروش صفر است؛ داده مالی سفارش‌ها بررسی شود.");
  if (findings.length === 0) findings.push("داده‌های ورودی برای محاسبه اولیه قیف فروش معتبرند؛ نتیجه به همین داده‌های ثبت‌شده محدود است.");
  return {
    agent: "RINOVYX Analytics Agent",
    version: "0.1.0",
    mode: "local_rules_no_external_ai",
    metrics: {
      ...metrics,
      leadToCustomerBasisPoints: basisPoints(customers, leads),
      customerToOrderBasisPoints: basisPoints(orders, customers),
      averageOrderValueMinorUnits: orders === 0n ? null : (revenue / orders).toString()
    },
    findings,
    safetyNotes: [
      "تحلیل فقط بر اساس اعداد ورودی انجام شده و صحت منبع داده را مستقلاً تأیید نمی‌کند.",
      "نرخ‌ها به‌صورت basis points گزارش می‌شوند؛ 10000 برابر 100 درصد است.",
      "هیچ تغییر مالی، پیام‌رسانی، تبلیغ یا اقدام خودکاری اجرا نشده است."
    ]
  };
}

/**
 * RINOVYX V0.1 local-first dispatcher.
 * Routes only typed, deterministic tasks to the existing domain agents.
 * It has no model provider, network client, external side effects, or store-wide authority.
 */
export class RinovyxLocalAgentOrchestrator {
  run(request: Extract<RinovyxLocalAgentRequest, { agent: "marketing" }>): ReturnType<typeof createRinovyxMarketingPlan>;
  run(request: Extract<RinovyxLocalAgentRequest, { agent: "sales" }>): ReturnType<typeof createRinovyxSalesReplySuggestion>;
  run(request: Extract<RinovyxLocalAgentRequest, { agent: "acquisition_follow_up" }>): ReturnType<typeof createRinovyxAcquisitionFollowUpPlan>;
  run(request: Extract<RinovyxLocalAgentRequest, { agent: "analytics" }>): RinovyxAnalyticsResult;
  run(request: RinovyxLocalAgentRequest): RinovyxLocalAgentResult;
  run(request: RinovyxLocalAgentRequest): RinovyxLocalAgentResult {
    if (!request || typeof request !== "object") throw new TypeError("Agent request is required.");
    switch (request.agent) {
      case "marketing":
        return createRinovyxMarketingPlan(request.context);
      case "sales":
        return createRinovyxSalesReplySuggestion(request.context);
      case "acquisition_follow_up":
        return createRinovyxAcquisitionFollowUpPlan(request.context);
      case "analytics":
        return analytics(request.metrics);
      default:
        throw new TypeError("Unsupported RINOVYX agent.");
    }
  }
}
