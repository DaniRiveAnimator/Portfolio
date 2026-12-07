# Book progress ticks (removed 2026-12-06)

The row of 41 small grey ticks under the book. The ticks near where you are in
the book grew taller and turned orange.

## How it worked

- `FlipBook` rendered 41 `<span>`s. Each one got its own position from 0 to 1
  as `--tick` (`index / 40`).
- The scroll handler wrote the book's scroll position (0–1) to
  `--book-progress` on the row.
- All the visuals were CSS: each tick computed
  `--near = 1 - distance(--tick, --book-progress) / --book-progress-reach`
  (clamped at 0). Height was `7px + 19px * --near`, and the colour was
  `color-mix` from grey `#d5dad8` to orange `#ee8a63` by `--near`.
- On phones the book isn't scroll-driven, so the row was put in
  `data-mode="step"`. A React effect set the progress from the current page,
  and CSS transitioned `--book-progress` (registered with `@property`, so it
  can animate).

The code is in `book-progress.jsx` and `book-progress.css`.
