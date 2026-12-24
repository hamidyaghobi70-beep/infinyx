import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("RINOVYX private product image seller UI", () => {
  it("offers only sanitized PNG uploads and preserves authenticated private preview", async () => {
    const html = await readFile(new URL("../../public/index.html", import.meta.url), "utf8");

    expect(html).toContain('imageInput.accept="image/png"');
    expect(html).toContain('فقط PNG استانداردِ ۸ بیتی و غیرمتحرک');
    expect(html).toContain('body:file');
    expect(html).toContain('"Content-Type":"image/png"');
    expect(html).toContain('"x-infinyx-csrf":csrfToken');
    expect(html).toContain('حذف فراداده');
    expect(html).toContain('imagePreview.referrerPolicy="no-referrer"');
    expect(html).toContain('imagePreview.loading="lazy"');
  });
});
