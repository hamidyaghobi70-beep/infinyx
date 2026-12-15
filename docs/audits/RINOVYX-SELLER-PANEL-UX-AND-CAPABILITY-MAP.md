# RINOVYX Seller Panel — UX and Capability Contract

Status: AI-first seller-panel implementation candidate. RINOVYX engineering, testing, security analysis, documentation, and routine operations are designed to be performed by AI agents and automated systems. The founder is the sole human decision-maker for explicit business approvals. This document is not a release approval.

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
- Use orange for headings, icons, focus, selected navigation, and primary confirmations. Avoid excessive glow; primary confirmation buttons use dark text for contrast. The dashboard inline theme and external seller stylesheet must share the same palette; legacy cyan, blue and purple accent tokens are regression-tested as forbidden.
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
| Products | Create, edit name/SKU/description/price/category, update inventory, archive. Product creation initially asks only for name, price and category; SKU, description and stock are grouped under collapsed optional details. The product list uses calm responsive cards with the name and price prominent; edit and inventory controls are collapsed until requested. Price entry exposes a decimal mobile keyboard and explicitly associates currency guidance with the field. | Existing product and inventory endpoints; product.create/update |
| Customers | Create a lead/customer; convert leads and archive customer records | Existing customer endpoints; customer.create/update |
| Follow-ups | Add, complete and cancel internal reminders | Existing follow-up endpoints; customer.followup.manage |
| Orders | Create drafts, confirm, advance fulfilment, respond to buyer cases and cancel where allowed | Existing order and fulfilment APIs; order.create/update/cancel |
| Marketing | Use the separate Marketing Agent, sales-reply suggestion and growth-link workflows | Existing authenticated APIs; marketing.manage, sales.reply.suggest |
| Commission | View policy/statements and use the permitted payment-submission flow | Existing commission APIs; commission.read/manage |

The UI does not treat the presence of a button as authorization. The server remains the final authority for every operation.

## Product imagery — visual and technical acceptance contract

Product imagery is not implemented yet; do not describe the current product list as image-ready. The current product form has no image input, the product API's accepted create/update fields and serialized product response contain no image reference, and the repository's current dependency set does not include an image-processing or object-storage SDK. The seller panel currently renders product text and controls only. The logo and QR presentation are separate assets and do not satisfy product-image support.

When product-image support is implemented, it must meet all of these criteria before activation:

- Use tenant-scoped object keys such as `tenants/{tenant-id}/products/{product-id}/media/{asset-id}`; the object store's bucket policy and storage ACL must independently enforce tenant isolation.
- Follow the already documented upload state machine: authorized Upload Intent → short-lived signed upload URL → private quarantine → MIME and magic-byte validation → malware scanning → image processing → `READY`. No asset may be attached to a product or delivered while quarantined or processing.
- Server-side verification checks actual file signatures (not only browser MIME/extensions), decoded dimensions, file size, pixel count, allowed formats, and decompression-bomb limits. Reject SVG and animated formats unless separately threat-modelled and explicitly supported.
- Generate normalized, metadata-stripped derivatives (including EXIF orientation correction) and a small thumbnail; retain the original only if product requirements and retention policy justify it.
- Store only opaque asset IDs and verified metadata in product records. Resolve display URLs only after metadata ownership checks and authorization, using short-lived signed delivery URLs; never accept arbitrary external image URLs or client-supplied object paths.
- Enforce tenant ownership on upload intent, completion, attachment, replacement, download and deletion; prevent cross-tenant asset references. Audit sensitive mutations and make quarantine cleanup and failed-upload cleanup idempotent.
- Provider, bucket, CDN and runtime credential delivery remain unselected; no storage target or credentials may be assumed. When selected, use scoped short-lived workload credentials, and keep production secrets out of builds/tests.
- Product tiles use a consistent 1:1 media stage with `object-fit: contain` on a quiet neutral graphite surface so the complete product remains visible rather than being cropped. Keep source proportions, use responsive derivatives and `srcset`/sizes, lazy-load below-the-fold images, reserve intrinsic dimensions to prevent layout shift, and provide meaningful alt text.
- On desktop, product cards flow into a balanced responsive grid; on tablet and mobile, collapse columns without horizontal overflow. Keep image, title, price and stock status visually distinct; never let controls overlay or distort the image.
- Provide a deliberate empty-image placeholder and clear upload/replace/remove states. A selected local preview must never be represented as saved until the server confirms the asset is verified and attached.
- Product-list browser acceptance also covers collapsed-by-default edit/inventory controls and no horizontal overflow at a 375px viewport.
- Browser acceptance must cover portrait, landscape and square inputs; transparent backgrounds; EXIF orientation; oversized and corrupt files; unsupported formats; slow/failing upload; tenant switching during upload; keyboard-only operation; narrow viewports; and no layout shift after image load.

Until private storage, image verification, derivative generation, delivery authorization and cleanup are implemented and tested in private staging, image upload remains disabled. No mock upload or externally hosted seller image is permitted.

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
- Dashboard and asset serving, including the orange seller design tokens and responsive product-card layout.
- RTL navigation grouping, active-route state, mobile menu behavior and responsive browser E2E.
- Profile settings, CSRF/session recovery, read-only roles, member identity redaction, and the safe read-only team state.
- First-run onboarding with hidden auto-detected timezone and explicit currency input.
- Existing seller onboarding, product/customer/follow-up/order lifecycle, marketing preview, commission submission, and platform-finance separation.

Validation evidence must always be read from the checks attached to the current head of PR #238; a green result on an earlier commit does not validate later changes. Automated/AI review results must identify their exact commit and unresolved limitations. A green build does not establish staging readiness, production configuration, founder approval or authorization to merge/deploy.


## AI-first operating and governance model

RINOVYX is operated as an AI-first platform. Routine product engineering, code review, security analysis, test planning, regression testing, migration analysis, documentation, diagnostics, and operational recommendations are performed by AI agents and deterministic automation. A human reviewer or human auditor is not a required step in the routine engineering workflow.

The founder is the sole human authority for explicit consequential approvals, including product direction, business policy, risk acceptance, and release authorization. AI agents may prepare evidence, identify risks, recommend changes, and execute already-authorized in-scope work; they must not impersonate the founder, fabricate an approval, or expand the approved scope.

For each change, the automated quality gate should:
- inspect the exact proposed diff and its affected dependencies;
- run applicable static analysis, type checks, unit/API/integration tests, browser tests, migration-upgrade and idempotency tests, and dependency/security checks;
- perform AI-assisted threat modelling and review tenant isolation, authorization, privacy, secrets handling, and failure modes;
- record the exact commit SHA, tool/test versions, results, unresolved findings, and confidence/coverage limitations;
- block progression when a critical/high-severity issue remains, evidence is missing, or a required check fails;
- provide the founder with a concise decision packet for approvals reserved to the founder.

AI review is an engineering control, not a claim of infallibility or a substitute for legal/regulatory duties that may apply to the business. The system must disclose uncertainty and retain deterministic safeguards. No agent may bypass GitHub permissions, branch protections, required checks, payment controls, or production safeguards. If repository settings technically require a human collaborator review, report that as a platform configuration constraint rather than representing it as an AI approval.

The founder's explicit approval remains necessary before production deployment, production migrations, paid-service activation, public checkout/payment activation, or other consequential actions not already authorized. Routine AI engineering and verification should not be blocked waiting for a separate human reviewer.
