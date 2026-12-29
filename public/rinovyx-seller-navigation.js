(() => {
  "use strict";
  const sidebar = document.querySelector(".sidebar");
  const nav = sidebar?.querySelector(".nav");
  const brand = sidebar?.querySelector(".brand");
  const crumb = document.querySelector(".topbar .crumb");
  if (!sidebar || !nav || !brand || nav.dataset.enhanced === "true") return;
  nav.dataset.enhanced = "true";
  nav.id = "seller-primary-nav";
  nav.setAttribute("aria-label", "بخش‌های فروشگاهت");

  const main = document.querySelector("main");
  let detectedTimezone = "UTC";
  const create = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  if (main && !document.getElementById("seller-account-settings")) {
    const section = create("section", "seller-account-settings");
    section.id = "seller-account-settings";
    section.setAttribute("aria-labelledby", "seller-account-settings-title");
    const header = create("div", "section-head");
    const heading = create("h2", "", "حساب و تنظیمات");
    heading.id = "seller-account-settings-title";
    header.append(heading, create("span", "", "اطلاعات فروشگاه و اعضا"));
    const grid = create("div", "seller-settings-grid");
    const profilePanel = create("article", "panel");
    profilePanel.append(create("h3", "", "اطلاعات فروشگاهت"));
    profilePanel.append(create("p", "panel-sub", "این اطلاعات برای معرفی فروشگاهته. اطلاعات خصوصی خریدار اینجا نمایش داده نمی‌شه."));
    const profileForm = create("form", "mvp-form");
    profileForm.id = "seller-profile-form";
    const field = (labelText, name, type, maxLength, placeholder) => {
      const label = create("label", "", labelText);
      const input = type === "textarea" ? create("textarea") : create("input");
      input.name = name;
      if (type !== "textarea") input.type = type;
      if (maxLength) input.maxLength = maxLength;
      if (placeholder) input.placeholder = placeholder;
      if (name === "name") input.required = true;
      if (name === "publicBusinessEmail") input.type = "email";
      if (name === "websiteUrl") input.type = "url";
      label.append(input);
      return label;
    };
    profileForm.append(
      field("نام فروشگاه", "name", "text", 160),
      field("چند خط درباره فروشگاهت", "businessDescription", "textarea", 500),
      field("ایمیل عمومی", "publicBusinessEmail", "email", 254),
      field("تلفن عمومی", "publicBusinessPhone", "tel", 32),
      field("وب‌سایت", "websiteUrl", "url", 2048, "https://example.com"),
      field("واحد پول فروشگاه", "currencyCode", "text", 3, "IRR")
    );
    profileForm.elements.namedItem("currencyCode").readOnly = true;
    const timezoneLabel = create("label", "", "ساعت محلی فروشگاه");
    const timezone = create("select");
    timezone.name = "timezone";
    for (const [value, label] of [["UTC","UTC"],["Asia/Tehran","تهران"],["Europe/Berlin","برلین"],["Europe/London","لندن"],["Europe/Istanbul","استانبول"],["Asia/Dubai","دبی"]]) {
      const option = create("option", "", label + " · " + value);
      option.value = value;
      timezone.append(option);
    }
    try {
      const candidate = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (typeof candidate === "string" && candidate.length > 0 && candidate.length <= 64) {
        new Intl.DateTimeFormat("en", { timeZone: candidate });
        detectedTimezone = candidate;
      }
    } catch {
      // UTC remains the safe fallback when browser timezone detection is unavailable.
    }
    if (!Array.from(timezone.options).some(option => option.value === detectedTimezone)) {
      const option = create("option", "", detectedTimezone);
      option.value = detectedTimezone;
      timezone.append(option);
    }
    timezone.value = detectedTimezone;
    timezoneLabel.append(timezone);
    profileForm.append(timezoneLabel);
    const profileActions = create("div", "wide");
    const save = create("button", "action-button", "ذخیره اطلاعات");
    save.type = "submit";
    const profileStatus = create("p", "form-status", "اول فروشگاهت رو انتخاب کن.");
    profileStatus.id = "seller-profile-status";
    profileStatus.setAttribute("role", "status");
    profileActions.append(save, profileStatus);
    profileForm.append(profileActions);
    profilePanel.append(create("p", "mvp-hint", "بعد از ثبت محصول یا سفارش، واحد پول دیگه قابل تغییر نیست."));
    profilePanel.append(profileForm);

    const membersPanel = create("article", "panel");
    membersPanel.append(create("h3", "", "اعضای فروشگاه"));
    membersPanel.append(create("p", "panel-sub", "اینجا می‌تونی اعضای فروشگاه و نقش هرکدوم رو ببینی."));
    const membersList = create("div", "seller-members-list");
    membersList.id = "seller-members-list";
    membersList.append(create("div", "empty", "برای دیدن اعضا، اول فروشگاهت رو انتخاب کن."));
    const membersStatus = create("p", "form-status");
    membersStatus.id = "seller-members-status";
    membersStatus.setAttribute("role", "status");
    membersPanel.append(membersList, membersStatus);
    grid.append(profilePanel, membersPanel);
    section.append(header, grid);
    const storefront = document.getElementById("storefront-management");
    if (storefront?.parentNode) storefront.insertAdjacentElement("afterend", section);
    else main.append(section);

    const settingsLink = create("a");
    settingsLink.href = "#seller-account-settings";
    settingsLink.append(create("span", "nav-icon", "⚙"), document.createTextNode("حساب من"));
    nav.append(settingsLink);
  }

  const depositTermsSection = create("section", "seller-deposit-terms");
  depositTermsSection.id = "seller-deposit-terms";
  depositTermsSection.setAttribute("aria-labelledby", "seller-deposit-terms-title");
  const depositTermsHead = create("div", "section-head");
  const depositTermsTitle = create("h2", "", "شرایط همکاری و کارمزد رینوویکس");
  depositTermsTitle.id = "seller-deposit-terms-title";
  depositTermsHead.append(depositTermsTitle, create("span", "", "سهم رینوویکس از هر خرید: ۷٪"));
  const depositTermsPanel = create("article", "panel seller-deposit-terms-panel");
  const depositTermsIntro = create("p", "panel-sub", "رینوویکس ابزار فروشگاه، ویترین، ثبت سفارش و معرفی محصول رو در اختیارت می‌ذاره. سهم رینوویکس ۷٪ مبلغ کالاست و ۹۳٪ باقی‌مونده رو مستقیم از خریدار می‌گیری. بعد از اینکه دریافت ۷٪ واقعاً تأیید و ثبت شد، این مبلغ درآمد رینوویکسه. رینوویکس قیمت، ارسال و توافق تو با مشتری رو مدیریت نمی‌کنه. متن پایین شرایط فعلی سهم رینوویکسه؛ قرارداد کامل همکاری جداگانه بررسی و نهایی می‌شه.");
  const depositTermsSummary = create("div", "seller-terms-summary");
  const summaryItems = [
    ["سهم رینوویکس", "۷٪ از مبلغ کالا؛ فقط یک‌بار."],
    ["پول فروشنده", "۹۳٪ باقی‌مانده رو مستقیم از خریدار می‌گیری."],
    ["ارسال و تحویل", "زمان، روش و هزینه رو خودت با خریدار هماهنگ می‌کنی."],
    ["مرجوعی معتبر", "کارمزد رینوویکس از سهم درآمدی خودش برمی‌گرده؛ فروشنده از جیب پرداخت نمی‌کنه."]
  ];
  for (const [title, description] of summaryItems) {
    const item = create("article", "");
    item.append(create("strong", "", title), create("p", "", description));
    depositTermsSummary.append(item);
  }
  const depositTermsSummaryNote = create("p", "mvp-hint", "این فقط خلاصه ساده‌ست. متن کامل و رسمی شرایط رو پایین‌تر بخون. فعلاً پرداخت واقعی داخل رینوویکس فعال نیست؛ هیچ پولی به مسیر تأییدنشده واریز نکن.");
  const depositTermsStatus = create("p", "form-status", "برای دیدن شرایط، اول فروشگاهت رو انتخاب کن.");
  depositTermsStatus.id = "seller-deposit-terms-status";
  depositTermsStatus.setAttribute("role", "status");
  const depositTermsBody = create("pre", "seller-deposit-terms-body", "");
  depositTermsBody.id = "seller-deposit-terms-body";
  const depositTermsAcceptance = create("div", "seller-deposit-terms-acceptance");
  const depositTermsButton = create("button", "action-button", "پذیرش قرارداد");
  depositTermsButton.type = "button";
  depositTermsButton.disabled = true;
  const depositTermsGate = create("p", "mvp-hint", "فعلاً امضای قرارداد از اینجا فعال نیست. اول باید هویتت تأیید و متن نهایی از نظر حقوقی بررسی بشه. دیدن این پیش‌نویس به معنی قبول قرارداد نیست.");
  depositTermsAcceptance.append(depositTermsButton, depositTermsGate);
  depositTermsPanel.append(depositTermsIntro, depositTermsSummary, depositTermsSummaryNote, depositTermsStatus, depositTermsBody, depositTermsAcceptance);
  depositTermsSection.append(depositTermsHead, depositTermsPanel);
  const commissionSection = document.getElementById("commission-workflow");
  if (commissionSection?.parentNode) commissionSection.insertAdjacentElement("afterend", depositTermsSection);
  else if (main) main.append(depositTermsSection);
  const depositTermsLink = create("a");
  depositTermsLink.href = "#seller-deposit-terms";
  depositTermsLink.append(create("span", "nav-icon", "٪"), document.createTextNode("قرارداد و کارمزد"));

  const receivingSection = create("section", "seller-receiving-details");
  receivingSection.id = "seller-receiving-details";
  receivingSection.setAttribute("aria-labelledby", "seller-receiving-details-title");
  const receivingHead = create("div", "section-head");
  const receivingTitle = create("h2", "", "چطور پولت رو می‌گیری؟ ۹۳٪ باقی‌مونده");
  receivingTitle.id = "seller-receiving-details-title";
  receivingHead.append(receivingTitle, create("span", "", "۹۳٪ رو مستقیم از خریدار می‌گیری"));
  const receivingPanel = create("article", "panel");
  receivingPanel.append(create("p", "panel-sub",
    "خریدار ۹۳٪ باقی‌مونده رو مستقیم به خودت می‌ده. رینوویکس این پول رو دریافت یا نگهداری نمی‌کنه و به حسابت هم واریز نمی‌کنه. اینجا فقط می‌تونی چطور پولت رو می‌گیری؟ مستقیمت رو ثبت کنی."));
  const receivingSettingsForm = create("form", "mvp-form");
  receivingSettingsForm.id = "seller-receiving-details-form";
  const methodLabel = create("label", "", "چطور پولت رو می‌گیری؟");
  const methodSelect = create("select");
  methodSelect.name = "method";
  for (const [value, label] of [
    ["cash_on_handoff", "نقدی هنگام تحویل"],
    ["card_to_card", "کارت‌به‌کارت"],
    ["iban_transfer", "واریز به شماره شبا"]
  ]) {
    const option = create("option", "", label);
    option.value = value;
    methodSelect.append(option);
  }
  methodLabel.append(methodSelect);
  const holderLabel = create("label", "", "نام صاحب حساب");
  const holderInput = create("input");
  holderInput.name = "accountHolderName";
  holderInput.type = "text";
  holderInput.maxLength = 160;
  holderInput.autocomplete = "off";
  holderLabel.append(holderInput);
  const cardLabel = create("label", "", "شماره کارت ۱۶ رقمی");
  const cardInput = create("input");
  cardInput.name = "cardNumber";
  cardInput.inputMode = "numeric";
  cardInput.autocomplete = "off";
  cardInput.maxLength = 32;
  cardLabel.append(cardInput);
  const ibanLabel = create("label", "", "شماره شبا (IR و ۲۴ رقم)");
  const ibanInput = create("input");
  ibanInput.name = "iban";
  ibanInput.autocomplete = "off";
  ibanInput.maxLength = 32;
  ibanLabel.append(ibanInput);
  const receivingHint = create("p", "mvp-hint",
    "اطلاعات بانکی‌ات رمزنگاری می‌شه. برای امنیت، فقط چهار رقم آخر رو می‌بینی؛ برای تغییرش باید شماره جدید رو کامل وارد کنی.");
  const receivingActions = create("div", "wide");
  const receivingSave = create("button", "action-button", "ذخیره چطور پولت رو می‌گیری؟");
  receivingSave.type = "submit";
  const receivingStatusNode = create("p", "form-status", "برای دیدن وضعیت، اول فروشگاهت رو انتخاب کن.");
  receivingStatusNode.id = "seller-receiving-details-status";
  receivingStatusNode.setAttribute("role", "status");
  receivingActions.append(receivingSave, receivingStatusNode);
  receivingSettingsForm.append(methodLabel, holderLabel, cardLabel, ibanLabel, receivingHint, receivingActions);
  receivingPanel.append(receivingSettingsForm);
  receivingSection.append(receivingHead, receivingPanel);
  const termsSection = document.getElementById("seller-deposit-terms");
  if (termsSection?.parentNode) termsSection.insertAdjacentElement("afterend", receivingSection);
  else if (main) main.append(receivingSection);
  const receivingLink = create("a");
  receivingLink.href = "#seller-receiving-details";
  receivingLink.append(create("span", "nav-icon", "٪"), document.createTextNode("چطور پولت رو می‌گیری؟ وجه"));

  // Keep the existing authenticated receiving-method form as the single source of truth.
  // The earlier navigation enhancement created a second copy of this form and a duplicate
  // commission-terms panel, making the seller experience feel scattered.
  const originalReceivingSection = document.querySelector(
    '#storefront-management section[aria-labelledby="seller-receiving-title"]'
  );
  if (originalReceivingSection) originalReceivingSection.id = "seller-receiving-panel";
  depositTermsSection.hidden = true;
  receivingSection.hidden = Boolean(originalReceivingSection);

  const roomDefinitions = [
    { id: "room-dashboard", title: "میزکار", icon: "⌂", subtitle: "نمای کلی فروشگاه، آمار و کارهای مهم", sections: ["overview", "workspace-onboarding", "customers", "acquisition-performance", "orders", "followups"] },
    { id: "room-store", title: "ویترین و محصولات", icon: "◇", subtitle: "مشخصات ویترین، لینک فروشگاه و مدیریت محصولات", sections: ["storefront-management", "product-workflow"] },
    { id: "room-customers", title: "مشتری‌ها و پیگیری", icon: "♙", subtitle: "ثبت مشتریان، سرنخ‌ها و یادآوری‌های پیگیری", sections: ["customer-workflow", "followup-workflow"] },
    { id: "room-orders", title: "سفارش‌ها", icon: "▤", subtitle: "ثبت سفارش، وضعیت، تحویل و درخواست‌های خریدار", sections: ["order-workflow", "recent-orders"] },
    { id: "room-growth", title: "رشد و بازاریابی", icon: "✦", subtitle: "رینا، محتوای پیشنهادی و معرفی فروشگاه", sections: ["marketing-agent", "growth-engine", "seller-marketplace-entry"] },
    { id: "room-finance", title: "مالی و سهم رینوویکس", icon: "٪", subtitle: "شرایط سهم ۷٪ و روش دریافت مستقیم ۹۳٪", sections: ["commission-workflow", "seller-receiving-panel"] },
    { id: "room-account", title: "حساب و تنظیمات", icon: "⚙", subtitle: "اطلاعات حساب و اعضای فروشگاه", sections: ["seller-account-settings"] }
  ];

  const recentOrdersSection = main?.querySelector('section[aria-labelledby="recent-title"]');
  if (recentOrdersSection && !recentOrdersSection.id) recentOrdersSection.id = "recent-orders";

  const roomLinks = new Map();
  const sectionRoom = new Map();
  const roomPanels = new Map();
  const footer = main?.querySelector(":scope > footer.footer") || null;

  for (const room of roomDefinitions) {
    const panel = document.createElement("section");
    panel.className = "seller-room-panel";
    panel.id = room.id;
    panel.hidden = true;
    panel.setAttribute("aria-labelledby", room.id + "-title");
    const intro = create("div", "seller-room-intro");
    const title = create("h2", "", room.title);
    title.id = room.id + "-title";
    const subtitle = create("p", "", room.subtitle);
    intro.append(title, subtitle);
    panel.append(intro);

    for (const sectionId of room.sections) {
      const section = document.getElementById(sectionId);
      if (!section) continue;
      sectionRoom.set(sectionId, room.id);
      panel.append(section);
    }
    if (footer) main.insertBefore(panel, footer);
    else main.append(panel);
    roomPanels.set(room.id, panel);

    const link = create("a");
    link.href = "#" + room.id;
    link.className = "seller-room-link";
    link.append(create("span", "nav-icon", room.icon), document.createTextNode(room.title));
    roomLinks.set(room.id, link);
  }

  nav.replaceChildren();
  for (const room of roomDefinitions) {
    const link = roomLinks.get(room.id);
    const group = create("div", "seller-nav-group");
    group.append(link);
    nav.append(group);
  }

  const menu = document.createElement("button");
  menu.type = "button";
  menu.className = "seller-mobile-menu";
  menu.setAttribute("aria-controls", nav.id);
  menu.setAttribute("aria-expanded", "false");
  const setMenuLabel = open => {
    const glyph = document.createElement("span");
    glyph.setAttribute("aria-hidden", "true");
    glyph.textContent = open ? "×" : "☰";
    menu.replaceChildren(glyph, document.createTextNode(open ? " بستن اتاق‌ها" : " اتاق‌های فروشگاه"));
  };
  setMenuLabel(false);
  brand.insertAdjacentElement("afterend", menu);

  const setMenuOpen = open => {
    nav.classList.toggle("is-open", open);
    menu.setAttribute("aria-expanded", String(open));
    setMenuLabel(open);
  };
  menu.addEventListener("click", () => setMenuOpen(menu.getAttribute("aria-expanded") !== "true"));
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || menu.getAttribute("aria-expanded") !== "true") return;
    setMenuOpen(false);
    menu.focus();
  });

  const activateRoom = roomId => {
    const room = roomDefinitions.find(item => item.id === roomId);
    if (!room) return;
    for (const [id, panel] of roomPanels) panel.hidden = id !== roomId;
    for (const [id, link] of roomLinks) {
      const active = id === roomId;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (crumb) {
      const parts = Array.from(crumb.childNodes).filter(node => node.nodeType === Node.TEXT_NODE);
      if (parts.length) parts[parts.length - 1].textContent = " " + room.title;
    }
    setMenuOpen(false);
  };

  nav.addEventListener("click", event => {
    const link = event.target.closest("a[href^='#room-']");
    if (!link) return;
    activateRoom(link.getAttribute("href").slice(1));
  });

  const roomForHash = hash => {
    const id = (hash || "").replace(/^#/, "");
    if (roomPanels.has(id)) return id;
    return sectionRoom.get(id) || "room-dashboard";
  };
  const initialHashId = decodeURIComponent(window.location.hash.replace(/^#/, ""));
  const initialRoom = roomForHash(window.location.hash);
  activateRoom(initialRoom);
  if (sectionRoom.has(initialHashId)) {
    window.requestAnimationFrame(() => document.getElementById(initialHashId)?.scrollIntoView({ block: "start" }));
  }
  window.addEventListener("hashchange", () => {
    const targetId = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    activateRoom(roomForHash(window.location.hash));
    if (sectionRoom.has(targetId)) {
      window.requestAnimationFrame(() => document.getElementById(targetId)?.scrollIntoView({ block: "start" }));
    }
  });

  const workspaceSelect = document.getElementById("workspace-select");
  const profileForm = document.getElementById("seller-profile-form");
  const profileStatus = document.getElementById("seller-profile-status");
  const membersList = document.getElementById("seller-members-list");
  const membersStatus = document.getElementById("seller-members-status");
  const receivingForm = document.getElementById("seller-receiving-details-form");
  const receivingStatus = document.getElementById("seller-receiving-details-status");
  const receivingMethod = receivingForm?.elements.namedItem("method");
  const receivingHolder = receivingForm?.elements.namedItem("accountHolderName");
  const receivingCard = receivingForm?.elements.namedItem("cardNumber");
  const receivingIban = receivingForm?.elements.namedItem("iban");
  let activeTenantId = null;
  let settingsGeneration = 0;
  let csrfToken = null;
  const setStatus = (node, message, kind = "") => {
    if (!node) return;
    node.textContent = message;
    node.dataset.kind = kind;
  };
  const tenantPath = path => path + "?tenantId=" + encodeURIComponent(activeTenantId);
  async function settingsRequest(path, method = "GET", body) {
    const headers = { "Accept": "application/json" };
    if (method !== "GET") {
      if (!csrfToken) {
        const sessionResponse = await fetch("/auth/session", {
          method: "GET", credentials: "same-origin", cache: "no-store",
          headers: { "Accept": "application/json" }
        });
        const session = await sessionResponse.json().catch(() => ({}));
        if (!sessionResponse.ok || session.authenticated !== true || typeof session.csrfToken !== "string") {
          throw new Error("session_required");
        }
        csrfToken = session.csrfToken;
      }
      headers["Content-Type"] = "application/json";
      headers["x-infinyx-csrf"] = csrfToken;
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
  const valueOf = (form, name) => String(new FormData(form).get(name) || "").trim();
  const selectedWorkspaceOption = () => workspaceSelect?.selectedOptions?.[0] ?? null;
  const hasWorkspaceCapability = key => selectedWorkspaceOption()?.dataset[key] === "true";
  const clearProfileFields = () => {
    profileForm?.reset();
    if (!profileForm) return;
    profileForm.querySelectorAll("input,select,textarea").forEach(control => { control.disabled = true; });
    const save = profileForm.querySelector('button[type="submit"]');
    if (save) save.disabled = true;
  };

  const sellerReviewsSection = create("section", "seller-reviews");
  sellerReviewsSection.id = "seller-reviews";
  sellerReviewsSection.setAttribute("aria-labelledby", "seller-reviews-title");
  const sellerReviewsHead = create("div", "section-head");
  const sellerReviewsTitle = create("h2", "", "نظرها و اعتبار فروشگاه");
  sellerReviewsTitle.id = "seller-reviews-title";
  sellerReviewsHead.append(sellerReviewsTitle, create("span", "", "بازخورد خریداران تأییدشده"));
  const sellerReviewsPanel = create("article", "panel");
  sellerReviewsPanel.append(create("p", "panel-sub", "فقط سفارش‌هایی که خریدار دریافت کالا را صریحاً تأیید کرده باشد امکان ثبت نظر دارند؛ تأیید خودکار جای رضایت خریدار نیست."));
  const sellerReviewsStatus = create("p", "form-status", "برای دیدن نظرها، ابتدا فروشگاهت را انتخاب کن.");
  sellerReviewsStatus.id = "seller-reviews-status";
  sellerReviewsStatus.setAttribute("role", "status");
  const sellerReviewsList = create("div", "seller-reviews-list");
  sellerReviewsList.id = "seller-reviews-list";
  sellerReviewsPanel.append(sellerReviewsStatus, sellerReviewsList);
  sellerReviewsSection.append(sellerReviewsHead, sellerReviewsPanel);
  if (main && !document.getElementById("seller-reviews")) main.append(sellerReviewsSection);
  const reviewsRoom = roomPanels.get("room-orders");
  if (reviewsRoom) {
    reviewsRoom.append(sellerReviewsSection);
    sectionRoom.set("seller-reviews", "room-orders");
    if (window.location.hash === "#seller-reviews") {
      activateRoom("room-orders");
      window.requestAnimationFrame(() => sellerReviewsSection.scrollIntoView({ block: "start" }));
    }
  }

  async function loadSellerReviews(tenantId, generation) {
    sellerReviewsList.replaceChildren();
    if (!hasWorkspaceCapability("canReadOrders")) {
      sellerReviewsList.append(create("div", "empty", "با دسترسی فعلی نمی‌تونی نظرهای سفارش‌ها رو ببینی."));
      setStatus(sellerReviewsStatus, "مجوز سفارش‌خوانی برای این بخش در دسترس نیست.");
      return;
    }
    setStatus(sellerReviewsStatus, "داریم نظرهای ثبت‌شده رو بارگذاری می‌کنیم…");
    try {
      const result = await settingsRequest("/store/reviews?tenantId=" + encodeURIComponent(tenantId));
      if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
      const reviews = Array.isArray(result.reviews) ? result.reviews : [];
      if (!reviews.length) {
        sellerReviewsList.append(create("div", "empty", "هنوز نظری برای سفارش‌های این فروشگاه ثبت نشده است."));
        setStatus(sellerReviewsStatus, "نظرها پس از تأیید صریح دریافت کالا توسط خریدار نمایش داده می‌شن.");
        return;
      }
      setStatus(sellerReviewsStatus, reviews.length + " نظر ثبت‌شده برای این فروشگاه.");
      for (const review of reviews) {
        const card = create("article", "panel");
        const heading = create("h3", "", "خریدار تأییدشده");
        const date = create("p", "panel-sub", review.submittedAt ? new Date(review.submittedAt).toLocaleString("fa-IR") : "");
        const ratings = create("p", "panel-sub",
          "کیفیت: " + review.productQuality + " از ۵ · تطابق توضیحات: " + review.descriptionAccuracy +
          " از ۵ · ارتباط: " + review.sellerCommunication + " از ۵ · تحویل: " + review.deliveryExperience + " از ۵");
        const text = create("p", "", typeof review.reviewText === "string" ? review.reviewText : "خریدار متنی ثبت نکرده است.");
        card.append(heading, date, ratings, text);
        if (typeof review.sellerResponse === "string" && review.sellerResponse.length) {
          const responseLabel = create("p", "panel-sub", "پاسخ فروشگاه");
          const responseText = create("p", "", review.sellerResponse);
          card.append(responseLabel, responseText);
        } else if (hasWorkspaceCapability("canUpdateOrders")) {
          const form = create("form", "mvp-form");
          const label = create("label", "", "پاسخ عمومی فروشگاه");
          const input = create("textarea");
          input.name = "responseText";
          input.maxLength = 1200;
          input.rows = 3;
          input.required = true;
          label.append(input);
          const submit = create("button", "action-button", "ثبت پاسخ");
          submit.type = "submit";
          const status = create("p", "form-status");
          status.setAttribute("role", "status");
          form.append(label, submit, status);
          form.addEventListener("submit", async event => {
            event.preventDefault();
            submit.disabled = true;
            try {
              await settingsRequest("/store/reviews/" + encodeURIComponent(review.reviewId) +
                "/respond?tenantId=" + encodeURIComponent(tenantId), "POST", {
                  responseText: input.value.trim(),
                  idempotencyKey: "seller-review:" + crypto.randomUUID()
                });
              setStatus(status, "پاسخ فروشگاه ثبت شد.", "success");
              await loadSellerReviews(tenantId, generation);
            } catch (error) {
              setStatus(status, error?.message === "review_response_already_used"
                ? "برای این نظر قبلاً پاسخ ثبت شده است."
                : "پاسخ ثبت نشد؛ دوباره تلاش کن.", "error");
              submit.disabled = false;
            }
          });
          card.append(form);
        } else {
          card.append(create("p", "mvp-hint", "با دسترسی فعلی می‌تونی نظرها رو ببینی؛ ثبت پاسخ به مجوز ویرایش سفارش نیاز داره."));
        }
        sellerReviewsList.append(card);
      }
    } catch (error) {
      if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
      setStatus(sellerReviewsStatus, error?.message === "session_required"
        ? "برای دیدن نظرها وارد حساب فروشگاهت شو."
        : "بارگذاری نظرها انجام نشد؛ دوباره تلاش کن.", "error");
    }
  }

  async function loadSellerSettings() {
    const tenantId = workspaceSelect?.value;
    const generation = ++settingsGeneration;
    if (!tenantId || !profileForm) {
      activeTenantId = null;
      clearProfileFields();
      receivingForm?.reset();
      receivingForm?.querySelectorAll("input,select").forEach(control => { control.disabled = true; });
      const receivingSave = receivingForm?.querySelector('button[type="submit"]');
      if (receivingSave) receivingSave.disabled = true;
      setStatus(receivingStatus, "برای مشاهده چطور پولت رو می‌گیری؟، ابتدا یک فروشگاه انتخاب کنید.");
      setStatus(profileStatus, "برای مشاهده تنظیمات، ابتدا یک فروشگاه انتخاب کنید.");
      setStatus(membersStatus, "");
      membersList?.replaceChildren(create("div", "empty", "برای مشاهده اعضا، ابتدا یک فروشگاه انتخاب کنید."));
      sellerReviewsList?.replaceChildren(create("div", "empty", "برای مشاهده نظرها، ابتدا یک فروشگاه انتخاب کنید."));
      setStatus(sellerReviewsStatus, "");
      return;
    }

    activeTenantId = tenantId;
    void loadSellerReviews(tenantId, generation);
    depositTermsBody.textContent = "";
    setStatus(depositTermsStatus, "داریم شرایط رو می‌گیریم…");
    void settingsRequest(tenantPath("/commission/policy")).then(result => {
      if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
      const policy = result?.policy;
      if (!policy || typeof policy.termsText !== "string" || policy.version !== "rinovyx-flat-7-percent-universal-categories-v6") {
        throw new Error("commission_policy_unavailable");
      }
      depositTermsBody.textContent = policy.termsText;
      setStatus(depositTermsStatus, policy.acceptedAt
        ? "شرایط کارمزد ۷٪ رینوویکس برای این فروشگاه ثبت شده. قرارداد کامل همکاری، مرحله جداگانه‌ای داره."
        : "شرایط کارمزد ۷٪ رینوویکس آماده‌ست. پذیرش این شرایط با قرارداد کامل همکاری یکی نیست.");
    }).catch(error => {
      if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
      setStatus(depositTermsStatus, error?.message === "session_required"
        ? "برای دیدن شرایط، وارد حساب فروشگاهت شو."
        : "نتونستیم شرایط رو بارگذاری کنیم؛ دوباره تلاش کن.", "error");
    });
    if (receivingForm) {
      receivingForm.reset();
      receivingForm.querySelectorAll("input,select").forEach(control => { control.disabled = true; });
      const save = receivingForm.querySelector("button[type=submit]");
      if (save) save.disabled = true;
      setStatus(receivingStatus, "داریم روش دریافتت رو می‌گیریم…");
      void settingsRequest(tenantPath("/store/receiving-details")).then(result => {
        if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
        if (result?.configured && result.details) {
          receivingMethod.value = result.details.method;
          setStatus(receivingStatus, result.details.method === "card_to_card"
            ? "روش کارت‌به‌کارت ثبت شده است؛ شماره کارت ثبت‌شده با چهار رقم پایانی " + result.details.cardLastFour + " مشخص می‌شود."
            : result.details.method === "iban_transfer"
              ? "روش واریز به شبا ثبت شده است؛ چهار رقم پایانی شبا " + result.details.ibanLastFour + " است."
              : "چطور پولت رو می‌گیری؟ نقدی هنگام تحویل ثبت شده است.");
        } else {
          setStatus(receivingStatus, "هنوز چطور پولت رو می‌گیری؟ وجهی ثبت نشده است.");
        }
        receivingForm.querySelectorAll("input,select").forEach(control => { control.disabled = !canManageSettings; });
        receivingMethod.dispatchEvent(new Event("change"));
        const save = receivingForm.querySelector("button[type=submit]");
        if (save) save.disabled = !canManageSettings;
      }).catch(() => {
        if (generation === settingsGeneration && activeTenantId === tenantId) setStatus(receivingStatus, "وضعیت چطور پولت رو می‌گیری؟ بارگذاری نشد؛ بعداً دوباره تلاش کنید.", "error");
      });
    }
    const canManageSettings = hasWorkspaceCapability("canManageStoreSettings");
    const canReadMembers = hasWorkspaceCapability("canReadMembers");
    const canManageMembers = hasWorkspaceCapability("canManageMembers");
    clearProfileFields();
    setStatus(profileStatus, "داریم اطلاعات فروشگاهت رو می‌گیریم…");
    setStatus(membersStatus, "");
    membersList.replaceChildren(create("div", "empty", "داریم اعضا رو میاریم…"));

    const memberRequest = canReadMembers
      ? settingsRequest(tenantPath("/tenant/members"))
      : Promise.resolve(null);
    const [profileResult, memberResult] = await Promise.allSettled([
      settingsRequest(tenantPath("/store/profile")),
      memberRequest
    ]);
    if (generation !== settingsGeneration || activeTenantId !== tenantId) return;

    if (profileResult.status === "fulfilled" && profileResult.value?.store) {
      const store = profileResult.value.store;
      for (const [key, value] of Object.entries({
        name: store.name,
        businessDescription: store.businessDescription,
        publicBusinessEmail: store.publicBusinessEmail,
        publicBusinessPhone: store.publicBusinessPhone,
        websiteUrl: store.websiteUrl,
        currencyCode: store.currencyCode,
        timezone: store.timezone
      })) {
        const input = profileForm.elements.namedItem(key);
        if (input && key === "timezone" && value && !Array.from(input.options).some(option => option.value === value)) {
          const option = create("option", "", String(value));
          option.value = String(value);
          input.append(option);
        }
        if (input) input.value = key === "timezone" && !value ? detectedTimezone : value ?? "";
      }
      profileForm.querySelectorAll("input,select,textarea").forEach(control => {
        control.disabled = !canManageSettings;
      });
      const currencyField = profileForm.elements.namedItem("currencyCode");
      if (currencyField) {
        currencyField.readOnly = true;
        currencyField.disabled = !canManageSettings;
      }
      const save = profileForm.querySelector('button[type="submit"]');
      if (save) save.disabled = !canManageSettings;
      setStatus(profileStatus, canManageSettings
        ? "اطلاعات فروشگاهت آماده‌ست."
        : "می‌تونی اطلاعات رو ببینی؛ برای تغییرش باید مدیر یا مالک فروشگاه باشی.");
    } else {
      clearProfileFields();
      const error = profileResult.status === "rejected" ? profileResult.reason : null;
      setStatus(profileStatus, error?.message === "request_failed"
        ? "اطلاعات نیومد؛ اتصال اینترنتت رو بررسی کن."
        : "برای دیدن این بخش باید عضو فعال فروشگاه باشی.", "error");
    }

    if (!canReadMembers) {
      membersList.replaceChildren(create("div", "empty", "با دسترسی فعلی نمی‌تونی فهرست اعضا رو ببینی."));
      setStatus(membersStatus, "مجوز مشاهده اعضای فروشگاه در دسترس نیست.");
    } else if (memberResult.status === "fulfilled" && Array.isArray(memberResult.value?.members)) {
      renderMembers(memberResult.value.members);
      setStatus(membersStatus, canManageMembers
        ? "فعلاً امکان مدیریت اعضا فعال نیست."
        : "فعلاً فقط می‌تونی فهرست اعضا رو ببینی.");
    } else {
      membersList.replaceChildren(create("div", "empty", "فهرست اعضا بارگذاری نشد."));
      const error = memberResult.status === "rejected" ? memberResult.reason : null;
      setStatus(membersStatus, error?.message === "request_failed"
        ? "نتونستیم اعضا رو بارگذاری کنیم."
        : "مجوز مشاهده اعضای فروشگاه در دسترس نیست.", "error");
    }
  }

  function renderMembers(members) {
    membersList.replaceChildren();
    if (!members.length) {
      membersList.append(create("div", "empty", "عضوی برای نمایش وجود ندارد."));
      return;
    }
    const roles = Object.freeze({ owner: "مالک", admin: "مدیر", manager: "مدیر اجرایی", editor: "ویرایشگر", viewer: "مشاهده‌گر" });
    const statuses = Object.freeze({ active: "فعال", suspended: "معلق", removed: "حذف‌شده" });
    for (const member of members) {
      const roleLabel = typeof member?.role === "string" && Object.hasOwn(roles, member.role)
        ? roles[member.role] : "عضو";
      const statusLabel = typeof member?.status === "string" && Object.hasOwn(statuses, member.status)
        ? statuses[member.status] : "نامشخص";
      const row = create("article", "seller-member-row");
      const details = create("div", "seller-member-details");
      details.append(create("strong", "", roleLabel + " · " + statusLabel));
      row.append(details);
      membersList.append(row);
    }
  }

  const updateReceivingFields = () => {
    const method = receivingMethod?.value;
    const bankMethod = method === "card_to_card" || method === "iban_transfer";
    if (receivingHolder) {
      receivingHolder.closest("label").hidden = !bankMethod;
      receivingHolder.required = bankMethod;
      if (!bankMethod) receivingHolder.value = "";
    }
    if (receivingCard) {
      receivingCard.closest("label").hidden = method !== "card_to_card";
      receivingCard.required = method === "card_to_card";
      if (method !== "card_to_card") receivingCard.value = "";
    }
    if (receivingIban) {
      receivingIban.closest("label").hidden = method !== "iban_transfer";
      receivingIban.required = method === "iban_transfer";
      if (method !== "iban_transfer") receivingIban.value = "";
    }
  };
  receivingMethod?.addEventListener("change", updateReceivingFields);
  updateReceivingFields();
  receivingForm?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!activeTenantId || !hasWorkspaceCapability("canManageStoreSettings")) return;
    const tenantId = activeTenantId;
    const generation = settingsGeneration;
    const button = receivingForm.querySelector('button[type="submit"]');
    button.disabled = true;
    setStatus(receivingStatus, "داریم اطلاعاتت رو امن ذخیره می‌کنیم…");
    const method = receivingMethod.value;
    const body = { method };
    if (method !== "cash_on_handoff") {
      body.accountHolderName = valueOf(receivingForm, "accountHolderName");
      if (method === "card_to_card") body.cardNumber = valueOf(receivingForm, "cardNumber");
      if (method === "iban_transfer") body.iban = valueOf(receivingForm, "iban");
    }
    try {
      const result = await settingsRequest("/store/receiving-details?tenantId=" + encodeURIComponent(tenantId), "PATCH", body);
      if (generation === settingsGeneration && activeTenantId === tenantId) {
        receivingForm.reset();
        updateReceivingFields();
        setStatus(receivingStatus, result.method === "card_to_card"
          ? "اطلاعات کارتت امن ذخیره شد؛ چهار رقم آخر: " + result.cardLastFour
          : result.method === "iban_transfer"
            ? "اطلاعات شبات امن ذخیره شد؛ چهار رقم آخر: " + result.ibanLastFour
            : "چطور پولت رو می‌گیری؟ نقدی هنگام تحویل ذخیره شد.", "success");
      }
    } catch (error) {
      const message = error?.message === "receiving_details_encryption_unavailable"
        ? "ذخیره امن فعلاً آماده نیست؛ تنظیمات امنیتی سرویس کامل نشده."
        : error?.message === "tenant_not_found" ? "دسترسی به این فروشگاه تأیید نشد."
          : "اطلاعات درست نیست یا ذخیره نشد؛ شماره کارت یا شبا رو بررسی کن.";
      if (generation === settingsGeneration && activeTenantId === tenantId) setStatus(receivingStatus, message, "error");
    } finally {
      if (generation === settingsGeneration && activeTenantId === tenantId) button.disabled = !hasWorkspaceCapability("canManageStoreSettings");
    }
  });
  profileForm?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!activeTenantId || !hasWorkspaceCapability("canManageStoreSettings")) return;
    const tenantId = activeTenantId;
    const generation = settingsGeneration;
    const button = profileForm.querySelector('button[type="submit"]');
    button.disabled = true;
    setStatus(profileStatus, "داریم تغییرات رو ذخیره می‌کنیم…");
    const body = {
      name: valueOf(profileForm, "name"),
      businessDescription: valueOf(profileForm, "businessDescription") || null,
      publicBusinessEmail: valueOf(profileForm, "publicBusinessEmail") || null,
      publicBusinessPhone: valueOf(profileForm, "publicBusinessPhone") || null,
      websiteUrl: valueOf(profileForm, "websiteUrl") || null,
      timezone: valueOf(profileForm, "timezone")
    };
    try {
      await settingsRequest("/store/profile?tenantId=" + encodeURIComponent(tenantId), "PATCH", body);
      if (generation === settingsGeneration && activeTenantId === tenantId) setStatus(profileStatus, "اطلاعات فروشگاهت ذخیره شد.", "success");
    } catch (error) {
      const message = error?.message === "invalid_store_currency" ? "واحد پول درست نیست."
        : error?.message === "invalid_website_url" ? "نشانی وب‌سایت باید با http یا https و بدون اطلاعات ورود باشد."
        : error?.message === "invalid_store_timezone" ? "ساعت محلی فروشگاه معتبر انتخاب کنید."
        : error?.message === "tenant_settings_manage_denied" ? "با دسترسی فعلی نمی‌تونی این تنظیمات رو تغییر بدی."
        : "ذخیره انجام نشد؛ ممکن است تغییر ارز پس از ثبت سهم رینوویکس قفل شده باشد.";
      if (generation === settingsGeneration && activeTenantId === tenantId) setStatus(profileStatus, message, "error");
    } finally {
      if (generation === settingsGeneration && activeTenantId === tenantId) {
        button.disabled = !hasWorkspaceCapability("canManageStoreSettings");
      }
    }
  });
  workspaceSelect?.addEventListener("change", loadSellerSettings);
  if (workspaceSelect) {
    const observer = new MutationObserver(() => {
      if (workspaceSelect.value && workspaceSelect.value !== activeTenantId) void loadSellerSettings();
    });
    observer.observe(workspaceSelect, { childList: true });
    if (workspaceSelect.value) void loadSellerSettings();
  }
})();