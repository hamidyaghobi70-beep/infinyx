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
