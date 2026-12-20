# RINOVYX Rina — Canonical Visual Identity (V1)

Status: initial visual direction approved for implementation planning.

## Canonical face
The master portrait is delivered in the companion source package as `rina-avatar-master.png`. Treat that exact image as the canonical face reference. Do not generate a new face for routine placements or updates. Reuse the master and create crops/resizes from it.

## Identity lock
- Friendly, confident Persian-speaking virtual store assistant.
- Keep the same facial identity from the master portrait.
- Purple hijab with a restrained turquoise accent.
- Purple RINOVYX uniform and clear RINOVYX brand mark.
- Natural, professional smile; approachable, not childish or cartoonish.
- Brand palette: purple `#5420B8`, deep purple `#32106F`, turquoise `#36D8D1`, white `#FFFFFF`.

## Placement
Use the canonical portrait in the storefront assistant profile, chat launcher, and seller-facing Rina introduction. Use responsive crops; do not stretch the image. Keep the face unobstructed at small sizes.

## Source package and repository status
- `rina-avatar.html` and `rina-avatar.css` are present in this repository as a responsive preview.
- `rina-avatar-master.png` is **not present in the current repository tree**. The exact approved master image must be supplied from its original source and committed before production integration.
- Do not infer that the HTML preview contains or replaces the master image; do not generate a substitute face or claim the binary source is backed up here.

## Integration constraint
The preview is not wired into production yet. The master PNG is absent from the repository. Before enabling it in the live storefront, obtain and verify the exact approved master, add it to static assets, then test mobile/desktop crops, loading behavior, accessibility text, and image dimensions. This document does not deploy or publish the asset.
