# The book's bookmark ribbon (removed 2026-12-06)

The orange ribbon that stuck out of the top of the book on the
illustrations page. Everything needed to bring it back is in this folder:

- `page-saver.svg`: the ribbon art (50×137, orange `#FF8258`, stroke `#C46930`)
- `bookmark.jsx`: the React bits that were in `src/main.jsx`
- `bookmark.css`: the styles that were in `src/styles.css`

## How it worked

**1. It lives on one page, not on the book.**
In `BookFace` (`src/main.jsx`), each page face works out which content page it
is (`contentPageNumber`, counted after the blank intro sheets). The ribbon was
drawn only on the illustrations page (`BOOK_ILLUSTRATIONS_PAGE`, front side).
Because it's a child of that page, it turns with the page when you flip it,
with no extra animation code.

**2. It sticks out above the page.**
Pages clip their content (`.book-face { overflow: hidden }`). The page that
holds the ribbon gets the class `has-page-saver`, which switches to
`overflow: visible` so the ribbon can poke out above the page top. A negative
`top` (`-45px`) lifts it above the page edge, and `left: 1px` puts it next to
the spine.

**3. Fixed pixel size.**
Width (`52px`) and offset are in px rather than % of the page, so resizing the
book in the Book dev panel doesn't stretch or move it. On phones, the media
query hid it (`display: none`).

**4. The 3D layering (the subtle part).**
The book is a real CSS 3D scene (`transform-style: preserve-3d`), so
`z-index` doesn't decide what's in front; depth (`translateZ`) does:
- The ribbon is lifted `translateZ(0.25px)` off its page so it never
  z-fights (flickers) with the page surface.
- Sheets are stacked `BOOK_SHEET_DEPTH_STEP = 0.5px` apart. That gap must stay
  bigger than the ribbon's 0.25px lift, otherwise the ribbon would poke
  through the page lying on top of it.
- `backface-visibility: visible` on the ribbon (and on its page) keeps it
  visible while the page is mid-turn and seen from behind.

**5. The back-side variant.**
There was also a `back` version (on the page after, mirrored with
`scaleX(-1)`, anchored `right: 1px`), but it was `display: none`, so it
was never shown.

## Adding something similar

1. Put the art in `public/` (SVG is best: tiny and sharp).
2. In `BookFace`, add a condition for the page you want, e.g.
   `const showRibbon = contentPageNumber === BOOK_ILLUSTRATIONS_PAGE && side === "front";`
3. Add `showRibbon ? "has-page-saver" : ""` to the page's class list (or a new
   class doing the same `overflow: visible`), and render the decoration as a
   child of the page: `{showRibbon ? <PageSaverDecoration /> : null}`.
4. Style it with `position: absolute`, a negative `top` to stick out, a small
   `translateZ` (smaller than 0.5px) and `pointer-events: none` so it doesn't
   block page clicks.

To restore this exact ribbon: copy `page-saver.svg` back to `public/`, paste
`bookmark.css` into `src/styles.css` (the phone rule goes inside the phone
`@media` block), and re-add the lines from `bookmark.jsx` to `BookFace`.
