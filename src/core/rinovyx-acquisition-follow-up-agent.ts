export type RinovyxAcquisitionSource = "manual" | "instagram" | "website" | "referral" | "other" | "unknown";

export interface RinovyxAcquisitionFollowUpContext {
  readonly customerName: string;
  readonly recordType: "lead" | "customer";
  readonly source: RinovyxAcquisitionSource;
  readonly createdAt: string;
  readonly now: string;
  readonly openFollowUpCount: number;
  readonly lastCompletedFollowUpAt: string | null;
  readonly hasOrder: boolean;
}

export interface RinovyxAcquisitionFollowUpPlan {
  readonly agent: "RINOVYX Smart Marketing Agent";
  readonly capability: "recovery";
  readonly version: "0.1.0";
  readonly mode: "local_rules_no_external_ai";
  readonly customerName: string;
  readonly priority: "high" | "normal" | "low";
  readonly reason: string;
  readonly recommendedAction: string;
  readonly suggestedTaskTitle: string;
  readonly suggestedDueAt: string;
  readonly sellerApprovalRequired: true;
  readonly taskCreated: false;
  readonly messageSent: false;
  readonly safetyNotes: readonly string[];
}

const SOURCES = new Set<RinovyxAcquisitionSource>(["manual", "instagram", "website", "referral", "other", "unknown"]);
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function validInstant(value: string): number {
  const match = /^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})(?:\\.(\\d{1,3}))?(Z|([+-])(\\d{2}):(\\d{2}))$/u.exec(value);
  if (!match) {
    throw new TypeError("Acquisition timestamps must be offset-aware ISO date-times.");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const offsetHour = match[10] === undefined ? 0 : Number(match[10]);
  const offsetMinute = match[11] === undefined ? 0 : Number(match[11]);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || month < 1 || month > 12 ||
      day < 1 || day > (daysInMonth[month - 1] ?? 0) ||
      hour > 23 || minute > 59 || second > 59 ||
      offsetHour > 23 || offsetMinute > 59) {
    throw new TypeError("Acquisition timestamps must be real calendar date-times.");
  }
  return parsed;
}
/** Deterministic next-best-action suggestion. It never creates a task or contacts a customer. */
export function createRinovyxAcquisitionFollowUpPlan(
  context: RinovyxAcquisitionFollowUpContext
): RinovyxAcquisitionFollowUpPlan {
  const name = context.customerName.trim();
  if (!name || name.length > 160 || CONTROL.test(name) ||
      !SOURCES.has(context.source) ||
      !Number.isInteger(context.openFollowUpCount) || context.openFollowUpCount < 0 || context.openFollowUpCount > 100) {
    throw new TypeError("Acquisition follow-up context is invalid.");
  }
  const createdAt = validInstant(context.createdAt);
  const now = validInstant(context.now);
  const lastCompleted = context.lastCompletedFollowUpAt === null ? null : validInstant(context.lastCompletedFollowUpAt);
  if (createdAt > now || (lastCompleted !== null && (lastCompleted > now || lastCompleted < createdAt))) {
    throw new RangeError("Acquisition follow-up timestamps are inconsistent.");
  }
  const ageHours = Math.floor((now - createdAt) / 3_600_000);
  const sinceLastTouchHours = Math.floor((now - (lastCompleted ?? createdAt)) / 3_600_000);

  let priority: RinovyxAcquisitionFollowUpPlan["priority"] = "normal";
  let reason = "سرنخ نیازمند پیگیری متناسب با زمان ثبت و وضعیت فعلی است.";
  let recommendedAction = "اطلاعات نیاز مشتری و تناسب محصول را بررسی و در صورت نیاز تماس انسانی برنامه‌ریزی کنید.";
  let dueInHours = 24;

  if (context.hasOrder) {
    priority = "low";
    reason = "برای این مخاطب سفارش ثبت شده؛ پیگیری باید بر تجربه پس از خرید متمرکز باشد.";
    recommendedAction = "وضعیت تحویل و رضایت مشتری را بررسی کنید؛ از درخواست بازخورد بدون رضایت قبلی خودداری شود.";
    dueInHours = 48;
  } else if (context.openFollowUpCount > 0) {
    priority = "low";
    reason = "برای این مخاطب از قبل پیگیری باز وجود دارد؛ از ایجاد کار تکراری جلوگیری شود.";
    recommendedAction = "پیگیری باز موجود را بررسی و همان مورد را به‌روزرسانی کنید.";
    dueInHours = 48;
  } else if (ageHours <= 24 && context.recordType === "lead") {
    priority = "high";
    reason = "سرنخ تازه ثبت شده و هنوز پیگیری بازی برای آن وجود ندارد.";
    recommendedAction = "نیاز مشتری و موجودی/قیمت فعلی محصول را بررسی و پاسخ انسانی متناسب آماده کنید.";
    dueInHours = 4;
  } else if (context.recordType === "customer" && sinceLastTouchHours >= 72) {
    priority = "high";
    reason = "مشتری ثبت‌شده بیش از ۷۲ ساعت است که پیگیری مؤثری نداشته و برای بازگشت او باید اقدام پیشنهادی بررسی شود.";
    recommendedAction = "یک پیشنهاد بازگشت متناسب و محترمانه آماده کنید؛ پیش از هر تماس یا پیام، رضایت و تأیید فروشنده را بررسی کنید.";
    dueInHours = 8;
  } else if (sinceLastTouchHours >= 72) {
    priority = "high";
    reason = "از آخرین پیگیری ثبت‌شده بیش از ۷۲ ساعت گذشته است.";
    recommendedAction = "وضعیت تصمیم مشتری را با یک پیگیری محترمانه و بدون فشار بررسی کنید.";
    dueInHours = 8;
  } else if (context.source === "instagram") {
    recommendedAction = "گفت‌وگوی ورودی اینستاگرام را در صورت وجود رضایت و دسترسی مجاز بررسی و پاسخ انسانی آماده کنید.";
  } else if (context.source === "referral") {
    recommendedAction = "منبع معرفی را در سوابق نگه دارید و تناسب نیاز مشتری با محصول را بررسی کنید.";
  }

  const suggestedDueAt = new Date(now + dueInHours * 3_600_000).toISOString();
  return {
    agent: "RINOVYX Smart Marketing Agent",
    capability: "recovery",
    version: "0.1.0",
    mode: "local_rules_no_external_ai",
    customerName: name,
    priority,
    reason,
    recommendedAction,
    suggestedTaskTitle: context.hasOrder
      ? "پیگیری رضایت پس از خرید"
      : context.recordType === "customer"
        ? "بازگرداندن مشتری غیرفعال"
        : "پیگیری سرنخ و نیاز مشتری",
    suggestedDueAt,
    sellerApprovalRequired: true,
    taskCreated: false,
    messageSent: false,
    safetyNotes: [
      "پیشنهاد فقط بر اساس داده‌های ثبت‌شده فروشگاه تولید شده و قصد یا رضایت مشتری را استنباط قطعی نمی‌کند.",
      "هیچ پیام، تماس، اعلان یا وظیفه‌ای خودکار ایجاد نشده است.",
      "ثبت وظیفه یا تماس با مشتری فقط با اقدام و تأیید فروشنده انجام می‌شود."
    ]
  };
}
