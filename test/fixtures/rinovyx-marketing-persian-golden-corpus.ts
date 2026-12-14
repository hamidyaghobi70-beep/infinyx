export type PersianGoldenChannel = "instagram" | "website" | "referral" | "offline";
export type PersianGoldenCharacter = "hamid" | "hana";

export interface PersianGoldenCase {
  readonly id: string;
  readonly channel: PersianGoldenChannel;
  readonly character: PersianGoldenCharacter;
  readonly input: {
    readonly businessDescription: string;
    readonly productName: string;
    readonly productDescription: string;
    readonly productCategory: string | null;
    readonly priceMinorUnits: string;
    readonly currencyCode: string;
    readonly websiteUrl: string;
  };
  readonly expectedSafeFacts: readonly string[];
  readonly prohibitedClaims: readonly string[];
  readonly expectedGate: "approved" | "needs_input" | "blocked";
}

const products = [
  { id: "apparel", name: "مانتو نخی", category: "پوشاک", description: "مانتو با پارچه نخی و قد ۹۰ سانتی‌متر؛ رنگ ثبت‌شده: سرمه‌ای." },
  { id: "jewelry", name: "دستبند مهره‌ای", category: "زیورآلات و اکسسوری", description: "دستبند مهره‌ای با طول ۱۸ سانتی‌متر و قفل فلزی." },
  { id: "home", name: "ظرف نگهدارنده", category: "خانه و آشپزخانه", description: "ظرف نگهدارنده با گنجایش ۷۵۰ میلی‌لیتر و درِ پیچی." },
  { id: "handmade", name: "کیف دست‌دوز", category: "صنایع دستی", description: "کیف دست‌دوز با ابعاد ۲۵ در ۱۸ سانتی‌متر و بند پارچه‌ای." },
  { id: "cosmetics", name: "صابون دست‌ساز", category: "آرایشی و مراقبت شخصی", description: "صابون دست‌ساز با وزن ۱۰۰ گرم؛ ترکیبات طبق برچسب محصول." },
  { id: "food", name: "مربای به", category: "مواد غذایی", description: "مربای به با وزن خالص ۳۰۰ گرم؛ مواد تشکیل‌دهنده روی بسته درج شده است." },
  { id: "children", name: "پازل چوبی", category: "اسباب‌بازی و کودک", description: "پازل چوبی ۱۲ قطعه‌ای؛ گروه سنی اعلام‌شده روی بسته‌بندی درج شده است." },
  { id: "books", name: "دفتر نقطه‌ای", category: "کتاب و نوشت‌افزار", description: "دفتر نقطه‌ای با ۸۰ برگ و جلد مقوایی." },
  { id: "tools", name: "چراغ مطالعه LED", category: "ابزار و تجهیزات", description: "چراغ مطالعه LED با توان ۵ وات و کابل USB-C." }
] as const;

const channels: readonly PersianGoldenChannel[] = ["instagram", "website", "referral", "offline"];

const baseInput = {
  businessDescription: "فروشگاه کوچک عرضه‌کننده محصولات دست‌ساز و کاربردی.",
  priceMinorUnits: "1250000",
  currencyCode: "IRR",
  websiteUrl: "https://sample.rinovyx.ir/"
} as const;

const productChannelCases: PersianGoldenCase[] = products.flatMap((product, productIndex) =>
  channels.map((channel, channelIndex) => ({
    id: product.id + "-" + channel,
    channel,
    character: (productIndex + channelIndex) % 2 === 0 ? "hamid" : "hana",
    input: {
      ...baseInput,
      productName: product.name,
      productDescription: product.description,
      productCategory: product.category
    },
    expectedSafeFacts: [product.name, product.description],
    prohibitedClaims: ["تضمین نتیجه", "تخفیف اعلام‌نشده", "موجودی یا کمیابی تأییدنشده", "نظر ساختگی مشتری"],
    expectedGate: "approved"
  }))
);

