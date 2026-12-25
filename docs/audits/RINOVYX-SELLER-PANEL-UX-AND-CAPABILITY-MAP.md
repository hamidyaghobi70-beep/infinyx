# RINOVYX Seller Panel — UX and Capability Contract

Status: implementation in progress; this document is not a release approval.

## Product intent

The seller panel is the seller's day-to-day workspace. It should make the next useful action obvious without asking the seller to understand the platform's internal architecture. Navigation is grouped by work rather than by technical subsystem:

1. **میزکار:** خلاصه وضعیت، آمار فروشگاه، نرخ تبدیل و کارهای مهم.
2. **ویترین و محصولات:** ساخت/ویرایش ویترین، لینک عمومی فروشگاه و کاتالوگ.
3. **مشتری‌ها و پیگیری:** سرنخ‌ها، مشتریان و یادآوری‌های داخلی.
4. **سفارش‌ها:** ثبت، تأیید، آماده‌سازی، ارسال، تحویل و پرونده‌های خریدار.
5. **رشد و بازاریابی:** رینا، پیش‌نویس محتوا، کشف فرصت و لینک‌های رشد.
6. **مالی و سهم رینوویکس:** سهم ۷٪، شرایط مالی و تنظیم روش دریافت مستقیم ۹۳٪.
7. **حساب و تنظیمات:** مشخصات حساب و اعضای فروشگاه.

Only one room is visible at a time. Each room is a focused workspace; its related workflows stay together rather than appearing as one long, simultaneously expanded page. The navigation is deliberately seven clear destinations, with no duplicate submenu entries.

The Smart Marketing Agent remains a native seller capability and is owned by the separate marketing-agent workstream. This panel consumes its authenticated API; it does not fork or duplicate its business logic.

## Visual system

- Base: matte black / graphite (#050607, #0d1013, #121619).
- Primary text: white (#f7f8fa).
- Accent: restrained cyan (#12d9ff) with a deep-purple secondary glow (#6b4eff), matching the approved RINOVYX silver-white monogram and orbital identity.
- Use cyan for headings, icons, focus, selected navigation, and primary confirmations; keep purple as a controlled background accent rather than a large luminous surface.
- Primary confirmation buttons use dark text for contrast.
- Full RTL layout, responsive desktop/mobile behavior, visible keyboard focus, and reduced-motion support are required.

Implementation assets:
- public/rinovyx-seller-panel.css
- public/rinovyx-seller-navigation.js
- public/index.html

The two separate assets are served by src/api/app.ts with Cache-Control: no-store and X-Content-Type-Options: nosniff.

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
- Dashboard and asset serving.
- Seven-room navigation, one-visible-room isolation, direct-link-to-room resolution, active-route state, keyboard behavior and mobile menu behavior.
- Profile settings, CSRF/session recovery, read-only roles, member identity redaction, and the safe read-only team state.
- Existing seller onboarding, product/customer/follow-up/order lifecycle, marketing preview, commission submission, and platform-finance separation.

CI and browser E2E must be green on the latest pull-request head before this work can be considered ready for review. A green build alone does not establish staging readiness, production configuration, release readiness or authorization to merge/deploy.
