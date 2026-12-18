import type { CoreModule } from "./contracts.js";

export interface RinovyxAnalyticsMetrics {
  readonly leads: string;
  readonly customers: string;
  readonly orders: string;
  readonly revenueMinorUnits: string;
  readonly currencyCode: string;
}

export interface RinovyxAnalyticsSummary {
  readonly agent: "RINOVYX Smart Marketing Agent";
  readonly capability: "analysis";
  readonly version: "0.1.0";
  readonly mode: "local_rules_no_external_ai";
  readonly metrics: RinovyxAnalyticsMetrics & {
    readonly leadToCustomerBasisPoints: number | null;
    readonly customerToOrderBasisPoints: number | null;
    readonly averageOrderValueMinorUnits: string | null;
  };
  readonly findings: readonly string[];
  readonly safetyNotes: readonly string[];
}

export interface RinovyxMarketingAnalyticsCapabilityPort {
  analyze(metrics: RinovyxAnalyticsMetrics): RinovyxAnalyticsSummary;
}

export class RinovyxMarketingAnalyticsCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX marketing analytics capability is not running.");
    this.name = "RinovyxMarketingAnalyticsCapabilityUnavailableError";
  }
}

function buildSummary(metrics: RinovyxAnalyticsMetrics): RinovyxAnalyticsSummary {
  const count = /^(0|[1-9][0-9]{0,17})$/u;
  const money = /^(0|[1-9][0-9]{0,23})$/u;
  const currency = /^[A-Z]{3}$/u;
  if (!count.test(metrics.leads) || !count.test(metrics.customers) ||
      !count.test(metrics.orders) || !money.test(metrics.revenueMinorUnits) ||
      !currency.test(metrics.currencyCode)) {
    throw new TypeError("Analytics metrics are invalid.");
  }
  const leads = BigInt(metrics.leads);
  const customers = BigInt(metrics.customers);
  const orders = BigInt(metrics.orders);
  const revenue = BigInt(metrics.revenueMinorUnits);
  if (customers > leads) throw new RangeError("Customers cannot exceed attributed leads.");
  const ratio = (numerator: bigint, denominator: bigint): number | null =>
    denominator === 0n ? null : Number((numerator * 10_000n) / denominator);
  const findings: string[] = [];
  if (leads === 0n) findings.push("برای ارزیابی جذب مشتری، هنوز سرنخ منتسب ثبت نشده است.");
  else if (customers === 0n) findings.push("سرنخ ثبت شده اما مشتری منتسب ثبت نشده؛ کیفیت سرنخ و پیگیری بررسی شود.");
  if (customers > 0n && orders === 0n) findings.push("مشتری ثبت شده اما سفارشی ثبت نشده؛ مسیر تبدیل و پیشنهاد فروش بررسی شود.");
  if (orders > 0n && revenue === 0n) findings.push("سفارش ثبت شده اما مبلغ فروش صفر است؛ داده مالی سفارش‌ها بررسی شود.");
  if (findings.length === 0) findings.push("داده‌های ورودی برای محاسبه اولیه قیف فروش معتبرند؛ نتیجه به همین داده‌های ثبت‌شده محدود است.");
  return {
    agent: "RINOVYX Smart Marketing Agent",
    capability: "analysis",
    version: "0.1.0",
    mode: "local_rules_no_external_ai",
    metrics: {
      ...metrics,
      leadToCustomerBasisPoints: ratio(customers, leads),
      customerToOrderBasisPoints: ratio(orders, customers),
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

/** Core-lifecycle-owned deterministic analytics. The host supplies only tenant-authorized aggregates. */
export function createRinovyxMarketingAnalyticsCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxMarketingAnalyticsCapabilityPort;
} {
  let active = false;
  const port: RinovyxMarketingAnalyticsCapabilityPort = Object.freeze({
    analyze(metrics: RinovyxAnalyticsMetrics): RinovyxAnalyticsSummary {
      if (!active) throw new RinovyxMarketingAnalyticsCapabilityUnavailableError();
      return buildSummary(metrics);
    }
  });
  const module: CoreModule = Object.freeze({
    id: "rinovyx-marketing-analytics",
    version: "1.0.0",
    dependencies: ["rinovyx-marketing-growth"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
