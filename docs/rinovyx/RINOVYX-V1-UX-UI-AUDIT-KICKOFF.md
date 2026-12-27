# RINOVYX V1 — UX/UI Audit Kickoff

**Status:** Initial repository audit in progress  
**Date:** 2026-12-26  
**Tracking:** GitHub issue #378  
**Design branch:** `feat/rinovyx-seller-uiux-lilac-20261226`  
**Related visual foundation:** PR #377 (draft; not approved for merge)

## 1. Purpose

This project is a complete V1 product UX/UI design effort. It is not a color refresh or a CSS-only restyle. The sequence is:

1. Inventory the existing product and its routes.
2. Audit user goals, navigation, task flows, content, responsive behavior and interface states.
3. Define the information architecture and role-based journeys.
4. Wireframe the agreed journeys.
5. Build a reusable visual design system and bespoke graphic language.
6. Design all in-scope V1 screens and responsive variants.
7. Prototype and validate critical journeys.
8. Hand off implementation-ready specifications and assets.

## 2. Founder-approved design constraints

- Persian-first and RTL.
- Mobile-first, with explicit desktop and tablet layouts.
- Every page canvas, card, menu, panel, modal, drawer and other surface must remain light: white, pale lilac or light lavender.
- No dark backgrounds or dark panels.
- High-contrast text in deep purple and navy.
- Electric pink is a controlled accent, not a page-wide background.
- No green, gold, bright cyan or turquoise in interface styling.
- Preserve the official RINOVYX logo exactly; do not redraw or regenerate it.
- RINA must use the founder-approved photographic identity. A cartoon avatar or newly generated substitute is not acceptable.
- Use clear, friendly Persian suitable for home-based sellers and non-technical customers.
- This design project must not silently change payments, commission rules, API contracts, permissions, data behavior or order policy.

## 3. Initial verified findings

The following source files were fetched from the current design branch:

| Page | Initial finding |
|---|---|
| `public/marketplace.html` | RTL marketplace; base styles still include legacy yellow, green, blue and cyan category treatments. |
| `public/seller-panel.html` | Large single-file page (~199 KB) with legacy dark theme, dark sidebar, cyan/green/amber tokens and dense dashboard structures. Requires a screen/state inventory before redesign. |
| `public/index.html` | RTL entry page with eight room-style navigation cards; requires validation against the intended V1 information architecture and user tasks. |
| `public/buyer-wallet.html` | Legacy dark theme remains in the page-level CSS. |
| `public/order-support.html` | Legacy dark body and form surfaces remain in the page-level CSS. |
| `public/companion.html` | The current page exposes both Ario and Rina companion choices; this must be checked against the V1 scope where RINA is the only AI assistant. |
| `public/design-studio.html` | Contains selectable dark palettes and a user-facing theme editor; needs scope review so it does not conflict with the fixed founder-approved product palette. |

The current shared `public/rinovyx-art-direction.css` also contains selectors that intentionally style sidebars dark. It references `/assets/rinovyx-rina-avatar.svg` for the marketplace RINA face. Both conflict with the latest founder-approved design constraints and must be replaced as part of the full design effort, not patched blindly.

The related PR #377 is a visual foundation only. It is draft, unmerged and not a completed UX/UI project.

## 4. Initial page inventory — to be completed

Known public HTML experiences linked to the shared art-direction layer:

- `index.html`
- `marketplace.html`
- `seller-panel.html`
- `buyer-wallet.html`
- `buyer-saved-items.html`
- `seller-invite.html`
- `companion.html`
- `order-support.html`
- `platform-finance.html`
- `platform-cases.html`
- `command-center.html`
- `demo.html`
- `design-studio.html`

This is not yet a complete route or screen inventory. Each file must be inspected for internal sections, modals, forms, conditional states, responsive variants and linked routes. Authentication, product detail, storefront, order and account routes must also be discovered from actual links and route definitions.

## 5. V1 journeys to map

### Buyer
- Arrive at marketplace.
- Browse categories, search, filter and compare.
- Open a product and seller storefront.
- Understand seller location, product details, price and the RINOVYX fee before acting.
- Register/sign in when required.
- Register an order and complete the RINOVYX fee step.
- View order status and coordinate with the seller under the approved V1 policy.
- Access saved items, account information and order support.

### Seller
- Understand the marketplace value proposition.
- Start seller onboarding and create a store.
- Add/edit product details and images.
- Manage inventory and product visibility.
- Receive and respond to orders.
- View earnings and settlement information.
- Use RINA for marketing assistance.

### RINA
- Clearly communicate that RINA is the V1 marketing assistant.
- Guide a seller through a focused marketing task.
- Show helpful input, loading, result, error and retry states.
- Preserve the approved photographic character identity.

### Operations
- Identify only the minimum V1 operational screens needed for support and platform administration.
- Keep internal operational complexity out of ordinary buyer and seller journeys.

## 6. Required audit artifacts

- Complete route and screen inventory.
- Role/persona assumptions clearly separated from validated facts.
- Sitemap and information architecture.
- User-flow diagrams including alternate and failure paths.
- Screen/state matrix for desktop, tablet and mobile.
- Prioritized UX findings with severity, evidence and recommended resolution.
- Wireframes before high-fidelity UI.
- Design tokens and component/state library.
- Bespoke illustration and graphic asset inventory.
- Clickable prototype for the critical V1 journeys.
- Developer handoff and acceptance checklist.

## 7. Immediate next work

1. Inspect all known HTML pages and linked routes.
2. Identify all distinct screen states in the seller panel and marketplace.
3. Inspect the repository route/auth definitions to find screens not represented in the 13-page list.
4. Produce the complete inventory and priority matrix.
5. Only then finalize the screen count and schedule.

## 8. Acceptance and release guardrails

- No merge or production deployment without review.
- Keep design work on the existing dedicated design branch and PR workflow.
- Preserve application behavior unless a separate approved product decision authorizes a change.
- Validate the rendered result at mobile and desktop breakpoints; source inspection alone is not visual QA.
- Never mark the project complete based only on CSS changes or generated assets.
