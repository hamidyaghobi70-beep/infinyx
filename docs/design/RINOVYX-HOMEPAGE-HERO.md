# RINOVYX Homepage Hero — Design Handoff

## Approved visual
Use the exact user-supplied image for the public homepage's primary hero area. Do not regenerate, redraw, crop faces, replace the logo, or substitute another image.

## Asset
- Intended repository path: `public/images/rinovyx-homepage-hero.webp`
- Source format: WebP
- Source dimensions: 1536 × 864
- Aspect ratio: 16:9
- Preserve the original composition and readable Persian text.

## Placement
- Use as the first and dominant visual section of the homepage.
- Display at full content width with the complete 16:9 composition visible.
- Prefer `object-fit: contain` / a responsive aspect-ratio wrapper over aggressive `cover` cropping.
- On narrow screens, scale the full image proportionally; do not crop the people, logo, welcome message, or marketplace call-to-action.

## Interaction
The “بزن بریم بازارچه” call-to-action is part of the image and is not independently clickable. Add a real, accessible transparent button/link overlay aligned to that visible CTA area, with an appropriate responsive hit target. The overlay must not obscure the artwork.

## Visual constraints
- Keep the surrounding page light, using light lilac and light purple surfaces.
- Use dark purple/navy text for any content outside the image.
- Do not add a dark full-page background, green, gold, extra decorative overlays, or a competing hero image.
- Preserve the official RINOVYX identity and Persian-first experience.

## Release boundary
This is a design handoff only. The image binary is not included in this commit, and this document does not wire the image into application code or deploy the site. Before release, place the exact source image at the intended asset path, connect it to the homepage hero, verify the responsive rendering and CTA overlay, then run the project's normal checks and deployment process.
