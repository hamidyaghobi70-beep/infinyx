import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("RINOVYX private product image seller UI", () => {
  it("offers a bounded same-origin upload and authenticated private preview", async () => {
    const html = await readFile(new URL("../../public/seller-room.html", import.meta.url), "utf8");

    expect(html).toContain('imageInput.accept="image/jpeg,image/png,image/webp"');
    expect(html).toContain('file.size>5*1024*1024');
    expect(html).toContain('"x-infinyx-csrf":csrfToken');
    expect(html).toContain('"/api/store/products/"+encodeURIComponent(item.productId)+"/image?tenantId="');
    expect(html).toContain('imagePreview.referrerPolicy="no-referrer"');
    expect(html).toContain('imagePreview.loading="lazy"');
    expect(html).toContain('فضای ذخیره‌سازی خصوصی هنوز در محیط امن فعال نشده است.');
  });
});
