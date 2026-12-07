# Book hover tilt (removed 2026-12-06)

`use-book-interaction.js` tilted the whole book towards the mouse (up to
±5° on X, ±7.5° on Y) with a spring, on desktop mice only. It wrote
`--book-pointer-rotate-x/y` on `.book-composition`, and the CSS added them to
the book's transform:

```css
transform: scale(var(--book-scale))
  rotateX(calc(var(--book-tilt-x) + var(--book-pointer-rotate-x)))
  rotateY(var(--book-pointer-rotate-y));
```

To restore: copy the file back to `src/`, call
`useBookInteraction(compositionRef)` in `FlipBook`, and register the two
properties with `@property` (`<angle>`, `inherits: false`).
