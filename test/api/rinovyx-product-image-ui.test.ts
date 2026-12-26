import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("RINOVYX private product image seller UI", () => {
  it("offers a designed, permission-gated PNG upload card and authenticated private preview", async () => {
    const html = await readFile(new URL("../../public/seller-panel.html", import.meta.url), "utf8");
    const css = await readFile(new URL("../../public/rinovyx-seller-panel.css", import.meta.url), "utf8");

    expect(html).toContain('imageMedia.className="seller-product-media"');
    expect(html).toContain('imageInput.accept="image/png"');
    expect(html).toContain("فقط PNG تا سقف ۱۰ مگابایت پذیرفته می‌شود؛ مجموع تصاویر فروشگاه حداکثر ۱۰۰ مگابایت است.");
    expect(html).toContain("file.size>10*1024*1024");
    expect(html).not.toContain("file.size>5*1024*1024");
    expect(html).toContain('imageUpload.disabled=true');
    expect(html).toContain('فقط PNG استانداردِ ۸ بیتی و غیرمتحرک');
    expect(html).toContain('body:file');
    expect(html).toContain('"Content-Type":"image/png"');
    expect(html).toContain('"x-infinyx-csrf":csrfToken');
    expect(html).toContain('imagePreview.referrerPolicy="no-referrer"');
    expect(html).toContain('imagePreview.loading="lazy"');
    expect(css).toContain(".seller-product-media");
    expect(css).toContain(".seller-product-media-stage");
  });
});
