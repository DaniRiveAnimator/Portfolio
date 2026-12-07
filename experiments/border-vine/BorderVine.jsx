// Border vine experiment (removed from the site, kept for reference).
//
// A static vine stroke that hugs the rounded edge of section-1 and follows its
// corner radius while the hero scales from 80% to 100%. Leaves and flowers use
// the same shapes and rules as ProceduralVines in src/main.jsx.
// See README.md in this folder for how to plug it back in.

import React, { useEffect, useMemo, useRef, useState } from "react";

const DEFAULT_VINE_GLOBAL_COLORS = {
  vineColor: "#496E2F",
  leafStrokeColor: "#496E2F",
};
const LEAF_FILL_COLOR = "#8BAF58";

function clampValue(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function seededNoise(seed, index) {
  const x = Math.sin(seed * 12.9898 + index * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Latest hero opening progress, for JS layers that follow the section shape.
export const heroProgress = { value: 0, listeners: new Set() };

export function setHeroProgress(progress) {
  if (progress === heroProgress.value) return;
  heroProgress.value = progress;
  heroProgress.listeners.forEach((listener) => listener(progress));
}

// Experiment: a static vine stroke around the section-1 edge, dressed with the
// same leaves and flowers as the hanging vines.
const BORDER_VINE = {
  inset: 8,
  thickness: 5,
  leafSpacing: 95,
  leafSize: 24,
  leafAngle: 68,
  leafOffset: 4,
  flowerSpacing: 360,
  flowerSize: 23,
  seed: 17,
};
// Keep in sync with --hero-start-scale / --hero-start-radius in styles.css.
const HERO_START_SCALE = 0.8;
const HERO_START_RADIUS = 32;

function getHeroLocalRadius(progress) {
  const scale = HERO_START_SCALE + (1 - HERO_START_SCALE) * progress;
  return (HERO_START_RADIUS * (1 - progress)) / scale;
}

// Point and clockwise tangent (radians) at distance s along a rounded rect.
function createRoundedRectTrack(width, height, inset, radius) {
  const x0 = inset;
  const y0 = inset;
  const w = Math.max(0, width - inset * 2);
  const h = Math.max(0, height - inset * 2);
  const r = clampValue(radius - inset, 0, Math.min(w, h) / 2);
  const arc = (Math.PI * r) / 2;
  const line = (ax, ay, bx, by) => ({
    length: Math.hypot(bx - ax, by - ay),
    at: (d, length) => {
      const t = length ? d / length : 0;
      return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, angle: Math.atan2(by - ay, bx - ax) };
    },
  });
  const corner = (cx, cy, fromAngle) => ({
    length: arc,
    at: (d) => {
      const theta = fromAngle + (r ? d / r : 0);
      return { x: cx + r * Math.cos(theta), y: cy + r * Math.sin(theta), angle: theta + Math.PI / 2 };
    },
  });
  const segments = [
    line(x0 + r, y0, x0 + w - r, y0),
    corner(x0 + w - r, y0 + r, -Math.PI / 2),
    line(x0 + w, y0 + r, x0 + w, y0 + h - r),
    corner(x0 + w - r, y0 + h - r, 0),
    line(x0 + w - r, y0 + h, x0 + r, y0 + h),
    corner(x0 + r, y0 + h - r, Math.PI / 2),
    line(x0, y0 + h - r, x0, y0 + r),
    corner(x0 + r, y0 + r, Math.PI),
  ];
  const perimeter = segments.reduce((sum, segment) => sum + segment.length, 0);

  return {
    perimeter,
    path:
      `M ${x0 + r} ${y0} H ${x0 + w - r} A ${r} ${r} 0 0 1 ${x0 + w} ${y0 + r} ` +
      `V ${y0 + h - r} A ${r} ${r} 0 0 1 ${x0 + w - r} ${y0 + h} ` +
      `H ${x0 + r} A ${r} ${r} 0 0 1 ${x0} ${y0 + h - r} ` +
      `V ${y0 + r} A ${r} ${r} 0 0 1 ${x0 + r} ${y0} Z`,
    pointAt: (t) => {
      let d = (((t % 1) + 1) % 1) * perimeter;
      for (const segment of segments) {
        if (d <= segment.length) return segment.at(d, segment.length);
        d -= segment.length;
      }
      return segments[0].at(0, segments[0].length);
    },
  };
}

export function BorderVine({ colors = DEFAULT_VINE_GLOBAL_COLORS }) {
  const svgRef = useRef(null);
  const stemRef = useRef(null);
  const leafRefs = useRef([]);
  const flowerRefs = useRef([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const vineColors = colors;
  const { seed } = BORDER_VINE;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    // clientWidth/Height ignore the section's scale transform.
    const measure = () => setSize({ width: svg.clientWidth, height: svg.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  // Leaf and flower slots are fixed fractions of the perimeter, so they glide
  // with the corners as the radius changes instead of re-shuffling.
  const { leaves, flowers } = useMemo(() => {
    const perimeter = createRoundedRectTrack(size.width, size.height, BORDER_VINE.inset, 0).perimeter;
    const leafCount = Math.max(0, Math.round(perimeter / BORDER_VINE.leafSpacing));
    const flowerCount = Math.max(0, Math.round(perimeter / BORDER_VINE.flowerSpacing));
    return {
      leaves: Array.from({ length: leafCount }, (_, index) => ({
        t: (index + 0.5 + (seededNoise(seed, index) - 0.5) * 0.6) / leafCount,
        side: seededNoise(seed + 29, index) > 0.5 ? 1 : -1,
        tilt: seededNoise(seed + 113, index) * 10,
        size: BORDER_VINE.leafSize * (0.78 + seededNoise(seed + 71, index) * 0.38),
      })),
      flowers: Array.from({ length: flowerCount }, (_, index) => ({
        t: (index + 0.3 + seededNoise(seed + 401, index) * 0.4) / flowerCount,
        size: BORDER_VINE.flowerSize * (0.86 + seededNoise(seed + 503, index) * 0.28),
      })),
    };
  }, [size.width, size.height, seed]);

  useEffect(() => {
    if (!size.width || !size.height) return undefined;

    const layout = (progress) => {
      const track = createRoundedRectTrack(
        size.width,
        size.height,
        BORDER_VINE.inset,
        getHeroLocalRadius(progress),
      );
      stemRef.current?.setAttribute("d", track.path);

      leaves.forEach((leaf, index) => {
        const node = leafRefs.current[index];
        if (!node) return;
        const point = track.pointAt(leaf.t);
        // Same orientation rule as the hanging vines' leaves.
        let tangent = point.angle;
        if (Math.cos(tangent) < 0) tangent += Math.PI;
        const x = point.x - Math.sin(tangent) * BORDER_VINE.leafOffset;
        const y = point.y + Math.cos(tangent) * BORDER_VINE.leafOffset;
        const angle = (tangent * 180) / Math.PI + leaf.side * (BORDER_VINE.leafAngle + leaf.tilt);
        node.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${angle.toFixed(2)})`);
      });

      flowers.forEach((flower, index) => {
        const node = flowerRefs.current[index];
        if (!node) return;
        const point = track.pointAt(flower.t);
        // Clockwise tangent keeps the flower's "up" pointing out of the section.
        const angle = (point.angle * 180) / Math.PI;
        node.setAttribute(
          "transform",
          `translate(${point.x.toFixed(2)} ${point.y.toFixed(2)}) rotate(${angle.toFixed(2)})`,
        );
      });
    };

    layout(heroProgress.value);
    heroProgress.listeners.add(layout);
    return () => heroProgress.listeners.delete(layout);
  }, [size.width, size.height, leaves, flowers]);

  return (
    <svg ref={svgRef} className="border-vine-layer" aria-hidden="true">
      <path
        ref={stemRef}
        className="vine-stem"
        stroke={vineColors.vineColor}
        strokeWidth={BORDER_VINE.thickness}
      />
      {leaves.map((leaf, index) => (
        <path
          key={`leaf-${index}`}
          ref={(node) => {
            leafRefs.current[index] = node;
          }}
          className="vine-leaf"
          d={`M 0 0 C ${leaf.size * 0.32} ${-leaf.size * 0.5}, ${leaf.size * 0.88} ${-leaf.size * 0.34}, ${leaf.size} 0 C ${leaf.size * 0.82} ${leaf.size * 0.34}, ${leaf.size * 0.32} ${leaf.size * 0.5}, 0 0 Z`}
          fill={LEAF_FILL_COLOR}
          stroke={vineColors.leafStrokeColor}
          strokeWidth={2}
        />
      ))}
      {flowers.map((flower, index) => (
        <image
          key={`flower-${index}`}
          ref={(node) => {
            flowerRefs.current[index] = node;
          }}
          className="vine-flower"
          href="/document.svg"
          width={flower.size}
          height={flower.size * (21 / 23)}
          x={-flower.size / 2}
          y={-flower.size * (21 / 23)}
        />
      ))}
    </svg>
  );
}
