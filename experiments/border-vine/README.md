# Border vine experiment

A static vine stroke wrapped around the edge of the hero (section-1), with the
same leaves and flowers as the hanging vines. It follows the rounded corners as
the section scales from 80% to 100% on scroll. Removed from the site on
2026-09-28; kept here for reference.

`BorderVine.jsx` is self-contained. It needs `/document.svg` (the flower) in
`public/`, and the `vine-stem`, `vine-leaf` and `vine-flower` classes from
`src/styles.css`.

## Plugging it back in

1. In `useHeroOpenOnScroll` (`src/main.jsx`), call `setHeroProgress(progress)`
   right after `--hero-progress` is set, and `setHeroProgress(1)` in the
   reduced-motion branch.
2. Render `<BorderVine colors={normalizeVineColors(vineColors)} />` inside
   `section.section-1`, after the `section-1-clip` div and before
   `center-content`.
3. Add this CSS, and raise `.center-content` to `z-index: 6` so the tree
   overlaps the vine:

```css
.border-vine-layer {
  position: absolute;
  inset: 0;
  z-index: 5;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}
```

`HERO_START_SCALE` and `HERO_START_RADIUS` in `BorderVine.jsx` must match
`--hero-start-scale` and `--hero-start-radius` in `styles.css`.

Tune it with the `BORDER_VINE` settings (inset, thickness, leafSpacing,
leafSize, flowerSpacing, flowerSize, seed).
