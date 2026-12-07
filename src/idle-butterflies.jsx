import React, { useEffect, useRef, useState } from "react";
import { butterflyWingsHtml } from "./butterflies";

// Butterflies resting all around the book: in the space above, below and
// either side of it, spread evenly round it (see placeButterflies) at
// random sizes. Each one stays put: it
// slowly opens and closes its wings, rising a little, and sometimes flutters.
//
// They cost nothing at run time: placing them is a few lines of maths, run
// once and again only when the section resizes; all their motion is CSS
// animation of transform on the compositor (.butterfly.is-idle in
// styles.css), paused while the section is off screen.
const COUNT = 9;
// Size range (px of wingspan).
const MIN_SIZE = 30;
const MAX_SIZE = 56;
// Room kept clear around the book (beyond its gold corners) and the screen
// edges, and between two butterflies (px).
const BOOK_CLEARANCE = 52;
const EDGE_MARGIN = 24;
const SPACING = 90;
// Tries per butterfly before it gives up its slot.
const TRIES = 12;

// A small seeded random generator: the same seed gives the same layout, so
// a resize re-fits the butterflies to the new space without reshuffling.
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// How far along the ray from (cx, cy) in direction (dx, dy) it leaves the
// box { left, right, top, bottom } (the ray starts inside it).
function exitDistance(cx, cy, dx, dy, box) {
  const tx = dx > 0 ? (box.right - cx) / dx : dx < 0 ? (box.left - cx) / dx : Infinity;
  const ty = dy > 0 ? (box.bottom - cy) / dy : dy < 0 ? (box.top - cy) / dy : Infinity;
  return Math.min(tx, ty);
}

// Spread evenly all the way round the book: the circle round its centre is
// cut into COUNT equal slices, one butterfly per slice, at a random angle
// within it and a random distance between the book (plus clearance) and the
// screen edge. That leaves no big empty side. A slice with no room (a narrow
// window) or no spot far enough from the others stays empty.
function placeButterflies(seed, width, height, book) {
  const random = seededRandom(seed);
  const cx = (book.left + book.right) / 2;
  const cy = (book.top + book.bottom) / 2;
  const turn = random() * Math.PI * 2;
  const placed = [];
  for (let slot = 0; slot < COUNT; slot += 1) {
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const size = MIN_SIZE + random() ** 1.4 * (MAX_SIZE - MIN_SIZE);
      const angle = turn + ((slot + 0.15 + random() * 0.7) / COUNT) * Math.PI * 2;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const inner = exitDistance(cx, cy, dx, dy, {
        left: book.left - BOOK_CLEARANCE - size / 2,
        right: book.right + BOOK_CLEARANCE + size / 2,
        top: book.top - BOOK_CLEARANCE - size / 2,
        bottom: book.bottom + BOOK_CLEARANCE + size / 2,
      });
      const outer = exitDistance(cx, cy, dx, dy, {
        left: EDGE_MARGIN + size / 2,
        right: width - EDGE_MARGIN - size / 2,
        top: EDGE_MARGIN + size / 2,
        bottom: height - EDGE_MARGIN - size / 2,
      });
      if (outer - inner < 1) continue;
      // Leaning towards the book, so they read as gathered round it.
      const distance = inner + (outer - inner) * (0.1 + random() ** 1.3 * 0.8);
      const x = cx + dx * distance;
      const y = cy + dy * distance;
      if (placed.some((other) => Math.hypot(other.x - x, other.y - y) < SPACING)) continue;
      placed.push({
        x,
        y,
        size,
        tilt: (random() - 0.5) * 80,
        rest: 4.5 + random() * 3,
        delay: -random() * 7,
      });
      break;
    }
  }
  return placed;
}

export function IdleButterflies({ bookSelector = ".book-shell" }) {
  const layerRef = useRef(null);
  const seedRef = useRef(Math.floor(Math.random() * 2 ** 31));
  const [butterflies, setButterflies] = useState([]);

  // Where the book is, and so where the butterflies can go.
  useEffect(() => {
    const layer = layerRef.current;
    const shell = layer?.parentElement?.querySelector(bookSelector);
    if (!layer || !shell) return undefined;
    const measure = () => {
      const area = layer.getBoundingClientRect();
      const box = shell.getBoundingClientRect();
      const composition = shell.querySelector(".book-composition") ?? shell;
      // The open book's size (layout size times its scale), centred in its
      // shell (its on-screen box would include the 3D tilt and cover swing).
      const scale = Number.parseFloat(getComputedStyle(shell).getPropertyValue("--book-scale")) || 1;
      const halfWidth = (composition.offsetWidth * scale) / 2;
      const halfHeight = (composition.offsetHeight * scale) / 2;
      const centerX = box.left + box.width / 2 - area.left;
      const centerY = box.top + box.height / 2 - area.top;
      setButterflies(
        placeButterflies(seedRef.current, area.width, area.height, {
          left: centerX - halfWidth,
          right: centerX + halfWidth,
          top: centerY - halfHeight,
          bottom: centerY + halfHeight,
        }),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(layer);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [bookSelector]);

  // Pause every animation while the section is off screen.
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      layer.classList.toggle("is-paused", !entry?.isIntersecting);
    });
    observer.observe(layer);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={layerRef} className="idle-butterflies" aria-hidden="true">
      {butterflies.map((butterfly, index) => (
        <div
          key={index}
          className="butterfly is-idle"
          style={{
            left: `${butterfly.x.toFixed(1)}px`,
            top: `${butterfly.y.toFixed(1)}px`,
            "--butterfly-width": `${butterfly.size.toFixed(1)}px`,
            "--tilt": `${butterfly.tilt.toFixed(1)}deg`,
            "--rest": `${butterfly.rest.toFixed(2)}s`,
            "--rest-delay": `${butterfly.delay.toFixed(2)}s`,
          }}
        >
          <div className="butterfly-body" dangerouslySetInnerHTML={{ __html: butterflyWingsHtml() }} />
        </div>
      ))}
    </div>
  );
}
