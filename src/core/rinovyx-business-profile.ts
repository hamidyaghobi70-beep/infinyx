/**
 * Versioned, declarative vertical packs for the shared RINOVYX growth engine.
 *
 * Packs define evidence vocabulary and strategy constraints only. They never
 * grant permissions, change tenant boundaries, or authorize external actions.
 */
export const RINOVYX_VERTICAL_PACK_VERSION = "1.0.0" as const;

export type RinovyxVerticalId =
  | "apparel"
  | "jewelry_accessories"
  | "food"
  | "beauty_personal_care"
  | "home_kitchen"
  | "electronics_tools"
  | "books_stationery"
  | "toys_children"
  | "general";

export interface RinovyxVerticalPack {
  readonly id: RinovyxVerticalId;
  readonly version: typeof RINOVYX_VERTICAL_PACK_VERSION;
  readonly label: string;
  readonly match: RegExp;
  readonly messageFocus: string;
  readonly requiredEvidence: readonly string[];
  readonly prohibitedInferences: readonly string[];
}

const PACKS = Object.freeze([
  { id: "apparel", version: RINOVYX_VERTICAL_PACK_VERSION, label: "پوشاک، کیف و کفش", match: /پوشاک|لباس|کیف|کفش|apparel|clothing|fashion|bags|shoes/u, messageFocus: "مشخصات قابل‌اندازه‌گیری و تناسب محصول", requiredEvidence: ["جنس", "اندازه یا سایز", "رنگ یا مدل"], prohibitedInferences: ["تناسب قطعی برای همه افراد", "کیفیت یا دوام اثبات‌نشده"] },
  { id: "jewelry_accessories", version: RINOVYX_VERTICAL_PACK_VERSION, label: "زیورآلات و اکسسوری", match: /زیور|جواهر|اکسسوری|jewelry|jewellery|accessories/u, messageFocus: "جنس و جزئیات ساخت قابل‌اثبات", requiredEvidence: ["جنس", "ابعاد یا وزن", "روش نگهداری"], prohibitedInferences: ["عیار یا اصالت اثبات‌نشده", "ارزش سرمایه‌گذاری"] },
  { id: "food", version: RINOVYX_VERTICAL_PACK_VERSION, label: "مواد غذایی و خوراکی", match: /غذا|خوراک|مواد غذایی|شیرینی|نان|food|grocery|bakery/u, messageFocus: "ترکیبات و شرایط نگهداری", requiredEvidence: ["ترکیبات", "وزن یا حجم", "تاریخ و شرایط نگهداری"], prohibitedInferences: ["سلامت‌بخشی یا اثر درمانی", "ایمنی یا ماندگاری اثبات‌نشده"] },
  { id: "beauty_personal_care", version: RINOVYX_VERTICAL_PACK_VERSION, label: "آرایشی و مراقبت شخصی", match: /آرایشی|بهداشتی|مراقبت|beauty|cosmetic|personal.?care/u, messageFocus: "ترکیبات و دستور مصرف ثبت‌شده", requiredEvidence: ["ترکیبات", "حجم", "روش مصرف و هشدارهای سازنده"], prohibitedInferences: ["درمان بیماری", "نتیجه تضمینی یا اثربخشی قطعی"] },
  { id: "home_kitchen", version: RINOVYX_VERTICAL_PACK_VERSION, label: "خانه و آشپزخانه", match: /خانه|آشپزخانه|دکور|مبلمان|home|kitchen|decor|furniture/u, messageFocus: "ابعاد، متریال و اقلام همراه", requiredEvidence: ["جنس", "ابعاد یا ظرفیت", "اقلام همراه"], prohibitedInferences: ["سازگاری یا ظرفیت اثبات‌نشده"] },
  { id: "electronics_tools", version: RINOVYX_VERTICAL_PACK_VERSION, label: "الکترونیک، ابزار و قطعات", match: /الکترونیک|موبایل|کامپیوتر|ابزار|قطعات|electronics|mobile|computer|tools|parts/u, messageFocus: "مشخصات فنی و سازگاری", requiredEvidence: ["مدل دقیق", "مشخصات فنی", "سازگاری"], prohibitedInferences: ["سازگاری تضمین‌نشده", "عملکرد فنی اثبات‌نشده"] },
  { id: "books_stationery", version: RINOVYX_VERTICAL_PACK_VERSION, label: "کتاب و نوشت‌افزار", match: /کتاب|نوشت|books|stationery|bookstore/u, messageFocus: "مشخصات نسخه و محتوا", requiredEvidence: ["نویسنده یا ناشر", "نسخه یا زبان", "تعداد صفحات یا برگ"], prohibitedInferences: ["محتوای کتاب که بررسی نشده", "اعتبار علمی اثبات‌نشده"] },
  { id: "toys_children", version: RINOVYX_VERTICAL_PACK_VERSION, label: "اسباب‌بازی و محصولات کودک", match: /اسباب.?بازی|محصولات کودک|کودک|toys|children|kids/u, messageFocus: "تناسب محصول با نیاز و مشخصات قابل‌بررسی", requiredEvidence: ["رده سنی اعلام‌شده", "جنس", "اجزای همراه", "ابعاد یا تعداد قطعات"], prohibitedInferences: ["ایمنی محصول", "تناسب سنی مستقل از اعلام سازنده"] }
].map(pack => Object.freeze({ ...pack, requiredEvidence: Object.freeze([...pack.requiredEvidence]), prohibitedInferences: Object.freeze([...pack.prohibitedInferences]) }))) as readonly RinovyxVerticalPack[];

const GENERAL_PACK: RinovyxVerticalPack = Object.freeze({
  id: "general",
  version: RINOVYX_VERTICAL_PACK_VERSION,
  label: "دسته عمومی / نامشخص",
  match: /$a/u,
  messageFocus: "هویت کسب‌وکار و مشخصات مستند پیشنهاد",
  requiredEvidence: Object.freeze(["نوع محصول یا خدمت", "مشخصه اصلی قابل‌اثبات", "شرایط ارائه یا استفاده"]),
  prohibitedInferences: Object.freeze(["هرگونه ادعای تخصصی بدون شواهد دسته‌محور"])
});

/** Resolve only from an explicit seller/platform category label; never infer a vertical from product prose. */
export function resolveRinovyxVerticalPack(category: string | null | undefined): RinovyxVerticalPack {
  if (typeof category !== "string" || !category.trim()) return GENERAL_PACK;
  const normalized = category.normalize("NFKC").replace(/[يى]/gu, "ی").replace(/ك/gu, "ک").trim().toLocaleLowerCase("fa-IR");
  return PACKS.find(pack => pack.match.test(normalized)) ?? GENERAL_PACK;
}

export function isKnownRinovyxVertical(pack: RinovyxVerticalPack): boolean {
  return pack.id !== "general";
}
