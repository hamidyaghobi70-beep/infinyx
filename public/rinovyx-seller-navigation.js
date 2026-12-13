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

  const groups = [
    { title: "نمای کلی", links: ["#overview"] },
    { title: "مدیریت فروشگاه", links: ["#storefront-management", "#product-workflow", "#order-workflow", "#customer-workflow", "#followup-workflow"] },
    { title: "رشد کسب‌وکار", links: ["#marketing-agent", "#growth-engine"] },
    { title: "مالی", links: ["#commission-workflow"] }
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
})();