# RINOVYX Seller Panel — UX and Capability Contract

Status: seller-panel implementation candidate; PR #238 remains Draft and this document is not a release approval.

## Product intent

The seller panel is the seller's day-to-day workspace. It should make the next useful action obvious without asking the seller to understand the platform's internal architecture. Navigation is grouped by work rather than by technical subsystem:

1. Overview
2. Store management
3. Business growth
4. Finance
5. Account and access

The Smart Marketing Agent remains a native seller capability and is owned by the separate marketing-agent workstream. This panel consumes its authenticated API; it does not fork or duplicate its business logic.

## Visual system

- Base: matte black / graphite (#050607, #0d1013, #121619).
- Primary text: white (#f7f8fa).
- Accent: restrained electric orange (#ff6a00, #ff7a0a) on matte graphite/black surfaces; no cyan, blue or purple seller accent system.
- Use orange for headings, icons, focus, selected navigation, and primary confirmations. Avoid excessive glow; primary confirmation buttons use dark text for contrast.
- Primary confirmation buttons use dark text for contrast.
- Full RTL layout, responsive desktop/mobile behavior, visible keyboard focus, and reduced-motion support are required.

Implementation assets:
- public/rinovyx-seller-panel.css
- public/rinovyx-seller-navigation.js
- public/index.html

The two separate assets are served by src/api/app.ts with Cache-Control: no-store and X-Content-Type-Options: nosniff.

## First-run seller experience

The first screen presents one clear primary action: «ساخت فروشگاه من». The first-run copy is honest about the two required inputs: store name and currency. The seller does not choose a technical timezone; the browser's local timezone is submitted automatically with UTC as a safe fallback. The flow then loads the newly created workspace and hides the first-run prompt. Currency is never guessed because it affects product pricing and order accounting.

The storefront address is suggested automatically from the Persian or Latin store name, remains editable, and is saved before the resulting shareable URL is shown. If the suggested address is already taken, the seller can adjust it. Publishing still respects the server's currency, commission-policy, active-product and category prerequisites; public checkout remains disabled.

## Current seller workflows

| Area | Current UI behavior | API / policy boundary |
|---|---|---|
| Workspace | List workspaces and require explicit selection when there is more than one | Authenticated GET /workspaces; dashboard requests remain tenant-scoped |
| Store profile | View and update public business profile, description, website, phone, email and timezone | GET/PATCH /store/profile; tenant.settings.manage |
| Team | View member role/status. Individual lifecycle actions stay hidden until every member has a verified seller-facing identity label. | GET /tenant/members; lifecycle API remains server-authorized but is not exposed as an ambiguous seller-panel action. |
| Products | Create, edit name/SKU/description/price/category, update inventory, archive | Existing product and inventory endpoints; product.create/update |
| Customers | Create a lead/customer; convert leads and archive customer records | Existing customer endpoints; customer.create/update |
| Follow-ups | Add, complete and cancel internal reminders | Existing follow-up endpoints; customer.followup.manage |
| Orders | Create drafts, confirm, advance fulfilment, respond to buyer cases and cancel where allowed | Existing order and fulfilment APIs; order.create/update/cancel |
| Marketing | Use the separate Marketing Agent, sales-reply suggestion and growth-link workflows | Existing authenticated APIs; marketing.manage, sales.reply.suggest |
| Commission | View policy/statements and use the permitted payment-submission flow | Existing commission APIs; commission.read/manage |

The UI does not treat the presence of a button as authorization. The server remains the final authority for every operation.

## Permission projection

src/security/tenant-authorization.ts exports getTenantUiCapabilities(role). The projection is derived exclusively from the same central evaluateTenantPermission policy used by transaction-scoped API authorization.

GET /workspaces adds a capabilities object to each workspace. The browser:
- reads the selected workspace's capability projection;
- clears it when the workspace selection is reset;
- uses it only to render/disable affordances and prevent accidental submissions;
- continues sending mutations through the authenticated API with session CSRF.

Capabilities include store settings, member governance, product/customer/order CRUD, order cancellation, follow-ups, marketing, sales suggestions, commission management and report reads. The browser does not implement a second role-to-permission matrix.

## Privacy and release boundaries

Team identity is deliberately limited to the member's role and latest membership status in the current UI. The tenant-scoped listing selects only the highest membership generation per user, so historical membership rows do not appear as duplicate team entries. The current internal identity schema stores a user UUID and creation timestamp; external identity records contain issuer/subject identifiers, not a verified seller-facing display name. Those opaque identifiers, membership generation/version metadata, and unverified email addresses must not be exposed as substitutes for a person's name. A future identity-profile contract must provide an explicit, verified display label before the team list can identify members by name.

The following are intentionally not represented as working features in this panel:
- Product-image upload is not activated until private object-storage credentials and the actual bucket upload/verification/cleanup path have been proven in private staging.
- Workspace-member invitation is not exposed because the current seller API provides listing and lifecycle governance, not a seller-facing member-invite operation.
- Buyer-contact details are not shown by default. Existing privacy and acquisition-attribution rules remain authoritative.
- Public checkout remains closed until the mediated order, buyer privacy, receipt evidence and independent payment-verification acceptance criteria are met.
- Subscription billing, paid entitlement activation and subscription management must not be simulated with static UI.
- No seller action in this UI sends an outbound marketing message or publishes content automatically unless a separately reviewed API explicitly provides that action.

## Validation

Automated acceptance covers:
- Dashboard and asset serving, including the orange seller design tokens.
- RTL navigation grouping, active-route state, mobile menu behavior and responsive browser E2E.
- Profile settings, CSRF/session recovery, read-only roles, member identity redaction, and the safe read-only team state.
- First-run onboarding with hidden auto-detected timezone and explicit currency input.
- Existing seller onboarding, product/customer/follow-up/order lifecycle, marketing preview, commission submission, and platform-finance separation.

Latest verified PR head: `c80c79326cc71001f5d828d16d45015a587c2796`. Pull Request CI passed all 10 jobs (Node 22/24 across Linux, Windows and macOS; PostgreSQL RLS; historical migration upgrade; Keycloak/BFF interoperability; dependency security audit). Browser E2E passed on both Push and Pull Request events. A green build does not establish staging readiness, production configuration, release approval or authorization to merge/deploy.
