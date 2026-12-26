# RINOVYX V1 — Visual QA Matrix and Design Acceptance Criteria

**Purpose:** Give design and engineering one verifiable checklist for visual acceptance.  
**Status:** Review specification; not evidence that browser tests have passed.

## 1. Approved visual direction

The page background is medium lilac and visibly lilac, not white, near-white or dark. Text is purple. Cards and panels are lighter lilac tonal surfaces. White is reserved for small inset details. Electric pink is used sparingly for emphasis and focus.

| Token | Value | Intended use |
|---|---|---|
| Canvas | `#CDB9EE` | Main page background |
| Canvas soft | `#DCCCF4` | Section/background variation |
| Surface | `#E9DDF8` | Cards and panels |
| Raised surface | `#F1E9FB` | Inputs and inset controls |
| Border | `#B49AD9` | Surface separation |
| Main text | `#43206F` | Body text |
| Strong text | `#321052` | Headings |
| Muted text | `#684B8C` | Secondary labels |
| Primary | `#7136B5` | Primary controls |
| Accent | `#F044A5` | Selected/focus accents |

## 2. Global acceptance gates

A screen is not visually accepted until all applicable gates pass:

- [ ] Medium lilac is the obvious dominant page canvas.
- [ ] No large white or near-white background panels overpower the lilac canvas.
- [ ] No dark page, card, sidebar or navigation surface remains.
- [ ] All primary and secondary text is purple and readable.
- [ ] Electric pink is an accent, not a large background fill.
- [ ] No green, gold, cyan or turquoise visual accents.
- [ ] Buttons retain readable labels in every state, including nested icon/label elements.
- [ ] Inline icons, status glyphs and decorative spans keep their intended contrast.
- [ ] Focus, disabled, hover and selected states are visually distinct.
- [ ] No information is communicated by color alone.
- [ ] No invented business data, ratings, stock, order state or payment capability appears.
- [ ] Persian text is RTL; Latin brand and numeric values remain legible.
- [ ] No horizontal overflow at the supported mobile widths.

## 3. Screen matrix

| Screen | Mobile 360–430 | Tablet | Desktop | Empty/loading/error | Data/privacy |
|---|---|---|---|---|---|
| Marketplace | [ ] | [ ] | [ ] | [ ] | [ ] |
| Product detail | [ ] | [ ] | [ ] | [ ] | [ ] |
| Seller public store | [ ] | [ ] | [ ] | [ ] | [ ] |
| Seller onboarding | [ ] | [ ] | [ ] | [ ] | [ ] |
| Seller dashboard | [ ] | [ ] | [ ] | [ ] | [ ] |
| Product list/edit | [ ] | [ ] | [ ] | [ ] | [ ] |
| Seller order list/detail | [ ] | [ ] | [ ] | [ ] | [ ] |
| Buyer order list/detail | [ ] | [ ] | [ ] | [ ] | [ ] |
| Fee guidance | [ ] | [ ] | [ ] | [ ] | [ ] |
| Income and settlement | [ ] | [ ] | [ ] | [ ] | [ ] |
| RINA workspace | [ ] | [ ] | [ ] | [ ] | [ ] |

## 4. Component-level checks

### Navigation
- [ ] Active state is purple with a restrained pink marker.
- [ ] Sidebar and mobile navigation remain light lilac.
- [ ] Labels remain visible on narrow screens.
- [ ] Navigation does not overlap page content.

### Cards and lists
- [ ] Card fill is lighter lilac than the canvas.
- [ ] Borders are visible without harsh contrast.
- [ ] Long Persian names wrap without clipping.
- [ ] Product imagery is real inventory photography where available.

### Buttons and forms
- [ ] Primary CTA label contrast is sufficient.
- [ ] Secondary actions do not look primary.
- [ ] Inputs use raised lilac surfaces and purple labels.
- [ ] Validation text is adjacent to the field.
- [ ] Focus rings are visible with keyboard navigation.

### Money and order status
- [ ] Commission is labeled «کارمزد رینوویکس».
- [ ] Fixed 7% rate is consistent across categories.
- [ ] Product price and RINOVYX fee are visually separate.
- [ ] No online gateway or escrow is implied.
- [ ] Seller phone and exact address remain hidden before required fee confirmation.
- [ ] Delivery time/method is described as buyer-seller agreement.

### RINA
- [ ] Only the marketing assistant is shown in V1.
- [ ] Approved photographic RINA identity is used when the real asset is available.
- [ ] Rejected cartoon avatar is not used as her face.
- [ ] No autonomous social publishing or guaranteed sales is implied.

## 5. Browser and device validation

