(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  let csrfToken = null;
  let baseDomain = null;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  const SLUG = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/u;
  const digits = value => String(value).replace(/[0-9]/g, digit => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
  function node(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined) element.textContent = value;
    return element;
  }
  function status(message, kind = "") {
    $("page-status").textContent = message;
    $("page-status").dataset.kind = kind;
  }
  async function getCsrf() {
    if (csrfToken) return csrfToken;
    const response = await fetch("/auth/session", {
      credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" }
    });
    const session = await response.json().catch(() => ({}));
    if (!response.ok || session.authenticated !== true || typeof session.csrfToken !== "string") {
      throw new Error("session_required");
    }
    csrfToken = session.csrfToken;
    return csrfToken;
  }
  async function api(path, method = "GET") {
    const headers = { Accept: "application/json" };
    if (method !== "GET") {
      headers["x-infinyx-csrf"] = await getCsrf();
    }
    const response = await fetch("/api" + path, {
      method, credentials: "same-origin", cache: "no-store", headers
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || payload.error === "csrf_rejected") csrfToken = null;
    if (response.status === 401) throw new Error("session_required");
    if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "request_failed");
    return payload;
  }
  function formatPrice(value, exponent, currency) {
    if (typeof value !== "string" || !/^\d+$/u.test(value) ||
        !Number.isInteger(exponent) || exponent < 0 || exponent > 3) return "قیمت نامشخص";
    const minor = BigInt(value);
    const scale = 10n ** BigInt(exponent);
    const whole = (minor / scale).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "٬");
    const fraction = exponent ? (minor % scale).toString().padStart(exponent, "0").replace(/0+$/u, "") : "";
    return digits(whole + (fraction ? "." + fraction : "") + " " + String(currency || ""));
  }
  function storeUrl(slug) {
    if (!baseDomain || typeof slug !== "string" || !SLUG.test(slug)) return null;
    return "https://" + slug + "." + baseDomain;
  }
  function empty(root, message) {
    root.replaceChildren(node("div", "empty", message));
  }
  function renderProducts(items) {
    const root = $("saved-products");
    root.replaceChildren();
    if (!Array.isArray(items) || items.length === 0) {
      empty(root, "هنوز محصولی ذخیره نکرده‌ای. در بازارچه بگرد و محصول‌های دلخواهت را نگه دار.");
      return;
    }
    items.forEach(item => {
      if (!item || typeof item.productId !== "string" || !UUID.test(item.productId)) return;
      const card = node("article", "item");
      card.appendChild(node("h3", "", item.name || "محصول"));
      card.appendChild(node("p", "", item.storeName ? "فروشگاه: " + item.storeName : "فروشگاه بازارچه"));
      if (typeof item.description === "string" && item.description.trim()) {
        card.appendChild(node("p", "", item.description));
      }
      card.appendChild(node("strong", "meta", formatPrice(item.priceMinorUnits, item.currencyMinorUnitExponent, item.currencyCode)));
      const actions = node("div", "actions");
      const origin = storeUrl(item.storeSlug);
      if (origin) {
        const link = node("a", "open", "مشاهده محصول");
        link.href = origin + "/products/" + encodeURIComponent(item.productId);
        link.rel = "noopener";
        actions.appendChild(link);
      }
      const remove = node("button", "remove", "حذف از علاقه‌مندی‌ها");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await api("/buyer/saved-items/products/" + encodeURIComponent(item.productId), "DELETE");
          card.remove();
          if (!root.querySelector(".item")) empty(root, "هنوز محصولی ذخیره نکرده‌ای. در بازارچه بگرد و محصول‌های دلخواهت را نگه دار.");
          status("محصول از فهرست علاقه‌مندی‌ها حذف شد.", "success");
        } catch (error) {
          if (error instanceof Error && error.message === "session_required") {
            $("auth-panel").classList.add("visible");
          }
          status("حذف محصول در حال حاضر انجام نشد. دوباره تلاش کن.", "error");
          remove.disabled = false;
        }
      });
      actions.appendChild(remove);
      card.appendChild(actions);
      root.appendChild(card);
    });
  }
  function renderSellers(items) {
    const root = $("saved-sellers");
    root.replaceChildren();
    if (!Array.isArray(items) || items.length === 0) {
      empty(root, "هنوز فروشگاهی ذخیره نکرده‌ای. از صفحه هر فروشگاه می‌توانی آن را به علاقه‌مندی‌ها اضافه کنی.");
      return;
    }
    items.forEach(item => {
      if (!item || typeof item.tenantId !== "string" || item.tenantId.length > 128) return;
      const card = node("article", "item");
      card.appendChild(node("h3", "", item.storeName || "فروشگاه بازارچه"));
      if (typeof item.businessDescription === "string" && item.businessDescription.trim()) {
        card.appendChild(node("p", "", item.businessDescription));
      }
      const actions = node("div", "actions");
      const origin = storeUrl(item.storeSlug);
      if (origin) {
        const link = node("a", "open", "رفتن به فروشگاه");
        link.href = origin;
        link.rel = "noopener";
        actions.appendChild(link);
      }
      const remove = node("button", "remove", "حذف فروشگاه");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await api("/buyer/saved-items/sellers/" + encodeURIComponent(item.tenantId), "DELETE");
          card.remove();
          if (!root.querySelector(".item")) empty(root, "هنوز فروشگاهی ذخیره نکرده‌ای. از صفحه هر فروشگاه می‌توانی آن را به علاقه‌مندی‌ها اضافه کنی.");
          status("فروشگاه از فهرست علاقه‌مندی‌ها حذف شد.", "success");
        } catch (error) {
          if (error instanceof Error && error.message === "session_required") $("auth-panel").classList.add("visible");
          status("حذف فروشگاه در حال حاضر انجام نشد. دوباره تلاش کن.", "error");
          remove.disabled = false;
        }
      });
      actions.appendChild(remove);
      card.appendChild(actions);
      root.appendChild(card);
    });
  }
  async function start() {
    try {
      const [config, saved] = await Promise.all([
        fetch("/api/public/marketplace/config", { credentials: "omit", cache: "no-store" })
          .then(response => response.ok ? response.json() : null).catch(() => null),
        api("/buyer/saved-items")
      ]);
      if (config && typeof config.baseDomain === "string" &&
          config.baseDomain.length <= 253 &&
          /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(config.baseDomain)) {
        baseDomain = config.baseDomain.toLowerCase();
      }
      renderProducts(saved.products);
      renderSellers(saved.sellers);
      $("saved-products-panel").classList.remove("hidden");
      $("saved-sellers-panel").classList.remove("hidden");
    } catch (error) {
      if (error instanceof Error && error.message === "session_required") {
        $("auth-panel").classList.add("visible");
        status("برای مشاهده علاقه‌مندی‌ها ابتدا وارد حساب خودت شو.");
      } else {
        status("علاقه‌مندی‌ها فعلاً در دسترس نیستند. کمی بعد دوباره تلاش کن.", "error");
      }
    }
  }
  start();
})();
