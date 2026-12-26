# RINOVYX V1 — Visual QA Matrix and Design Acceptance Criteria

**Purpose:** One verifiable checklist for visual and engineering acceptance.

**Status:** Acceptance specification only. A successful commit or CI run is not visual sign-off. The current combined UI head still requires fresh screenshots and human review.

## 1. Founder-approved visual direction

The interface is modern, futuristic, energetic and joyful. The primary page canvas is **very light lilac**. Use violet, purple, electric purple, magenta and lilac for the interface. White is allowed for cards and readable inset surfaces. Champagne gold is allowed only as a tiny, restrained detail. No royal/crown styling, no dark page backgrounds, and no green in any interface element.

The official logo is a separate, immutable brand asset. Its original blue and turquoise orbital details are permitted **only inside that unchanged logo**. Do not propagate blue, cyan or turquoise into interface controls, navigation, charts, badges, illustrations or status accents. The full logo and app icon are separate assets; never derive one by cropping or altering the other.

| Token | Value | Intended use |
|---|---|---|
| Canvas | `#F7F1FF` | Main page background, very light lilac |
| Canvas soft | `#FCF9FF` | Page and section variation |
| Surface | `#FFFFFF` | Cards and panels |
| Surface soft | `#F3EAFE` | Raised controls and inset surfaces |
| Border | `#DED4F0` | Surface separation |
| Main text | `#211A43` | Body text |
| Strong text | `#43206F` | Headings |
| Muted text | `#716888` | Secondary labels |
| Violet | `#7028D8` | Primary controls and links |
| Purple | `#8B35D6` | Secondary emphasis |
| Magenta | `#C026D3` | Restrained accent and focus |
| Lilac | `#DCC5FF` | Selected surfaces and soft accents |
| Champagne | `#D8BD83` | Tiny decorative detail only; never a dominant UI color |

## 2. Global acceptance gates

A screen is not visually accepted until all applicable gates pass:

- [ ] Very light lilac is the obvious dominant page canvas.
- [ ] Cards and panels use clean white or pale-lilac surfaces with clear separation.
- [ ] No dark page background or dark navigation surface remains.
- [ ] All primary and secondary text is purple-toned, legible and contrast-checked.
- [ ] Violet, purple, lilac and magenta are the interface accent family.
- [ ] No green or any green shade appears in the interface.
- [ ] No blue, cyan or turquoise appears outside the unchanged official logo.
- [ ] Champagne gold, if used, is a tiny and subtle decorative detail only.
- [ ] No crown, royal or heavy metallic styling appears.
- [ ] Buttons retain readable labels in every state, including nested icon/label elements.
- [ ] Focus, disabled, hover, selected, success, warning and error states are visually distinct without green.
- [ ] No information is communicated by color alone.
- [ ] No invented business data, ratings, stock, order state or payment capability appears.
- [ ] Persian text is RTL; Latin brand and numeric values remain legible.
- [ ] No horizontal overflow at supported mobile widths.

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
| Buyer wallet | [ ] | [ ] | [ ] | [ ] | [ ] |
| Fee guidance | [ ] | [ ] | [ ] | [ ] | [ ] |
| Income and settlement | [ ] | [ ] | [ ] | [ ] | [ ] |
| RINA workspace | [ ] | [ ] | [ ] | [ ] | [ ] |
| Platform cases/finance | [ ] | [ ] | [ ] | [ ] | [ ] |

## 4. Component-level checks

### Navigation
- [ ] Active state uses violet/purple with a restrained magenta marker.
- [ ] Sidebar and mobile navigation remain light lilac or white.
- [ ] Labels remain visible on narrow screens.
- [ ] Navigation does not overlap page content.

### Cards and lists
- [ ] Card fill is white or a pale lilac surface, distinct from the canvas.
- [ ] Borders are visible without harsh contrast.
- [ ] Long Persian names wrap without clipping.
- [ ] Product imagery is real inventory photography where available; illustrations are clearly decorative.

### Buttons and forms
- [ ] Primary CTA label contrast is sufficient.
- [ ] Secondary actions do not look primary.
- [ ] Inputs use white or raised pale-lilac surfaces and purple labels.
- [ ] Validation text is adjacent to the field.
- [ ] Focus rings are visible with keyboard navigation.

### Money and order status
- [ ] Commission is labeled «کارمزد رینوویکس».
- [ ] The 7% fee applies to the eight currently approved V1 categories.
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

Run the project test commands and browser E2E suite on the exact candidate head after the final CSS changes. Capture screenshots at 360px, 390px, 430px, tablet and desktop for the key P0 screens. Chromium and WebKit both need passing results. Record the tested commit SHA alongside screenshots and results.