Engineering should run the existing project test commands and browser E2E suite on the branch after the CSS integration. Capture screenshots at 360px, 390px, 430px, tablet and desktop for the key P0 screens. Chromium and WebKit both need passing results. Record the tested commit SHA alongside screenshots and test results.

A previously observed browser test failure asserted a background color of `rgb(247,241,255)` while the page rendered `rgb(242,232,255)`. That mismatch must be resolved against the approved design token, not hidden by weakening unrelated tests. If the expected canvas is intentionally changed to medium lilac, update only the visual assertion that verifies that canvas.

## 6. CSS implementation cautions

- Prefer page-scoped selectors such as `body.marketplace-page` and `body.seller-panel-page`.
- Avoid blanket rules that recolor every `span`, every `a`, or all descendants of buttons; these can alter icons, inline labels and status markers.
- Preserve existing responsive navigation behavior unless the screen has been reviewed at mobile widths.
- Avoid changing markup, event handlers, routes, API calls or application state in a design-only change.
- Do not claim a visual state is tested based solely on a successful GitHub commit.

## 7. Sign-off

Design sign-off requires screenshots and review against the approved palette and screen composition. Engineering sign-off requires passing browser tests, correct data/state mapping and privacy behavior. Merge and production deployment remain subject to the owner's explicit approval.


## Current review evidence — 2026-12-26

Reviewed captured Chromium screenshots for the home hub and seller dashboard at desktop and mobile sizes.

- [x] Home hub canvas is visibly medium lilac with purple text and tonal lilac cards.
- [x] Seller dashboard navigation is light lilac; no dark sidebar remains in the reviewed screenshots.
- [x] Seller dashboard card surfaces and typography use lilac/purple treatment.
- [x] Approved RINA photographic portrait loads in the seller dashboard card; the browser image-decode assertion passes.
- [x] Seller warning and metric accents no longer use amber/gold or green.
- [x] General CI workflow passed on design head `783cda1d592ca481f4dc33901533573615ee3161`.

Outstanding:
- Chromium and WebKit browser E2E both stop at the legacy Ario selector test in `scripts/test-rinovyx-browser.mjs:1493`. V1 intentionally exposes RINA only; engineering must revise this functional test to match the approved V1 scope. This is not a visual regression.
- The Render design-preview service's last confirmed live deployment is still commit `5cc999972ad0519bd56e5ef3002a97440a16f84d`; the latest design branch head has not been confirmed live.
- Design sign-off remains pending until engineering updates the V1 companion test and the latest preview is visually checked in a hosted browser.


## Account-flow visual pass — 2026-12-27
- Seller product creation/list, order registration/list, customer records and personal follow-up forms received scoped responsive lilac styling.
- Buyer wallet balance, credit history, secure order-claim form and fee-estimate panel received a clearer hierarchy.
- Buyer saved products, saved sellers, saved searches and preference controls now use the shared account visual system.
- Order-support and case-history screens were moved from dark surfaces to the approved medium-lilac canvas and purple text system.
- All changes in this pass are CSS/presentation integration; existing forms, IDs, token handling, API calls and state behavior were preserved.
- Latest checked source commit for this pass: `2c2309ccdc38324eb0b2e341f722edfcacea7c9c`.
- Validation boundary: no workflow run is attached to this latest CSS commit. Earlier CI/E2E runs for preceding heads were cancelled or remained in progress and do not constitute validation of this latest state. The Render preview still reports an older live commit. Final Chromium/WebKit screenshots and hosted preview verification remain required before the PR can be marked ready.


## Public entry and operations dashboard visual pass — 2026-12-27
- Home hub: moved the page to the medium-lilac palette, deep-purple typography and restrained electric-pink accents; removed gold/cyan/blue-green category accents from room cards.
- Seller invitation: unified invitation card, referral consent notice and actions with the lilac visual system while preserving referral-cookie and analytics-consent behavior.
- Platform finance and case review: restyled operational review panels, queues, details, notices and controls to lilac surfaces; preserved read-only and existing action constraints.
- Command center: aligned canvas, hero, metrics, queues, status chips and notices to the lilac system with responsive layout and keyboard focus.
- CSS-only presentation changes; no authentication, referral, analytics, financial or case workflow logic changed.
- Source commits: `69eec9823d1b8a88456d1148319f3629801136d9`, `f4d75090d39bcd10c06e909c6884f055ce4c6c91`, `68e9760317824447ec48448a058b0942ed1af7f4`, `33fe5e399abbc94b9d322d7e60a994d5780542a4`, `f17c966665235e2d54d68b490d257232a098a5f0`.
- Visual browser verification and deployment of the current branch head remain pending.
