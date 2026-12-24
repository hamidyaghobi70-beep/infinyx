import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("RINOVYX private product image seller UI", () => {
  it("keeps uploads disabled until sanitization is implemented and preserves authenticated private preview", async () => {
    const html = await readFile(new URL("../../public/index.html", import.meta.url), "utf8");

    expect(html).toContain('imageInput.accept="image/jpeg,image/png,image/webp"');
    expect(html).toContain('imageInput.disabled=true');
    expect(html).toContain('imageUpload.disabled=true');
    expect(html).toContain('بارگذاری تصویر تا تکمیل پردازش امن، حذف فراداده و بررسی فایل غیرفعال است.');
    expect(html).toContain('imagePreview.referrerPolicy="no-referrer"');
    expect(html).toContain('imagePreview.loading="lazy"');
  });
});
