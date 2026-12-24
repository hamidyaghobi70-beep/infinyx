(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  let csrfToken = null;
  let baseDomain = null;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  const SLUG = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/u;
  const CATEGORY_LABELS = {
    apparel_bags_shoes: "پوشاک، کیف و کفش",
    jewelry_accessories: "زیورآلات و اکسسوری",
    home_kitchen_decor: "خانه، آشپزخانه و دکور",
    handicrafts_art: "صنایع‌دستی و هنر",
    beauty_personal_care: "زیبایی و مراقبت شخصی",
    food_grocery: "خوراکی و خواربار",
    toys_children: "اسباب‌بازی و کودک",
    books_stationery: "کتاب و لوازم‌التحریر"
  };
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
  async function api(path, method = "GET", body) {
    const headers = { Accept: "application/json" };
    if (method !== "GET") {
      headers["x-infinyx-csrf"] = await getCsrf();
      if (body !== undefined) headers["content-type"] = "application/json";
    }
    const response = await fetch("/api" + path, {
      method, credentials: "same-origin", cache: "no-store", headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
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
  function renderSavedSearches(items) {
    const root = $("saved-searches");
    root.replaceChildren();
    if (!Array.isArray(items) || items.length === 0) {
      empty(root, "هنوز جست‌وجویی ذخیره نکرده‌ای. عبارت دلخواهت را بالا وارد کن.");
      return;
    }
    items.forEach(item => {
      if (!item || typeof item.searchId !== "string" || !UUID.test(item.searchId) ||
          typeof item.query !== "string") return;
      const row = node("article", "search-row");
      const copy = node("div", "search-copy");
      copy.appendChild(node("strong", "", item.query));
      copy.appendChild(node("small", "", CATEGORY_LABELS[item.categoryCode] || "همه دسته‌ها"));
      row.appendChild(copy);
      const actions = node("div", "search-actions");
      const link = node("a", "open", "جست‌وجو");
      link.href = "/marketplace?q=" + encodeURIComponent(item.query) +
        (CATEGORY_LABELS[item.categoryCode] ? "&category=" + encodeURIComponent(item.categoryCode) : "");
      actions.appendChild(link);
      const remove = node("button", "remove", "حذف");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await api("/buyer/saved-searches/" + encodeURIComponent(item.searchId), "DELETE");
          row.remove();
          if (!root.querySelector(".search-row")) empty(root, "هنوز جست‌وجویی ذخیره نکرده‌ای. عبارت دلخواهت را بالا وارد کن.");
          status("جست‌وجو از فهرست ذخیره‌شده حذف شد.", "success");
        } catch (error) {
          if (error instanceof Error && error.message === "session_required") $("auth-panel").classList.add("visible");
          status("حذف جست‌وجو در حال حاضر انجام نشد. دوباره تلاش کن.", "error");
          remove.disabled = false;
        }
      });
      actions.appendChild(remove);
      row.appendChild(actions);
      root.appendChild(row);
    });
  }

  function renderPreferences(preferences) {
    $("personalization-enabled").checked = preferences?.personalizationEnabled === true;
    const selected = new Set(Array.isArray(preferences?.interestCategories) ? preferences.interestCategories : []);
    document.querySelectorAll('input[name="interestCategories"]').forEach(input => {
      input.checked = selected.has(input.value);
    });
  }

  $("saved-search-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("save-search-button");
    const query = $("saved-search-query").value.trim();
    const categoryCode = $("saved-search-category").value || null;
    button.disabled = true;
    try {
      const result = await api("/buyer/saved-searches", "POST", { query, categoryCode });
      const payload = await api("/buyer/saved-searches");
      renderSavedSearches(payload.searches);
      status(result.kind === "already_saved" ? "این جست‌وجو قبلاً ذخیره شده است." : "جست‌وجو ذخیره شد.", "success");
    } catch (error) {
      if (error instanceof Error && error.message === "session_required") $("auth-panel").classList.add("visible");
      else if (error instanceof Error && error.message === "saved_search_limit_reached") {
        status("حداکثر ۵۰ جست‌وجو می‌توانی ذخیره کنی. ابتدا یکی را حذف کن.", "error");
      } else {
        status("ذخیره جست‌وجو در حال حاضر انجام نشد. دوباره تلاش کن.", "error");
      }
    } finally {
      button.disabled = false;
    }
  });

  $("buyer-preferences-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("save-preferences-button");
    const interestCategories = Array.from(
      document.querySelectorAll('input[name="interestCategories"]:checked')
    ).map(input => input.value);
    button.disabled = true;
    try {
      const preferences = await api("/buyer/preferences", "PUT", {
        personalizationEnabled: $("personalization-enabled").checked,
        interestCategories
      });
      renderPreferences(preferences);
      status("ترجیحات پیشنهادها ذخیره شد.", "success");
    } catch (error) {
      if (error instanceof Error && error.message === "session_required") $("auth-panel").classList.add("visible");
      else status("ذخیره ترجیحات در حال حاضر انجام نشد. دوباره تلاش کن.", "error");
    } finally {
      button.disabled = false;
    }
  });

  async function start() {
    try {
      const [config, saved, searches, preferences] = await Promise.all([
        fetch("/api/public/marketplace/config", { credentials: "omit", cache: "no-store" })
          .then(response => response.ok ? response.json() : null).catch(() => null),
        api("/buyer/saved-items"),
        api("/buyer/saved-searches"),
        api("/buyer/preferences")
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
      renderSavedSearches(searches.searches);
      renderPreferences(preferences);
      $("saved-searches-panel").classList.remove("hidden");
      $("buyer-preferences-panel").classList.remove("hidden");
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
