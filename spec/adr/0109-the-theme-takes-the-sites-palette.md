# 0109 — The theme takes the site's palette

**Status:** Proposed (agent, 2026-12-18)
**Date:** 2026-12-18
**Details:** `packages/ui/src/theme.css`, `apps/web/src/root.tsx`

## Context

The first theme draft (2026-12-10) left the colors open. The intuition.box site's
brand extraction gives the dark palette: background `#09090B`, text `#EBEBEB`,
primary mint `#8DF1C9`, cards `#121212` with a `#6666661A` edge, and the system in
dark mode. Wave UI's Graphite theme had kept its own lighter blue-grays (`#28292E`
page), so the app did not read as the intuition.box site.

## Decision

- Graphite (pinned and the system-dark default) takes the site's tokens: page
  `#09090B`, surface `#121212`, elevated `#1E1E1E`, contrast `#EBEBEB`, muted
  `#B3B3B3`, subtle `#8C8C8C`, secondary `#212121`, line `#FFFFFF0D`, edge
  `#6666661A`, contour and highlighted `#FFFFFF26`, neutral `#FFFFFF1A`.
- The brand mint `#8DF1C9` is Wave UI's `--accent` and, in Graphite, the focus
  ring. Wave UI's `--primary` stays the darker mint 500 `#118667`: Wave UI paints
  white text on `bg-primary`, which the site mint cannot carry (1.35 to 1).
- Paper keeps Wave UI's light theme with the mint primary; the site has no light
  mode and the app still follows the system into Paper or Graphite.
- The dark `theme-color` matches the page, `#09090B`.

## Alternatives considered

- **Make `--primary` the site mint `#8DF1C9`**: closer to the extracted name, but
  every Wave UI button, badge, checkbox and table selection paints white text on
  it (1.35 to 1). Rejected for contrast.
- **Use the palette in Paper too**: Paper is the light theme; a near-black page
  is a dark theme and would leave Paper without its role.

## Consequences

- Wave UI components and the Fumadocs pages, which read the same tokens, all
  follow the site's near-black dark surfaces.
- Status colors stay Wave UI's red, orange and blue; success takes the brand mint.
- A future light counterpart needs its own colors from the brand rather than
  copying the dark tokens.