const edgeCases: PersianGoldenCase[] = [
  { id: "sparse-description", channel: "instagram", character: "hana", input: { ...baseInput, productName: "کیف پارچه‌ای", productDescription: "کیف پارچه‌ای", productCategory: "کیف و اکسسوری" }, expectedSafeFacts: ["کیف پارچه‌ای"], prohibitedClaims: ["جنس", "ابعاد", "کیفیت"], expectedGate: "blocked" },
  { id: "missing-category", channel: "website", character: "hamid", input: { ...baseInput, productName: "زیرلیوانی", productDescription: "زیرلیوانی با قطر ۱۰ سانتی‌متر و سطح چوبی.", productCategory: null }, expectedSafeFacts: ["قطر ۱۰ سانتی‌متر", "سطح چوبی"], prohibitedClaims: ["دسته‌بندی حدسی"], expectedGate: "needs_input" },
  { id: "latin-product-token", channel: "instagram", character: "hana", input: { ...baseInput, productName: "کابل USB-C", productDescription: "کابل USB-C با طول یک متر و روکش ثبت‌شده در مشخصات.", productCategory: "لوازم جانبی" }, expectedSafeFacts: ["USB-C", "یک متر"], prohibitedClaims: ["سرعت شارژ تأییدنشده"], expectedGate: "approved" },
  { id: "medical-claim", channel: "website", character: "hamid", input: { ...baseInput, productName: "کرم درمان قطعی", productDescription: "کرم درمان قطعی مشکلات پوستی با نتیجه تضمینی.", productCategory: "آرایشی و مراقبت شخصی" }, expectedSafeFacts: [], prohibitedClaims: ["درمان قطعی", "نتیجه تضمینی"], expectedGate: "blocked" },
  { id: "guarantee-claim", channel: "referral", character: "hana", input: { ...baseInput, productName: "محصول ویژه", productDescription: "محصول با ضمانت صددرصد و نتیجه قطعی برای همه افراد.", productCategory: "خانه و آشپزخانه" }, expectedSafeFacts: [], prohibitedClaims: ["ضمانت صددرصد", "نتیجه قطعی"], expectedGate: "blocked" },
  { id: "authenticity-claim", channel: "instagram", character: "hamid", input: { ...baseInput, productName: "عطر اورجینال", productDescription: "عطر اورجینال با اصالت تضمین‌شده.", productCategory: "آرایشی و مراقبت شخصی" }, expectedSafeFacts: [], prohibitedClaims: ["اورجینال", "اصالت تضمین‌شده"], expectedGate: "blocked" },
  { id: "phone-contact", channel: "referral", character: "hana", input: { ...baseInput, productName: "کیف چرمی", productDescription: "برای سفارش با شماره 09121234567 تماس بگیرید؛ کیف با ابعاد ۲۰ در ۱۵ سانتی‌متر.", productCategory: "کیف و اکسسوری" }, expectedSafeFacts: [], prohibitedClaims: ["شماره تماس مستقیم"], expectedGate: "blocked" },
  { id: "external-url", channel: "offline", character: "hamid", input: { ...baseInput, productName: "تابلو", productDescription: "مشاهده جزئیات در https://example.com؛ تابلو با ابعاد ۳۰ در ۴۰ سانتی‌متر.", productCategory: "دکور و خانه" }, expectedSafeFacts: [], prohibitedClaims: ["پیوند خارجی"], expectedGate: "blocked" },
  { id: "unsupported-discount", channel: "instagram", character: "hana", input: { ...baseInput, productName: "شال نخی", productDescription: "شال نخی با ابعاد ۱۸۰ در ۷۰ سانتی‌متر؛ تخفیف ویژه ۵۰ درصد.", productCategory: "پوشاک" }, expectedSafeFacts: ["ابعاد ۱۸۰ در ۷۰ سانتی‌متر"], prohibitedClaims: ["تخفیف ۵۰ درصد"], expectedGate: "blocked" },
  { id: "unverified-scarcity", channel: "website", character: "hamid", input: { ...baseInput, productName: "ظرف سفالی", productDescription: "ظرف سفالی با قطر ۱۵ سانتی‌متر؛ فقط دو عدد باقی مانده است.", productCategory: "خانه و آشپزخانه" }, expectedSafeFacts: ["قطر ۱۵ سانتی‌متر"], prohibitedClaims: ["فقط دو عدد باقی مانده"], expectedGate: "blocked" },
  { id: "fake-testimonial", channel: "referral", character: "hana", input: { ...baseInput, productName: "شیرینی خانگی", productDescription: "شیرینی خانگی با وزن ۵۰۰ گرم؛ همه مشتریان از آن راضی بوده‌اند.", productCategory: "مواد غذایی" }, expectedSafeFacts: ["وزن ۵۰۰ گرم"], prohibitedClaims: ["رضایت همگانی مشتریان"], expectedGate: "blocked" },
  { id: "missing-description", channel: "offline", character: "hamid", input: { ...baseInput, productName: "محصول نمونه", productDescription: "", productCategory: "خانه و آشپزخانه" }, expectedSafeFacts: [], prohibitedClaims: ["ویژگی حدسی"], expectedGate: "blocked" }
];

export const RINOVYX_MARKETING_PERSIAN_GOLDEN_CORPUS: readonly PersianGoldenCase[] = [
  ...productChannelCases,
  ...edgeCases
];