A prior browser assertion mismatch must be resolved against the approved design token, not hidden by weakening unrelated tests. If the canvas token changes, update only the visual assertion that verifies that canvas.

## 6. CSS implementation cautions

- Prefer page-scoped selectors such as `body.marketplace-page` and `body.seller-panel-page`.
- Avoid blanket rules that recolor every `span`, every `a`, or all descendants of buttons; these can alter icons, inline labels and status markers.
- Preserve responsive navigation behavior unless the screen has been reviewed at mobile widths.
- Avoid changing markup, event handlers, routes, API calls or application state in a design-only change.
- Do not claim a visual state is tested based solely on a successful GitHub commit.
- Treat the original official logo and the app icon as separate brand assets. Do not alter the logo to create an app icon.

## 7. Sign-off

Design sign-off requires screenshots and review against the founder-approved palette and screen composition. Engineering sign-off requires passing browser tests, correct data/state mapping and privacy behavior. Merge and production deployment remain subject to the owner's explicit approval.

## Current review evidence — 2026-12-26

Previous screenshots were reviewed for the home hub and seller dashboard at desktop and mobile sizes, but they predate the latest palette guard and are not sufficient for sign-off of the current UI head.

- [x] The V1 browser test was corrected to assert the actual RINA image element and verify successful image decoding.
- [x] The V1 browser path excludes the deferred Ario/companion page.
- [x] Seller dashboard warning and metric accents are remapped to violet/lilac rather than amber or green.
- [x] The latest CSS layer explicitly remaps legacy green/blue/cyan semantic tokens to the approved purple family and reserves blue/cyan/turquoise for the logo only.
- [ ] Fresh Chromium and WebKit runs must pass on the latest exact PR #382 head.
- [ ] Capture and review fresh mobile/tablet/desktop screenshots after the final CSS guard.
- [ ] Verify the repository logo candidate against the founder-approved saved reference; do not certify its binary provenance until verified.
- [ ] Confirm the separate app icon asset from its approved source; do not use a demo icon as the production icon.
- [ ] Design sign-off remains pending until the latest preview is visually checked in a hosted browser.

### Additional page-level palette pass — 2026-12-26

- [x] Buyer wallet body, cards, entries, forms, disclaimer, amount and status accents now use light lilac/white surfaces and violet/purple accents.
- [x] Seller contextual-help dialog no longer uses a black/dark panel or orange accents.
- [x] Marketplace decorative stalls and promotional strips no longer use green, yellow, blue or orange fills; they use pale lilac and white.
- [x] Home-hub blue/cyan/indigo room accents are remapped to violet/magenta/lilac.
- [x] Public page hero and top navigation surfaces are remapped to the approved light palette.
- [ ] Verify all page-level overrides in an actual browser at mobile, tablet and desktop widths.
- [ ] Verify the CSS cascade does not hide content, break dialogs or reduce text contrast.
- [ ] Latest exact-head CI, Core Engine and Browser E2E must all pass before sign-off.

Latest CSS commit: `e3934f3b169e56851c2863ab87af7c27b8f3d2c0`.

### Browser assertion reconciliation — 2026-12-26

- [x] Latest browser run exposed a stale buyer-wallet panel assertion: it expected the retired lavender panel fill `rgb(238, 223, 251)`.
- [x] The implemented approved design uses white cards on the lilac page canvas; the assertion now checks `rgb(255, 255, 255)` and documents that intent.
- [ ] Re-run RTL and WebKit browser suites on the updated exact head; do not treat the assertion update as a pass until both complete.
- [ ] Inspect generated desktop/mobile screenshots after the browser suite passes.

Test reconciliation commit: `388c0dd14c11dfd42973505c78b5e602d048a3b1`.


### Category artwork and off-palette color hardening — 2026-12-26

- [x] Product-photo failures fall back to category-matched SVG artwork instead of emoji: pottery, jam, bakery, textile, care, decor, toys, and books.
- [x] Added dedicated purple/lilac vector illustrations for toys and books.
- [x] Seller navigation uses monochrome violet SVG strokes rather than color-emoji glyphs.
- [x] Removed decorative yellow sparkle and green/pink flower emoji from seller-panel copy.
- [x] Removed legacy electric-blue/neon-identity stylesheet links from active pages; active pages use the unified visual system and art-direction layer.
- [x] Normalized legacy saturated blue, cyan, teal, and green colors in active page styles to the approved violet/lilac/magenta family.
- [x] Re-scanned active HTML and CSS color tokens: no saturated green/blue/cyan values remain outside the immutable official logo.
- [ ] Final browser screenshot review and all Chromium/WebKit checks must pass on the final stacked PR head before design sign-off.
