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
    membersPanel.append(create("p", "panel-sub", "وضعیت عضویت‌ها از سرور دریافت می‌شود. تغییر وضعیت مالک یا تغییر عضویت خودتان توسط این ابزار مجاز نیست."));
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

  const groups = [
    { title: "نمای کلی", links: ["#overview"] },
    { title: "مدیریت فروشگاه", links: ["#storefront-management", "#product-workflow", "#order-workflow", "#customer-workflow", "#followup-workflow"] },
    { title: "رشد کسب‌وکار", links: ["#marketing-agent", "#growth-engine"] },
    { title: "مالی", links: ["#commission-workflow"] },
    { title: "حساب و دسترسی", links: ["#seller-account-settings"] }
  ];
  const existing = new Map(Array.from(nav.querySelectorAll("a[href^='#']")).map(link => [link.getAttribute("href"), link]));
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
  const currentMembershipId = () => selectedWorkspaceOption()?.dataset.membershipId || null;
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
      setStatus(profileStatus, "برای مشاهده تنظیمات، ابتدا یک فروشگاه انتخاب کنید.");
      setStatus(membersStatus, "");
      membersList?.replaceChildren(create("div", "empty", "برای مشاهده اعضا، ابتدا یک فروشگاه انتخاب کنید."));
      return;
    }

    activeTenantId = tenantId;
    const canManageSettings = hasWorkspaceCapability("canManageStoreSettings");
    const canReadMembers = hasWorkspaceCapability("canReadMembers");
    const canManageMembers = hasWorkspaceCapability("canManageMembers");
    const selfMembershipId = currentMembershipId();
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
      renderMembers(memberResult.value.members, generation, tenantId, canManageMembers, selfMembershipId);
      setStatus(membersStatus, canManageMembers
        ? "مدیریت عضویت‌ها بر اساس مجوزهای این فضای کاری انجام می‌شود."
        : "شما امکان تغییر وضعیت اعضا را ندارید؛ این بخش فقط برای مشاهده است.");
    } else {
      membersList.replaceChildren(create("div", "empty", "فهرست اعضا دریافت نشد."));
      const error = memberResult.status === "rejected" ? memberResult.reason : null;
      setStatus(membersStatus, error?.message === "request_failed"
        ? "دریافت اعضا انجام نشد."
        : "مجوز مشاهده اعضای فضای کاری در دسترس نیست.", "error");
    }
  }

  function renderMembers(members, generation, tenantId, canManageMembers, selfMembershipId) {
    membersList.replaceChildren();
    if (!members.length) {
      membersList.append(create("div", "empty", "عضوی برای نمایش وجود ندارد."));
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
      if (typeof member.userId === "string" && member.userId.length >= 8) {
        details.append(create("span", "", "شناسه عضو: " + member.userId.slice(0, 8)));
      }
      row.append(details);
      const isSelf = typeof selfMembershipId === "string" && member.membershipId === selfMembershipId;
      if (canManageMembers && !isSelf && member.role !== "owner" && member.status !== "removed") {
        const actions = create("div", "seller-member-actions");
        const transitions = member.status === "active"
          ? [["suspended", "تعلیق عضویت"], ["removed", "حذف عضویت"]]
          : [["active", "فعال‌سازی دوباره"], ["removed", "حذف عضویت"]];
        for (const [status, label] of transitions) {
          const button = create("button", "mvp-row-actions", label);
          button.type = "button";
          button.addEventListener("click", async () => {
            if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
            if (!window.confirm("وضعیت عضویت این عضو تغییر کند؟")) return;
            button.disabled = true;
            try {
              await settingsRequest(tenantPath("/tenant/members/" + encodeURIComponent(member.membershipId) + "/status"), "PATCH", { status });
              if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
              await loadSellerSettings();
            } catch (error) {
              if (generation !== settingsGeneration || activeTenantId !== tenantId) return;
              setStatus(membersStatus, error?.message === "membership_change_denied"
                ? "تغییر عضویت مالک یا عضویت خودتان مجاز نیست."
                : "تغییر وضعیت انجام نشد؛ مجوز و اتصال را بررسی کنید.", "error");
              button.disabled = false;
            }
          });
          actions.append(button);
        }
        row.append(actions);
      }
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