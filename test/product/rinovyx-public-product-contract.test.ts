import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const panelUrl = new URL("../../public/index.html", import.meta.url);
const helpUrl = new URL("../../public/help.html", import.meta.url);
const financeUrl = new URL("../../public/platform-finance.html", import.meta.url);
const facebookMigrationUrl = new URL("../../migrations/055_rinovyx_facebook_marketing_channel.cjs", import.meta.url);

describe("RINOVYX public product contract", () => {
  it("uses the approved seller-facing labels and avoids the rejected infinity mark", async () => {
    const panel = await readFile(panelUrl, "utf8");
    const help = await readFile(helpUrl, "utf8");
    const finance = await readFile(financeUrl, "utf8");

    expect(panel).toContain("فرصت‌های خرید و فروش");
    expect(panel).toContain("عامل بازاریابی هوشمند RINOVYX");
    expect(panel).toContain("دستیار پاسخ‌گویی به مشتری");
    expect(panel).toContain('id="product-capacity-label"');
    expect(panel).toContain("ظرفیت پس از انتخاب فروشگاه نمایش داده می‌شود.");
    expect(panel).toContain("از ۳ محصول فعال؛ ظرفیت باقی‌مانده");
    expect(panel).toContain("بارگذاری تصویر تا تکمیل و تأیید مستقل اسکن امنیتی و مرز اعتماد فایل غیرفعال است");
    expect(panel).not.toContain('label:"بارگذاری تصویر"');
    expect(panel).not.toContain("uploadProductImage");
    expect(panel).not.toContain("۲۰ محصول فعال");
    expect(panel).not.toContain("نمونه");
    expect(panel).not.toContain("آزمایشی");
    expect(panel).not.toContain("mock");
    expect(panel).not.toContain("∞");
    expect(help).not.toContain("∞");
    expect(finance).not.toContain("∞");
  });

  it("publishes only the Founder-approved product capacity and prices", async () => {
    const help = await readFile(helpUrl, "utf8");

    expect(help).toContain("Free تا ۳ محصول فعال");
    expect(help).toContain("Base از ۴ تا ۳۰ محصول (۴۴۸٬۵۰۰ تومان)");
    expect(help).toContain("Professional از ۳۱ تا ۱۵۰ محصول (۱٬۰۴۸٬۵۰۰ تومان)");
    expect(help).toContain("Commercial از ۱۵۱ تا ۵۰۰ محصول (۲٬۲۳۵٬۰۰۰ تومان)");
    expect(help).toContain("Enterprise از ۵۰۱ تا ۲٬۰۰۰ محصول با قیمت توافقی");
    expect(help).not.toContain("Special");
  });

  it("exposes Facebook as a supported local marketing and attribution channel", async () => {
    const panel = await readFile(panelUrl, "utf8");
    const migration = await readFile(facebookMigrationUrl, "utf8");

    expect(panel).toContain('<option value="facebook">فیسبوک</option>');
    expect(migration).toContain("channel IN ('instagram', 'facebook'");
    expect(migration).toContain("source IN ('manual', 'instagram', 'facebook'");
    expect(migration).toContain("cannot roll back while Facebook campaign or customer-source records exist");
  });

  it("does not advertise disabled buyer receipt or media upload flows as active", async () => {
    const help = await readFile(helpUrl, "utf8");

    expect(help).toContain("فرایند خرید عمومی و بارگذاری رسید خریدار در نسخه خصوصی فعلی هنوز فعال نشده است.");
    expect(help).toContain("بارگذاری تصویر تا تکمیل و تأیید مستقل اسکن بدافزار و مرز اعتماد فایل غیرفعال می‌ماند");
  });
});
