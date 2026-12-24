(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  let csrfToken = null;
  const labels = {
    credit_granted: "اعتبار کارمزد افزوده شد",
    credit_redeemed: "اعتبار برای کارمزد مصرف شد",
    administrative_credit: "اصلاح افزایشی اعتبار",
    administrative_debit: "اصلاح کاهشی اعتبار"
  };
  const digits = value => String(value).replace(/[0-9]/g, digit => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
  function formatInteger(value) { return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, "٬"); }
  function rialToToman(value) {
    if (typeof value !== "string" || !/^\d+$/u.test(value)) return "—";
    const rial = BigInt(value);
    const whole = rial / 10n;
    const remainder = rial % 10n;
    return digits(formatInteger(whole.toString()) + (remainder === 0n ? "" : "." + remainder.toString()));
  }
  function status(node, message, kind = "") { node.textContent = message; node.dataset.kind = kind; }
  async function getSessionCsrf() {
    if (csrfToken) return csrfToken;
    const response = await fetch("/auth/session", { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
    const session = await response.json().catch(() => ({}));
    if (!response.ok || session.authenticated !== true || typeof session.csrfToken !== "string") throw new Error("session_required");
    csrfToken = session.csrfToken;
    return csrfToken;
  }
  async function api(path, method = "GET", body) {
    const headers = { Accept: "application/json" };
    if (method !== "GET") {
      headers["Content-Type"] = "application/json";
      headers["x-infinyx-csrf"] = await getSessionCsrf();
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
  function renderHistory(entries) {
    const root = $("wallet-history");
    root.textContent = "";
    if (!Array.isArray(entries) || entries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "هنوز رویداد اعتباری برای این کیف پول ثبت نشده است.";
      root.append(empty); return;
    }
    entries.forEach(entry => {
      const row = document.createElement("article"); row.className = "entry";
      const detail = document.createElement("div");
      const title = document.createElement("strong"); title.textContent = labels[entry.type] || "رویداد اعتبار";
      const date = document.createElement("small");
      const parsed = new Date(entry.createdAt);
      date.textContent = Number.isNaN(parsed.getTime()) ? "تاریخ نامشخص" : parsed.toLocaleString("fa-IR");
      detail.append(title, date);
      const amount = document.createElement("div"); amount.className = "value " + (entry.type === "credit_granted" || entry.type === "administrative_credit" ? "positive" : "negative");
      amount.textContent = rialToToman(String(entry.amountMinorUnits)) + " تومان";
      row.append(detail, amount); root.append(row);
    });
  }
  function renderOffers(offers) {
    const root = $("wallet-offers");
    root.textContent = "";
    if (!Array.isArray(offers) || offers.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "در حال حاضر پیشنهاد اعتبار تأییدشده‌ای برای شما وجود ندارد.";
      root.append(empty);
      return;
    }
    offers.forEach(offer => {
      const row = document.createElement("article"); row.className = "entry";
      const detail = document.createElement("div");
      const title = document.createElement("strong"); title.textContent = "پیشنهاد بازپرداخت کارمزد به‌صورت اعتبار داخلی";
      const order = document.createElement("small"); order.textContent = "شناسه سفارش: " + String(offer.orderId);
      const policy = document.createElement("small"); policy.textContent = "نسخه سیاست: " + String(offer.policyVersion);
      detail.append(title, order, policy);
      const amount = document.createElement("div"); amount.className = "value positive";
      amount.textContent = rialToToman(String(offer.amountMinorUnits)) + " تومان";
      row.append(detail, amount); root.append(row);
    });
  }
  async function loadWallet() {
    const [walletData, historyData, offersData] = await Promise.all([
      api("/buyer/wallet"), api("/buyer/wallet/entries?limit=50"), api("/buyer/wallet/credit-offers")
    ]);
    const wallet = walletData.wallet;
    $("wallet-balance").textContent = rialToToman(wallet.availableMinorUnits);
    $("wallet-status").textContent = wallet.status === "active" ? "وضعیت: فعال" : wallet.status === "frozen" ? "وضعیت: موقتاً متوقف" : "وضعیت: بسته";
    renderHistory(historyData.entries);
    renderOffers(offersData.offers);
    $("offers-panel").classList.remove("hidden");
    $("wallet-panel").classList.remove("hidden");
    $("history-panel").classList.remove("hidden");
    $("claim-panel").classList.remove("hidden");
  }
  async function loadFeeQuote(orderId) {
    const panel = $("fee-quote-panel");
    panel.classList.add("hidden");
    try {
      const result = await api("/buyer/orders/" + encodeURIComponent(orderId) + "/fee-checkout-quote");
      const quote = result.quote;
      $("fee-quote-gross").textContent = rialToToman(quote.grossFeeMinorUnits) + " تومان";
      $("fee-quote-credit").textContent = rialToToman(quote.maxCreditApplicableMinorUnits) + " تومان";
      $("fee-quote-remaining").textContent = rialToToman(quote.remainingFeeIfAppliedMinorUnits) + " تومان";
      status($("fee-quote-status"), "برآورد محاسبه شد؛ این اعتبار هنوز رزرو یا مصرف نشده است.");
      panel.classList.remove("hidden");
    } catch (error) {
      const code = error instanceof Error ? error.message : "request_failed";
      if (code === "claimed_buyer_order_not_found") {
        status($("claim-status"), "این سفارش به حساب شما متصل نیست یا قبلاً به حساب دیگری متصل شده است.", "error");
      } else if (code === "buyer_order_fee_already_paid") {
        status($("claim-status"), "کارمزد این سفارش قبلاً پرداخت شده است.", "success");
      } else {
        status($("claim-status"), "برآورد کارمزد فعلاً در دسترس نیست؛ اتصال سفارش و کیف پول تغییری نکرده است.", "error");
      }
    }
  }
  $("claim-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("claim-submit"); button.disabled = true;
    status($("claim-status"), "در حال بررسی مالکیت سفارش…");
    const orderId = $("claim-order-id").value.trim();
    const token = $("claim-token").value.trim();
    try {
      const result = await api("/buyer/orders/" + encodeURIComponent(orderId) + "/claim", "POST", { deliveryConfirmationToken: token });
      $("claim-token").value = "";
      if (result.kind === "claimed") status($("claim-status"), "سفارش با موفقیت به حساب شما متصل شد.", "success");
      else status($("claim-status"), "وضعیت اتصال سفارش بررسی شد؛ در صورت تعلق به حساب شما، برآورد کارمزد نمایش داده می‌شود.");
      await loadFeeQuote(orderId);
    } catch (error) {
      const code = error instanceof Error ? error.message : "request_failed";
      if (code === "session_required") status($("claim-status"), "نشست شما معتبر نیست؛ دوباره وارد حساب شوید.", "error");
      else if (code === "order_claim_not_found_or_expired" || code === "invalid_order_claim") status($("claim-status"), "شناسه یا توکن سفارش معتبر نیست یا مهلت آن پایان یافته است.", "error");
      else status($("claim-status"), "اتصال سفارش در حال حاضر انجام نشد. کمی بعد دوباره تلاش کنید.", "error");
    } finally { $("claim-token").value = ""; button.disabled = false; }
  });
  async function start() {
    try {
      await loadWallet();
      $("wallet-panel").classList.remove("hidden");
    } catch (error) {
      if (error instanceof Error && error.message === "session_required") {
        $("auth-panel").classList.add("visible");
        status($("page-status"), "برای مشاهده اعتبار و سوابق، ابتدا وارد حساب شوید.");
      } else {
        status($("page-status"), "اطلاعات کیف پول در دسترس نیست. لطفاً بعداً دوباره تلاش کنید.", "error");
      }
    }
  }
  start();
})();