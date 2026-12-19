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
    const heading = create("h2", "", "تنظیمات حساب و اعضا");
    heading.id = "seller-account-settings-title";
    header.append(heading, create("span", "", "اطلاعات فروشگاه و اعضای تیم"));
    const grid = create("div", "seller-settings-grid");
    const profilePanel = create("article", "panel");
    profilePanel.append(create("h3", "", "اطلاعات فروشگاه"));
    profilePanel.append(create("p", "panel-sub", "اطلاعات تماس این بخش برای نمایش عمومی فروشگاهته. اطلاعات محرمانه خریدارها اینجا نمایش داده نمی‌شه."));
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
      field("اسم فروشگاه", "name", "text", 160),
      field("درباره کسب‌وکارت", "businessDescription", "textarea", 500),
      field("ایمیل عمومی", "publicBusinessEmail", "email", 254),
      field("تلفن عمومی", "publicBusinessPhone", "tel", 32),
      field("وب‌سایت", "websiteUrl", "url", 2048, "https://example.com"),
      field("ارز فروشگاه (ثابت)", "currencyCode", "text", 3, "IRR")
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
    timezoneLabel.append(timezone);
    profileForm.append(timezoneLabel);
    const profileActions = create("div", "wide");
    const save = create("button", "action-button", "ذخیره تغییرات");
    save.type = "submit";
    const profileStatus = create("p", "form-status", "برای بارگذاری اطلاعات، یک فروشگاه انتخاب کنید.");
    profileStatus.id = "seller-profile-status";
    profileStatus.setAttribute("role", "status");
    profileActions.append(save, profileStatus);
    profileForm.append(profileActions);
    profilePanel.append(create("p", "mvp-hint", "بعد از ثبت محصول یا رویداد مالی، ممکنه ارز فروشگاه قفل بشه؛ برای همین این گزینه فقط قابل مشاهده‌ست."));
    profilePanel.append(profileForm);

    const membersPanel = create("article", "panel");
    membersPanel.append(create("h3", "", "اعضای تیم"));
    membersPanel.append(create("p", "panel-sub", "اینجا می‌تونی نقش و وضعیت اعضای تیمت رو ببینی. مدیریت جداگانه اعضا بعداً فعال می‌شه."));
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
    settingsLink.append(create("span", "nav-icon", "⚙"), document.createTextNode("تنظیمات حساب"));
    nav.append(settingsLink);
  }

  if (main && !document.getElementById("seller-review-management")) {
    const section = create("section", "seller-review-management");
    section.id = "seller-review-management";
    section.setAttribute("aria-labelledby", "seller-review-management-title");
    const header = create("div", "section-head");
    const heading = create("h2", "", "نظرهای خریدارها");
    heading.id = "seller-review-management-title";
    header.append(heading, create("span", "", "نظرهای خریدارها رو ببین و جواب بده"));
    const panel = create("article", "panel");
    panel.append(create("p", "panel-sub", "فقط نظرهای مربوط به سفارش‌های همین فروشگاه نمایش داده می‌شن. جوابت بعد از ثبت برای همه قابل دیدنه و دیگه نمی‌تونی ویرایشش کنی یا پاکش کنی."));
    const status = create("p", "form-status", "برای دیدن نظرها، اول فروشگاهت رو انتخاب کن.");
    status.id = "seller-review-status";
    status.setAttribute("role", "status");
    const list = create("div", "seller-review-list");
    list.id = "seller-review-list";
    list.append(create("div", "empty", "برای دیدن نظرها، اول فروشگاهت رو انتخاب کن."));
    panel.append(status, list);
    section.append(header, panel);
    const settings = document.getElementById("seller-account-settings");
    if (settings?.parentNode) settings.insertAdjacentElement("afterend", section);
    else main.append(section);
    const link = create("a");
    link.href = "#seller-review-management";
    link.append(create("span", "nav-icon", "★"), document.createTextNode("نظرهای خریدارها"));
    nav.append(link);
  }

  const navigationGroups = [
    { title: "نمای کلی", links: [
      ["#overview", "داشبورد", "⌂"],
      ["#seller-quickstart", "شروع سریع", "✦"],
      ["#workspace-onboarding", "ساخت فروشگاه", "＋"]
    ]},
    { title: "مدیریت فروشگاه", links: [
      ["#storefront-management", "فروشگاه مستقل", "▣"],
      ["#product-workflow", "محصولات و موجودی", "◇"],
      ["#orders", "نمای کلی سفارش", "▤"],
      ["#order-workflow", "سفارش‌ها", "＋"],
      ["#seller-review-management", "نظرهای خریدارها", "★"]
    ]},
    { title: "مشتریان و عملیات", links: [
      ["#customers", "شاخص‌های مشتریان", "♙"],
      ["#customer-workflow", "مشتریان و فرصت‌ها", "♧"],
      ["#followups", "پیگیری‌های مشتریان", "◷"],
      ["#followup-workflow", "ثبت پیگیری", "＋"]
    ]},
    { title: "رشد و بازاریابی", links: [
      ["#acquisition-performance", "عملکرد جذب و تبدیل", "↗"],
      ["#marketing-agent", "عامل بازاریابی هوشمند", "✧"],
      ["#sales-assistant", "دستیار پاسخ‌گویی", "✉"],
      ["#growth-engine", "رشد و معرفی فروشگاه", "⌁"]
    ]},
    { title: "مالی و حساب", links: [
      ["#commission-workflow", "صورتحساب پورسانت", "٪"],
      ["#seller-account-settings", "تنظیمات حساب و اعضا", "⚙"]
    ]}
  ];
  const existing = new Map();
  const previousLinks = new Map(
    Array.from(nav.querySelectorAll("a[href^='#']")).map(link => [link.getAttribute("href"), link])
  );
  const navGroups = [];
  for (const group of navigationGroups) {
    const links = [];
    for (const [href, label, glyph] of group.links) {
      const target = document.getElementById(href.slice(1));
      if (!target) continue;
      const link = previousLinks.get(href) || create("a");
      link.href = href;
      link.replaceChildren();
      const icon = create("span", "nav-icon", glyph);
      icon.setAttribute("aria-hidden", "true");
      link.append(icon, document.createTextNode(label));
      existing.set(href, link);
      links.push(link);
    }
    if (!links.length) continue;
    const section = create("div", "seller-nav-group");
    const heading = create("div", "seller-nav-group-title", group.title);
    section.append(heading, ...links);
    navGroups.push(section);
  }
  nav.replaceChildren(...navGroups);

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

  // Single-page workspace mode: show only the section selected in the sidebar.
  const singleViewStyle = document.createElement("style");
  singleViewStyle.textContent = [
    "main.rinovyx-single-view > :not(.topbar):not([data-rinovyx-active-view]){display:none!important}",
    "main.rinovyx-single-view > [data-rinovyx-active-view]{display:block!important}",
    "main.rinovyx-single-view > .topbar{display:flex!important}",
    "main.rinovyx-single-view .rinovyx-subview-container > :not([data-rinovyx-active-branch]){display:none!important}",
    "main.rinovyx-single-view .rinovyx-subview-container > [data-rinovyx-active-branch]{display:block!important}"
  ].join("\\n");
  document.head.append(singleViewStyle);
  const showOnlyView = link => {
    if (!main || !link) return;
    const target = document.getElementById(link.getAttribute("href").slice(1));
    if (!target || !main.contains(target)) return;
    main.classList.add("rinovyx-single-view");

    // Clear the previous nested path before selecting the next workspace view.
    main.querySelectorAll(".rinovyx-subview-container").forEach(node => node.classList.remove("rinovyx-subview-container"));
    main.querySelectorAll("[data-rinovyx-active-branch]").forEach(node => node.removeAttribute("data-rinovyx-active-branch"));

    // The selected section may be nested inside a larger section; reveal its full ancestor path.
    let rootView = target;
    while (rootView.parentElement && rootView.parentElement !== main) rootView = rootView.parentElement;
    let branch = target;
    let parent = target.parentElement;
    while (parent && parent !== main) {
      parent.classList.add("rinovyx-subview-container");
      branch.setAttribute("data-rinovyx-active-branch", "");
      for (const child of parent.children) child.setAttribute("aria-hidden", child === branch ? "false" : "true");
      branch = parent;
      parent = parent.parentElement;
    }

    for (const child of main.children) {
      const keep = child === rootView || child.classList.contains("topbar");
      child.toggleAttribute("data-rinovyx-active-view", child === rootView);
      child.setAttribute("aria-hidden", keep ? "false" : "true");
    }
    // Keep the workspace viewport stationary when switching sections.
    // Reset scroll offsets instantly instead of scrolling to each section's former document position.
    main.scrollTop = 0;
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  };

  const activate = link => {
    if (!link) return;
    showOnlyView(link);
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

  for (const link of existing.values()) {
    link.addEventListener("click", event => {
      event.preventDefault();
      const href = link.getAttribute("href");
      if (window.location.hash !== href) window.history.pushState(null, "", href);
      activate(link);
      setMenuOpen(false);
    });
  }

  const observed = [];
  for (const link of existing.values()) {
    const section = document.querySelector(link.getAttribute("href"));
    if (section) observed.push({ link, section });
  }
  if (!main?.classList.contains("rinovyx-single-view") && "IntersectionObserver" in window && observed.length) {
    const observer = new IntersectionObserver(entries => {
      // Ignore queued observer callbacks after the workspace switches to explicit single-view navigation.
      if (main?.classList.contains("rinovyx-single-view")) return;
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
  window.addEventListener("popstate", () => activate(existing.get(window.location.hash) || existing.get("#overview")));

  const workspaceSelect = document.getElementById("workspace-select");
  const profileForm = document.getElementById("seller-profile-form");
  const profileStatus = document.getElementById("seller-profile-status");
  const membersList = document.getElementById("seller-members-list");
  const membersStatus = document.getElementById("seller-members-status");
  const reviewList = document.getElementById("seller-review-list");
  const reviewStatus = document.getElementById("seller-review-status");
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
  async function loadSellerReviews(tenantId, generation) {
    if (!reviewList || !reviewStatus) return;
    reviewList.replaceChildren(create("div", "empty", "داریم نظرها رو میاریم…"));
    setStatus(reviewStatus, "داریم نظرهای فروشگاهت رو میاریم…");
    try {
      const payload = await settingsRequest("/reviews?tenantId=" + encodeURIComponent(tenantId));
      if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
      const reviews = Array.isArray(payload?.reviews) ? payload.reviews : [];
      reviewList.replaceChildren();
      if (!reviews.length) {
        reviewList.append(create("div", "empty", "هنوز نظری برای این فروشگاه ثبت نشده."));
        setStatus(reviewStatus, "فعلاً نظری برای نمایش نیست.");
        return;
      }
      const states = { pending: "در انتظار بررسی", published: "منتشرشده", hidden: "مخفی‌شده", rejected: "ردشده" };
      setStatus(reviewStatus, "تعداد نظرهای ثبت‌شده: " + reviews.length);
      for (const review of reviews) {
        const card = create("article", "seller-review-card");
        const top = create("div", "seller-review-top");
        const state = create("span", "seller-review-state state-" + String(review.moderation_state || "pending"),
          states[review.moderation_state] || "نظر خریدار");
        const date = create("small", "seller-review-date",
          review.submitted_at ? new Date(review.submitted_at).toLocaleDateString("fa-IR") : "");
        top.append(state, date);
        const dimensions = [
          ["کیفیت محصول", review.product_quality],
          ["تطابق توضیحات", review.listing_accuracy],
          ["خوش‌قولی", review.delivery_punctuality],
          ["پاسخ‌گویی", review.seller_communication]
        ];
        const average = dimensions.reduce((sum, item) => sum + Number(item[1] || 0), 0) / dimensions.length;
        const rating = create("div", "seller-review-rating");
        rating.append(
          create("strong", "seller-review-average", average.toFixed(1) + " از ۵"),
          create("span", "seller-review-stars", "★".repeat(Math.max(0, Math.min(5, Math.round(average)))) +
            "☆".repeat(5 - Math.max(0, Math.min(5, Math.round(average)))))
        );
        const scoreGrid = create("div", "seller-review-score-grid");
        for (const [label, value] of dimensions) {
          const metric = create("div", "seller-review-metric");
          metric.append(create("small", "", label), create("strong", "", String(value) + " از ۵"));
          scoreGrid.append(metric);
        }
        card.append(top, rating, scoreGrid);
        if (review.comment) card.append(create("p", "seller-review-comment", review.comment));
        if (review.response_text) {
          const response = create("div", "seller-review-response");
          response.append(create("strong", "", "پاسخ ثبت‌شده فروشگاه"), create("p", "", review.response_text));
          card.append(response);
        } else if (review.moderation_state === "published" && hasWorkspaceCapability("canManageStoreSettings")) {
          const form = create("form", "seller-review-response-form");
          const label = create("label", "", "جواب فروشگاه");
          const textarea = create("textarea");
          textarea.name = "text"; textarea.maxLength = 1200; textarea.required = true;
          textarea.rows = 3; textarea.placeholder = "جوابت رو درباره تجربه خریدار بنویس…";
          label.append(textarea);
          const actions = create("div", "seller-review-response-actions");
          const button = create("button", "action-button", "جواب رو ثبت کن");
          button.type = "submit";
          const message = create("small", "form-status", "");
          message.setAttribute("role", "status");
          actions.append(button, message);
          form.append(label, actions);
          form.addEventListener("submit", async event => {
            event.preventDefault();
            const text = textarea.value.trim();
            if (!text || text.length > 1200 || !activeTenantId) return;
            button.disabled = true;
            setStatus(message, "در حال جواب رو ثبت کن…");
            try {
              await settingsRequest(
                "/reviews/" + encodeURIComponent(String(review.review_id)) +
                "/response?tenantId=" + encodeURIComponent(tenantId),
                "POST", { text }
              );
              if (generation === settingsGeneration && activeTenantId === tenantId) {
                setStatus(message, "جوابت ثبت شد.");
                await loadSellerReviews(tenantId, generation);
              }
            } catch (error) {
              const reason = error?.message;
              setStatus(message, reason === "seller_response_already_exists"
                ? "قبلاً به این نظر جواب دادی."
                : "جواب رو ثبت کن انجام نشد؛ مجوز و اتصال را بررسی کنید.", "error");
              button.disabled = false;
            }
          });
          card.append(form);
        }
        reviewList.append(card);
      }
    } catch (error) {
      if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
      reviewList.replaceChildren(create("div", "empty", "نتونستیم نظرها رو بارگذاری کنیم."));
      setStatus(reviewStatus, error?.message === "session_required"
        ? "برای دیدن نظرها، دوباره وارد پنلت شو."
        : "دسترسی یا اتصال سرویس نظرها فعلاً در دسترس نیست.", "error");
    }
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
      setStatus(profileStatus, "برای دیدن تنظیمات، اول فروشگاهت رو انتخاب کن.");
      setStatus(membersStatus, "");
      membersList?.replaceChildren(create("div", "empty", "برای مشاهده اعضا، ابتدا یک فروشگاه انتخاب کنید."));
      reviewList?.replaceChildren(create("div", "empty", "برای مشاهده نظرات، ابتدا یک فروشگاه انتخاب کنید."));
      setStatus(reviewStatus, "برای دیدن نظرها، اول فروشگاهت رو انتخاب کن.");
      return;
    }

    activeTenantId = tenantId;
    void loadSellerReviews(tenantId, generation);
    const canManageSettings = hasWorkspaceCapability("canManageStoreSettings");
    const canReadMembers = hasWorkspaceCapability("canReadMembers");
    const canManageMembers = hasWorkspaceCapability("canManageMembers");
    clearProfileFields();
    setStatus(profileStatus, "داریم اطلاعات فروشگاهت رو میاریم…");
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
        if (input) input.value = value ?? "";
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
        ? "اطلاعات فروشگاهت بارگذاری شد."
        : "فعلاً فقط می‌تونی اطلاعات فروشگاه رو ببینی؛ برای تغییرش باید دسترسی مدیر یا مالک رو داشته باشی.");
    } else {
      clearProfileFields();
      const error = profileResult.status === "rejected" ? profileResult.reason : null;
      setStatus(profileStatus, error?.message === "request_failed"
        ? "دریافت اطلاعات ممکن نشد؛ اتصال را بررسی کنید."
        : "برای دیدن اطلاعات فروشگاه، باید عضویت فعال و دسترسی مشاهده داشته باشی.", "error");
    }

    if (!canReadMembers) {
      membersList.replaceChildren(create("div", "empty", "با دسترسی فعلی نمی‌تونی فهرست اعضا رو ببینی."));
      setStatus(membersStatus, "مجوز مشاهده اعضای تیم در دسترس نیست.");
    } else if (memberResult.status === "fulfilled" && Array.isArray(memberResult.value?.members)) {
      renderMembers(memberResult.value.members);
      setStatus(membersStatus, canManageMembers
        ? "برای اینکه کسی اشتباهی انتخاب نشه، مدیریت اعضا فعلاً غیرفعاله."
        : "فهرست اعضا فقط برای مشاهده در دسترس است.");
    } else {
      membersList.replaceChildren(create("div", "empty", "نتونستیم فهرست اعضا رو بگیریم."));
      const error = memberResult.status === "rejected" ? memberResult.reason : null;
      setStatus(membersStatus, error?.message === "request_failed"
        ? "دریافت اعضا انجام نشد."
        : "مجوز مشاهده اعضای تیم در دسترس نیست.", "error");
    }
  }

  function renderMembers(members) {
    membersList.replaceChildren();
    if (!members.length) {
      membersList.append(create("div", "empty", "هنوز عضوی برای نمایش نیست."));
      return;
    }
    const roles = { owner: "مالک", admin: "مدیر", manager: "مدیر اجرایی", editor: "ویرایشگر", viewer: "مشاهده‌گر" };
    const statuses = { active: "فعال", suspended: "معلق", removed: "حذف‌شده" };
    for (const member of members) {
      const row = create("article", "seller-member-row");
      const details = create("div", "seller-member-details");
      details.append(
        create("strong", "", (roles[member.role] || "عضو") + " · " + (statuses[member.status] || member.status))
      );
      row.append(details);
      membersList.append(row);
    }
  }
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
      currencyCode: valueOf(profileForm, "currencyCode").toUpperCase(),
      timezone: valueOf(profileForm, "timezone")
    };
    try {
      await settingsRequest("/store/profile?tenantId=" + encodeURIComponent(tenantId), "PATCH", body);
      if (generation === settingsGeneration && activeTenantId === tenantId) setStatus(profileStatus, "تغییرات فروشگاهت ذخیره شد.", "success");
    } catch (error) {
      const message = error?.message === "invalid_store_currency" ? "کد ارز معتبر نیست."
        : error?.message === "invalid_website_url" ? "نشانی وب‌سایت باید با http یا https و بدون اطلاعات ورود باشد."
        : error?.message === "invalid_store_timezone" ? "منطقه زمانی معتبر انتخاب کنید."
        : error?.message === "tenant_settings_manage_denied" ? "نقش شما اجازه تغییر تنظیمات فروشگاه را ندارد."
        : "تغییرات ذخیره نشد؛ شاید بعد از ثبت اطلاعات مالی، ارز فروشگاه قفل شده باشه.";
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