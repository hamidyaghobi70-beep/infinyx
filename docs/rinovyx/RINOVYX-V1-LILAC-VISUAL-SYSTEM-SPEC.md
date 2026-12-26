# RINOVYX V1 — Very Light Lilac Visual System

Status: Design specification / handoff candidate  
Scope: Visual design only. This document does not change application behavior, APIs, database schemas, or business rules.

## 1. Visual direction

The dominant page background is a very light lilac — visibly lilac rather than pure white, but comfortable for long sessions. It should feel visibly lilac at first glance while remaining comfortable for long sessions. Use a restrained tonal range so panels and cards are distinguishable without turning the interface into a white dashboard.

Typography is purple-led. Primary headings and important labels use deep violet; body copy uses a readable dark purple. Deep violet is reserved for secondary high-contrast data where needed. White is an occasional small surface or inset only, never the dominant canvas.

Electric pink is an accent for primary actions, selected states, small highlights, and controlled glow. It is not a second background color.

## 2. Approved color tokens

These values match the active `rinovyx-unified-visual-system.css` and are the current V1 reference.

| Token | Hex | Use |
|---|---:|---|
| `--rvx-canvas` | `#F7F1FF` | Very light lilac page canvas |
| `--rvx-canvas-2` | `#FCF9FF` | Soft canvas transition |
| `--rvx-surface` | `#FFFFFF` | Small white cards and inset surfaces |
| `--rvx-surface-2` | `#F5EDFF` | Lilac-tinted cards, inputs and panels |
| `--rvx-ink` | `#2D1748` | Primary readable text |
| `--rvx-ink-2` | `#54218B` | Headings and key labels |
| `--rvx-muted` | `#76628B` | Secondary text |
| `--rvx-line` | `#E5D8F5` | Borders and separators |
| `--rvx-violet` | `#7028D8` | Primary actions and links |
| `--rvx-purple` | `#8B35D6` | Secondary purple accents |
| `--rvx-magenta` | `#C026D3` | Electric-pink/magenta highlights |
| `--rvx-lilac` | `#DCC5FF` | Soft selected and inset fills |
| `--rvx-champagne` | `#D8BD83` | Tiny decorative detail only |

Blue and turquoise are permitted only inside the unchanged official logo. They must not appear in interface controls, navigation, charts, badges, illustrations or status accents.
## 3. Surface hierarchy

1. App canvas: very light lilac, visible across the full page.
2. Section bands: a slightly lighter or darker lilac, with subtle tonal transitions.
3. Cards: light lilac surfaces with clear purple borders or soft shadows. Avoid pure-white card grids.
4. Inputs: raised lilac surface with dark-purple text and legible placeholder contrast.
5. Overlays: lilac-tinted surfaces with a clear outline and shadow; do not use dark modal backdrops as the visual theme.
6. Primary CTA: purple-to-electric-pink treatment, with dark-purple or white label only after contrast verification.

## 4. Typography and RTL

- Persian is the only V1 interface language.
- All screens use RTL layout and right-aligned reading order.
- Use deep violet for headings, labels, navigation, and body text.
- Avoid light-purple text on very-light-lilac backgrounds.
- Price, order number, and numeric values should use strong weight and tabular alignment where supported.
- Keep body copy short and conversational.

## 5. Accent and decoration

- Pink is limited to primary CTA, active navigation marker, key badges, selected controls, and small glow accents.
- Use soft shadows and restrained neon edge-lighting; do not add large glowing dark panels.
- No green, blue, cyan, or turquoise in the V1 interface. Champagne gold is allowed only as a tiny, restrained detail.
- Do not use crowns, deer, or generic decorative mascots.
- Preserve the official RINOVYX logo without redesign.

## 6. Core screen application

### Marketplace
- very-light-lilac page canvas.
- A strong, visually distinctive hero area with clear marketplace proposition and search.
- Category navigation uses lilac-toned chips; active category uses purple with a pink marker.
- Product cards use light-lilac surfaces, seller product photography, dark-purple names and prices.
- Keep the product image visually dominant; do not shrink products into dense thumbnail tiles.

### Seller panel
- very-light-lilac overall canvas and light-lilac cards.
- Navigation remains light; no graphite/dark sidebar.
- Primary actions are purple with pink emphasis.
- Sales, products, and order states use icons and labels; never rely on color alone.
- Keep the first view simple for home-based sellers.

### Buyer wallet and saved items
- Use the same lilac canvas and purple text.
- Balance and saved-product information should be visually prominent.
- Keep transaction and item rows spacious, readable, and clearly separated.

### RINA
- Use the exact user-approved photographic reference when its image asset is available in the repository.
- Do not substitute the rejected cartoon SVG avatar or generate a different face.
- RINA surfaces follow the same lilac/purple system, with pink accents.

## 7. Accessibility and QA gates

- Verify text contrast on the actual very-light-lilac canvas; do not assume palette values guarantee accessibility.
- Check normal, hover, pressed, disabled, focus, loading, empty, and error states.
- Test 360px mobile width, common Android widths, tablet, and desktop.
- Check that no legacy page-level CSS reintroduces dark panels or white-dominant backgrounds.
- Review screenshots before marking any screen visually approved.

## 8. Implementation boundary

This is a design handoff specification. Engineering owns HTML/CSS integration, responsive behavior, component implementation, application state, APIs, and tests. Coordinate shared-file edits before implementation to prevent overlapping changes.
