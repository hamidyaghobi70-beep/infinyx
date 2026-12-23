(() => {
  "use strict";
  const sidebar = document.querySelector(".sidebar");
  const nav = sidebar?.querySelector(".nav");
  const brand = sidebar?.querySelector(".brand");
  const crumb = document.querySelector(".topbar .crumb");
  if (!sidebar || !nav || !brand || nav.dataset.enhanced === "true") return;
  nav.dataset.enhanced = "true";
  nav.id = "seller-primary-nav";
  nav.setAttribute("aria-label", "مسیرهای پنل فروشندگان");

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
    const heading = create("h2", "", "تنظیمات حساب و دسترسی");
    heading.id = "seller-account-settings-title";
    header.append(heading, create("span", "", "اطلاعات فروشگاه و اعضای مجاز"));
    const grid = create("div", "seller-settings-grid");
    const profilePanel = create("article", "panel");
    profilePanel.append(create("h3", "", "اطلاعات عمومی فروشگاه"));
    profilePanel.append(create("p", "panel-sub", "اطلاعات تماس عمومی فقط برای نمایش تجاری فروشگاه است. اطلاعات محرمانه خریداران در این بخش قرار نمی‌گیرد."));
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
      field("معرفی کوتاه کسب‌وکار", "businessDescription", "textarea", 500),
      field("ایمیل عمومی", "publicBusinessEmail", "email", 254),
      field("تلفن عمومی", "publicBusinessPhone", "tel", 32),
      field("وب‌سایت", "websiteUrl", "url", 2048, "https://example.com"),
      field("کد ارز فروشگاه (ثابت)", "currencyCode", "text", 3, "IRR")
    );
    profileForm.elements.namedItem("currencyCode").readOnly = true;
    const timezoneLabel = create("label", "", "منطقه زمانی");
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
    const save = create("button", "action-button", "ذخیره اطلاعات فروشگاه");
    save.type = "submit";
    const profileStatus = create("p", "form-status", "برای بارگذاری اطلاعات، یک فروشگاه انتخاب کنید.");
    profileStatus.id = "seller-profile-status";
    profileStatus.setAttribute("role", "status");
    profileActions.append(save, profileStatus);
    profileForm.append(profileActions);
    profilePanel.append(create("p", "mvp-hint", "کد ارز پس از ثبت کالا یا رویداد مالی ممکن است قفل شود؛ برای جلوگیری از تغییر ناخواسته، این مقدار فقط‌خواندنی است."));
    profilePanel.append(profileForm);

    const membersPanel = create("article", "panel");
    membersPanel.append(create("h3", "", "اعضای فضای کاری"));
    membersPanel.append(create("p", "panel-sub", "نقش و وضعیت اعضا نمایش داده می‌شود. مدیریت فردی پس از فراهم‌شدن نام معتبر و قابل‌تشخیص هر عضو فعال خواهد شد."));
    const membersList = create("div", "seller-members-list");
    membersList.id = "seller-members-list";
    membersList.append(create("div", "empty", "برای مشاهده اعضا، یک فروشگاه انتخاب کنید."));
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
    settingsLink.append(create("span", "nav-icon", "⚙"), document.createTextNode("تنظیمات حساب"));
    nav.append(settingsLink);
  }

  const depositTermsSection = create("section", "seller-deposit-terms");
  depositTermsSection.id = "seller-deposit-terms";
  depositTermsSection.setAttribute("aria-labelledby", "seller-deposit-terms-title");
  const depositTermsHead = create("div", "section-head");
  const depositTermsTitle = create("h2", "", "شرایط بیعانه و کمیسیون فروشنده");
  depositTermsTitle.id = "seller-deposit-terms-title";
  depositTermsHead.append(depositTermsTitle, create("span", "", "بیعانه خرید و کمیسیون ثابت ۷٪"));
  const depositTermsPanel = create("article", "panel seller-deposit-terms-panel");
  const depositTermsIntro = create("p", "panel-sub", "رینوویکس پنل فروشندگی، ویترین و زیرساخت سفارش را بدون اشتراک ماهانه در اختیارت می‌گذارد. خریدار هنگام خرید ۷٪ مبلغ مبنای کالا را به رینوویکس می‌پردازد؛ پس از تأیید واقعی دریافت و ثبت `deposit_verified`، کل این مبلغ فوراً درآمد رینوویکس است. فروشنده ۹۳٪ باقیمانده را مستقیماً از خریدار می‌گیرد و بابت همان سفارش ۷٪ دوم نمی‌پردازد. تحویل و مهلت دو ساعته فقط برای وضعیت سفارش و رسیدگی به اعتراض است و زمان شناسایی درآمد را تغییر نمی‌دهد. متن زیر شرایط جاری همکاری است؛ پذیرش قرارداد مستقل پس از تکمیل احراز هویت و انتشار نسخه نهایی فعال می‌شود.");
  const depositTermsStatus = create("p", "form-status", "برای مشاهده نسخه قرارداد، ابتدا یک فروشگاه انتخاب کنید.");
  depositTermsStatus.id = "seller-deposit-terms-status";
  depositTermsStatus.setAttribute("role", "status");
  const depositTermsBody = create("pre", "seller-deposit-terms-body", "");
  depositTermsBody.id = "seller-deposit-terms-body";
  const depositTermsAcceptance = create("div", "seller-deposit-terms-acceptance");
  const depositTermsButton = create("button", "action-button", "پذیرش الکترونیکی قرارداد");
  depositTermsButton.type = "button";
  depositTermsButton.disabled = true;
  const depositTermsGate = create("p", "mvp-hint", "پذیرش قرارداد مستقل پس از تکمیل احراز هویت معتبر، تأیید شماره همراه با OTP و انتشار نسخه حقوقی نهایی فعال می‌شود. مشاهده این پیش‌نویس به معنی پذیرش قرارداد نیست.");
  depositTermsAcceptance.append(depositTermsButton, depositTermsGate);
  depositTermsPanel.append(depositTermsIntro, depositTermsStatus, depositTermsBody, depositTermsAcceptance);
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
  const receivingTitle = create("h2", "", "روش دریافت باقی‌مانده مبلغ سفارش");
  receivingTitle.id = "seller-receiving-details-title";
  receivingHead.append(receivingTitle, create("span", "", "پرداخت مستقیم ۹۳٪ هنگام تحویل"));
  const receivingPanel = create("article", "panel");
  receivingPanel.append(create("p", "panel-sub",
    "در نسخه اول، خریدار ۷٪ مبلغ مبنای کالا را به رینوویکس می‌پردازد و پس از تأیید واقعی دریافت، این مبلغ فوراً درآمد پلتفرم می‌شود. خریدار ۹۳٪ باقیمانده را مستقیماً به فروشنده می‌پردازد. این بخش فقط روش دریافت مستقیم فروشنده را ثبت می‌کند؛ کیف پول یا انتقال بانکی خودکار رینوویکس برای سهم فروشنده وجود ندارد."));
  const receivingSettingsForm = create("form", "mvp-form");
  receivingSettingsForm.id = "seller-receiving-details-form";
  const methodLabel = create("label", "", "روش دریافت");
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
    "اطلاعات بانکی به‌صورت رمزنگاری‌شده نگهداری می‌شود و در پنل فقط چهار رقم پایانی نمایش داده خواهد شد. برای تغییر اطلاعات بانکی باید مقدار جدید را دوباره وارد کنید.");
  const receivingActions = create("div", "wide");
  const receivingSave = create("button", "action-button", "ذخیره روش دریافت");
  receivingSave.type = "submit";
  const receivingStatusNode = create("p", "form-status", "برای مشاهده وضعیت، ابتدا یک فروشگاه انتخاب کنید.");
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
  receivingLink.append(create("span", "nav-icon", "٪"), document.createTextNode("روش دریافت وجه"));

  const groups = [
    { title: "نمای کلی", links: ["#overview"] },
    { title: "مدیریت فروشگاه", links: ["#storefront-management", "#product-workflow", "#order-workflow", "#customer-workflow", "#followup-workflow"] },
    { title: "رشد کسب‌وکار", links: ["#marketing-agent", "#growth-engine"] },
    { title: "مالی", links: ["#commission-workflow", "#seller-deposit-terms", "#seller-receiving-details"] },
    { title: "حساب و دسترسی", links: ["#seller-account-settings"] }
  ];
  const existing = new Map(Array.from(nav.querySelectorAll("a[href^='#']")).map(link => [link.getAttribute("href"), link]));
  existing.set("#seller-deposit-terms", depositTermsLink);
  existing.set("#seller-receiving-details", receivingLink);
  for (const link of existing.values()) link.remove();
  for (const group of groups) {
    const links = group.links.map(href => existing.get(href)).filter(Boolean);
    if (!links.length) continue;
    const section = document.createElement("div");
    section.className = "seller-nav-group";
    const heading = document.createElement("div");
    heading.className = "seller-nav-group-title";
    heading.textContent = group.title;
    section.append(heading, ...links);
    nav.append(section);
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
    menu.replaceChildren(glyph, document.createTextNode(open ? " بستن مسیرها" : " مسیرهای پنل"));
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

  const activate = link => {
    if (!link) return;
    nav.querySelectorAll("a").forEach(item => {
      const active = item === link;
      item.classList.toggle("active", active);
      if (active) item.setAttribute("aria-current", "location");
      else item.removeAttribute("aria-current");
    });
    if (crumb) {
      const parts = Array.from(crumb.childNodes).filter(node => node.nodeType === Node.TEXT_NODE);
      if (parts.length) parts[parts.length - 1].textContent = " " + link.textContent.trim();
    }
  };

  nav.addEventListener("click", event => {
    const link = event.target.closest("a[href^='#']");
    if (!link) return;
    activate(link);
    setMenuOpen(false);
  });

  const observed = [];
  for (const link of existing.values()) {
    const section = document.querySelector(link.getAttribute("href"));
    if (section) observed.push({ link, section });
  }
  if ("IntersectionObserver" in window && observed.length) {
    const observer = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (!visible) return;
      const match = observed.find(item => item.section === visible.target);
      if (match) activate(match.link);
    }, { rootMargin: "-18% 0px -68% 0px", threshold: [0, .15, .35, .6] });
    observed.forEach(item => observer.observe(item.section));
  }

  const initial = existing.get(window.location.hash) || existing.get("#overview");
  activate(initial);
  window.addEventListener("hashchange", () => activate(existing.get(window.location.hash)));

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
      setStatus(receivingStatus, "برای مشاهده روش دریافت، ابتدا یک فروشگاه انتخاب کنید.");
      setStatus(profileStatus, "برای مشاهده تنظیمات، ابتدا یک فروشگاه انتخاب کنید.");
      setStatus(membersStatus, "");
      membersList?.replaceChildren(create("div", "empty", "برای مشاهده اعضا، ابتدا یک فروشگاه انتخاب کنید."));
      return;
    }

    activeTenantId = tenantId;
    depositTermsBody.textContent = "";
    setStatus(depositTermsStatus, "در حال دریافت نسخه جاری قرارداد…");
    void settingsRequest(tenantPath("/commission/policy")).then(result => {
      if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
      const policy = result?.policy;
      if (!policy || typeof policy.termsText !== "string" || policy.version !== "rinovyx-flat-7-percent-universal-categories-v3") {
        throw new Error("commission_policy_unavailable");
      }
      depositTermsBody.textContent = policy.termsText;
      setStatus(depositTermsStatus, policy.acceptedAt
        ? "پذیرش سیاست بیعانه و کمیسیون ۷٪ برای این فروشگاه ثبت شده است. پذیرش مستقل قرارداد بیعانه همچنان جداگانه لازم است."
        : "نسخه شرایط بیعانه و کمیسیون ۷٪ بارگذاری شد؛ پذیرش سیاست و قرارداد همکاری باید جداگانه ثبت شوند.");
    }).catch(error => {
      if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
      setStatus(depositTermsStatus, error?.message === "session_required"
        ? "برای مشاهده قرارداد، وارد حساب فروشندگی شوید."
        : "نسخه جاری قرارداد دریافت نشد؛ بعداً دوباره تلاش کنید.", "error");
    });
    if (receivingForm) {
      receivingForm.reset();
      receivingForm.querySelectorAll("input,select").forEach(control => { control.disabled = true; });
      const save = receivingForm.querySelector("button[type=submit]");
      if (save) save.disabled = true;
      setStatus(receivingStatus, "در حال دریافت روش ثبت‌شده…");
      void settingsRequest(tenantPath("/store/receiving-details")).then(result => {
        if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
        if (result?.configured && result.details) {
          receivingMethod.value = result.details.method;
          setStatus(receivingStatus, result.details.method === "card_to_card"
            ? "روش کارت‌به‌کارت ثبت شده است؛ شماره کارت ثبت‌شده با چهار رقم پایانی " + result.details.cardLastFour + " مشخص می‌شود."
            : result.details.method === "iban_transfer"
              ? "روش واریز به شبا ثبت شده است؛ چهار رقم پایانی شبا " + result.details.ibanLastFour + " است."
              : "روش دریافت نقدی هنگام تحویل ثبت شده است.");
        } else {
          setStatus(receivingStatus, "هنوز روش دریافت وجهی ثبت نشده است.");
        }
        receivingForm.querySelectorAll("input,select").forEach(control => { control.disabled = !canManageSettings; });
        receivingMethod.dispatchEvent(new Event("change"));
        const save = receivingForm.querySelector("button[type=submit]");
        if (save) save.disabled = !canManageSettings;
      }).catch(() => {
        if (generation === settingsGeneration && activeTenantId === tenantId) setStatus(receivingStatus, "وضعیت روش دریافت بارگذاری نشد؛ بعداً دوباره تلاش کنید.", "error");
      });
    }
    const canManageSettings = hasWorkspaceCapability("canManageStoreSettings");
    const canReadMembers = hasWorkspaceCapability("canReadMembers");
    const canManageMembers = hasWorkspaceCapability("canManageMembers");
    clearProfileFields();
    setStatus(profileStatus, "در حال دریافت اطلاعات فروشگاه…");
    setStatus(membersStatus, "");
    membersList.replaceChildren(create("div", "empty", "در حال دریافت فهرست اعضا…"));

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
        ? "اطلاعات فروشگاه بارگذاری شد."
        : "اطلاعات فروشگاه فقط برای مشاهده در دسترس است؛ تغییرات نیازمند مجوز مدیر یا مالک است.");
    } else {
      clearProfileFields();
      const error = profileResult.status === "rejected" ? profileResult.reason : null;
      setStatus(profileStatus, error?.message === "request_failed"
        ? "دریافت اطلاعات ممکن نشد؛ اتصال را بررسی کنید."
        : "برای مشاهده اطلاعات فروشگاه، عضویت فعال و مجوز خواندن لازم است.", "error");
    }

    if (!canReadMembers) {
      membersList.replaceChildren(create("div", "empty", "فهرست اعضا برای نقش فعلی قابل مشاهده نیست."));
      setStatus(membersStatus, "مجوز مشاهده اعضای فضای کاری در دسترس نیست.");
    } else if (memberResult.status === "fulfilled" && Array.isArray(memberResult.value?.members)) {
      renderMembers(memberResult.value.members);
      setStatus(membersStatus, canManageMembers
        ? "برای جلوگیری از انتخاب اشتباه، مدیریت اعضا تا فراهم‌شدن نام معتبر هر عضو غیرفعال است."
        : "فهرست اعضا فقط برای مشاهده در دسترس است.");
    } else {
      membersList.replaceChildren(create("div", "empty", "فهرست اعضا دریافت نشد."));
      const error = memberResult.status === "rejected" ? memberResult.reason : null;
      setStatus(membersStatus, error?.message === "request_failed"
        ? "دریافت اعضا انجام نشد."
        : "مجوز مشاهده اعضای فضای کاری در دسترس نیست.", "error");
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
    setStatus(receivingStatus, "در حال ذخیره امن اطلاعات…");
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
          ? "اطلاعات کارت به‌صورت رمزنگاری‌شده ذخیره شد؛ چهار رقم پایانی: " + result.cardLastFour
          : result.method === "iban_transfer"
            ? "اطلاعات شبا به‌صورت رمزنگاری‌شده ذخیره شد؛ چهار رقم پایانی: " + result.ibanLastFour
            : "روش دریافت نقدی هنگام تحویل ذخیره شد.", "success");
      }
    } catch (error) {
      const message = error?.message === "receiving_details_encryption_unavailable"
        ? "ذخیره امن فعلاً فعال نیست؛ کلید رمزنگاری محیط سرویس پیکربندی نشده است."
        : error?.message === "tenant_not_found" ? "دسترسی به این فروشگاه تأیید نشد."
          : "اطلاعات معتبر نیست یا ذخیره انجام نشد؛ شماره کارت و شبا را بررسی کنید.";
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
    setStatus(profileStatus, "در حال ذخیره تغییرات…");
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
      if (generation === settingsGeneration && activeTenantId === tenantId) setStatus(profileStatus, "اطلاعات فروشگاه با موفقیت ذخیره شد.", "success");
    } catch (error) {
      const message = error?.message === "invalid_store_currency" ? "کد ارز معتبر نیست."
        : error?.message === "invalid_website_url" ? "نشانی وب‌سایت باید با http یا https و بدون اطلاعات ورود باشد."
        : error?.message === "invalid_store_timezone" ? "منطقه زمانی معتبر انتخاب کنید."
        : error?.message === "tenant_settings_manage_denied" ? "نقش شما اجازه تغییر تنظیمات فروشگاه را ندارد."
        : "ذخیره انجام نشد؛ ممکن است تغییر ارز پس از ثبت مالی قفل شده باشد.";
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