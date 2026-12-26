# RINOVYX V1 — P0 High-Fidelity Design Handoff

**Workstream:** UX/UI and visual design  
**Status:** Design specification v1.0; implementation remains with engineering  
**Related:** Issue #378, PR #377, medium-lilac visual system specification

## Design foundation

The page canvas is medium lilac, visibly lilac at first glance. It must not read as white, near-white, grey, or dark. Main text and headings are purple. Cards use lighter lilac than the canvas, not pure white as a dominant surface. Pink is a controlled electric accent.

Approved working tokens:
- Canvas: `#CDB9EE`
- Canvas alternate: `#DCCCF4`
- Card surface: `#E9DDF8`
- Raised surface: `#F1E9FB`
- Main text: `#43206F`
- Strong text: `#321052`
- Secondary text: `#684B8C`
- Border: `#B49AD9`
- Primary purple: `#7136B5`
- Electric pink: `#F044A5`

All compositions are Persian-first and RTL. Mobile is the primary layout; desktop is a responsive extension. No dark panels, green, gold, cyan, or turquoise.

## Screen A — Marketplace home

### Purpose
Help buyers discover products quickly, while giving sellers a quiet route to create a store without distracting from shopping.

### Mobile composition (390px reference)
1. Compact top bar: official RINOVYX logo at the right; search/account actions at the left. Keep the top bar on a medium-lilac canvas, not a white floating strip.
2. Welcome headline: «بازارچه دوست‌داشتنی رینوویکس» in strong dark purple. Supporting copy is one short conversational line.
3. Search: large rounded lilac-raised field, placeholder «چی دنبالشی؟», search icon in purple. It must be visually obvious without using a white rectangle.
4. Category row: horizontally scrollable lilac chips. Selected category uses saturated purple fill and a small electric-pink indicator; unselected chips remain light lilac with purple text.
5. Featured product: one large editorial card with a real seller/product photo, title, price and seller city. The image is the dominant visual element.
6. Product feed: one-column cards on mobile, generous image area, clear price and seller identity. Do not use decorative placeholder SVGs as if they were actual inventory photos.
7. Seller invitation: a small but distinctive lilac panel near the lower part of the feed: «فروشنده‌ای؟ بازارچه‌ات رو بساز». Keep it secondary to product discovery.
8. Footer: help and account links in muted purple.

### Desktop composition
- Header remains on the medium-lilac canvas, with centered content width around 1180px.
- Hero uses a two-column composition: title/search/category context on one side and original marketplace illustration on the other. The hero itself remains a lilac tonal surface, not a white card.
- Product cards use a balanced grid with large photography and no dense tiny tiles.
- Seller invitation remains a compact band, not a competing hero.

### Product card anatomy
Photo; product name; price; seller/store name; city; favorite control. Do not invent review scores, stock quantities, shipping claims, or social proof.

### Required states
Initial loading; populated feed; search results; no results; empty category; failed image; network error; favorite selected/unselected.

## Screen B — Seller onboarding

### Purpose
Allow a non-technical home-based seller to create a store and publish a first product with minimal friction.

### Mobile composition
1. Header with logo and simple exit/back action.
2. Title: «بیا بازارچه‌ات رو راه بنداز».
3. Three-step progress line: «اطلاعات فروشگاه»، «اولین محصول»، «انتشار». Progress uses purple; current step gets a small pink marker.
4. One focused form section at a time. Labels are dark purple and sit above inputs.
5. Inputs use raised lilac surfaces with visible purple borders; never use grey text on grey backgrounds.
6. Primary CTA uses purple-to-magenta/pink accent. Secondary action is text-only and appears only if saving/resume is supported.
7. Completion screen previews the store and exposes the real share link only after backend confirmation.

### Desktop composition
A centered form column with a side preview panel. The preview panel uses a slightly lighter lilac surface and must not dominate the task.

### Form behavior annotations
- Preserve entered values on validation errors.
- Show field-level Persian messages.
- Image upload has explicit progress, failure, retry and remove states.
- Do not require optional business information before first publish.
- Never display “published” before the backend confirms publication.

## Screen C — Seller dashboard

### Purpose
Make the seller's next useful action obvious, especially when the store is new.

### Mobile composition
1. Store identity and concise greeting.
2. Main CTA: «افزودن محصول».
3. Two or three compact real-metric cards only; hide unavailable metrics rather than fabricate zeroes.
4. «سفارش‌های جدید» list preview.
5. «محصولات من» preview.
6. RINA marketing entry card with approved real photographic reference only when available.
7. Bottom navigation: «خانه»، «محصولات»، «سفارش‌ها»، «درآمد و تسویه»، «رینا» — only if each destination exists.

### Desktop composition
Light lilac sidebar and main content. Sidebar is never graphite or dark. Top header shows store name and primary add-product action. Metrics occupy a compact row. Orders and products are in two separate panels. RINA appears as a useful secondary tool.

### Empty dashboard
One friendly illustration, one sentence and one CTA to add the first product. Avoid empty charts, jargon and multiple zero-value tiles.

## Shared component specifications

### Buttons
Primary: violet gradient with a restrained pink edge/highlight; dark purple or white label only after contrast validation. Secondary: light-lilac fill, purple text, lilac border. Destructive action: clear label and confirmation; do not rely on red alone.

### Fields
Raised lilac surface, purple label, dark-purple input text, medium-purple border, clear focus ring. Error text is dark magenta and placed directly below the field.

### Cards
Use tonal contrast from the medium-lilac canvas: card fill `#E9DDF8`, border `#B49AD9`, soft purple shadow. Avoid white-dominant cards and dark panels.

### Badges and statuses
Use purple/lilac/pink combinations and include text labels or icons. Do not use green. Status meaning must never depend on color alone.

### Navigation
Mobile bottom navigation uses a light-lilac raised strip with purple icons and labels. Desktop navigation uses light-lilac surfaces, purple labels and pink active marker.

## Persian content and trust rules

- Use conversational Persian, short labels and one obvious primary action per screen.
- Keep the approved name RINOVYX unchanged.
- The V1 AI assistant is RINA, marketing-only. Buyer and seller AI assistants are V2.
- The fixed RINOVYX commission is 7% across all product categories. Show the real calculation used by the system; no alternative fee.
- Do not imply an online payment gateway exists in V1.
- The seller and buyer agree directly on product price collection, delivery method and timing.
- Before fee confirmation, show seller city only; hide phone and exact address. After confirmation, reveal only the order-specific contact details permitted by the approved rules.
- RINOVYX does not manage delivery deadlines or arbitrate the full buyer-seller return dispute.

## QA and handoff checklist

- [ ] Medium lilac is visibly the dominant canvas at first glance.
- [ ] All text on canvas and cards is purple and readable.
- [ ] Cards are lilac-toned, not white-dominant.
- [ ] No dark sidebar or dark panel remains in the reviewed screen.
- [ ] Pink is accent-only.
- [ ] Mobile 360px, 390px and 430px reviewed.
- [ ] Tablet and desktop reviewed.
- [ ] Loading, empty, error, disabled, focus and populated states specified.
- [ ] Real seller photography is visually distinguished from decorative art.
- [ ] Existing route, API, schema and workflow are verified by engineering before implementation.
- [ ] Chromium and WebKit checks pass after implementation.

## Ownership boundary

Design owns composition, visual hierarchy, tokens, responsive layout, component appearance, interaction annotations and proposed Persian microcopy. Engineering owns routes, HTML/CSS integration, application state, APIs, schema, auth, permissions, payment and order workflow, security and deployment. Shared implementation files must not be edited concurrently without explicit coordination.
