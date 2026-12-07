// First: only active in the artifact copy (see the file).
import "./riv-as-text";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Alignment, Fit, Layout, Rive } from "@rive-app/webgl2";
import Lenis from "lenis";
import {
  RIVE_HERO_MAX_DPR,
  RIVE_QUALITY_EVENT,
  isElementVisibleInViewport,
  setRiveFrameCap,
  loadRiveFile,
  observeRiveVisibility,
  preloadRiveFiles,
  resizeRiveCanvas,
  setRivePlayback,
  useRive,
} from "./rive";
import { RIVE_VIEW_MODEL_VALUES } from "./rive-values";
import { VINE_CONFIGS, VINE_GLOBAL_COLORS } from "./vine-values";
import { BOOK_CONFIG } from "./book-values";
import { launchBookButterflies } from "./butterflies";
import { IdleButterflies } from "./idle-butterflies";
import { PageLoader } from "./page-loader";
import { isLiteMode, onLiteModeChange } from "./performance-mode";
import { isPageAsleep, onPageSleepChange } from "./page-sleep";
import "./styles.css";

// Frame rate of the hero's Rive tree (see RiveCanvas).
const HERO_RIVE_FPS = 30;
const VINE_SLEEP_AFTER_FRAMES = 55;
const VINE_IDLE_FRAME_DELAY = 160;
// The vine physics runs at a fixed rate, in steps per second, whatever the
// real frame rate is. Its feel (how much the vines sag, how springy they are)
// depends on this number, so it is pinned instead of being left to follow the
// display or how busy the page is. 120 matches a 120Hz screen in Chrome.
const VINE_PHYSICS_RATE = 120;
const VINE_PHYSICS_STEP = 1000 / VINE_PHYSICS_RATE;
// At most this many steps per drawn frame (below ~17fps the vines slow down
// a little instead of the page falling further behind).
const VINE_PHYSICS_MAX_STEPS = 7;
// How long after the last scroll event the vines wake up again (ms).
const VINE_SCROLL_SLEEP_RELEASE = 90;
// How long after the last window-resize event the vines are still carried
// along with their ends instead of being pulled by them (ms).
const VINE_RESIZE_CARRY_RELEASE = 220;
// While they sleep, the vines' colour follows the scroll in steps this big
// (% of the cold-to-warm blend).
const VINE_SCROLL_COLOR_STEP = 4;
// How recently the pointer must have moved over a vine to wake it mid-scroll (ms).
const VINE_POINTER_AWAKE_TIME = 300;
// The flower's three shapes (from public/document.svg, viewBox 23x21).
const VINE_FLOWER_PATHS = {
  petalLight:
    "M4.471,14.297C4.834,5.794 8.965,-0.123 11.864,0.089C14.764,0.301 19.215,8.046 18.951,15.464",
  petal:
    "M14.828,18.59C19.867,17.069 22.497,3.676 18.902,3.501C17.764,3.446 15.103,7.149 12.461,13.69C10.033,7.627 4.528,3.584 2.975,4.029C0.29,4.798 3.107,22.129 14.828,18.59Z",
  base:
    "M13.736,20.821C17.972,20.372 23.585,13.296 22.57,9.812C22.317,8.942 16.443,10.02 12.322,16.419C7.76,11.704 1.22,9.079 0.215,10.305C-0.598,11.297 3.885,21.867 13.736,20.821Z",
};

// The one-off gust the vines get while they are revealed, so they wiggle once
// and settle: it starts `delay` ms after they mount (the reveal itself runs
// from 150ms to 1850ms), lasts `duration` ms, and pushes one way then the
// other with up to `strength` px per frame of force at the middle of a vine.
const VINE_REVEAL_WIGGLE = { delay: 550, duration: 1100, strength: 0.60 };

function detectViewModelPropertyType(property) {
  if (!property) return null;
  if (typeof property.trigger === "function") return "trigger";
  if (typeof property.rgb === "function") return "color";
  if (Array.isArray(property.values)) return "enum";
  if (typeof property.value === "number") return "number";
  if (typeof property.value === "string") return "string";
  if (typeof property.value === "boolean") return "boolean";
  if (typeof property.length === "number" && typeof property.instanceAt === "function") {
    return "list";
  }
  return "unknown";
}

function signedColorToRgba(value) {
  const unsigned = Number(value) >>> 0;
  return {
    a: (unsigned >>> 24) & 255,
    r: (unsigned >>> 16) & 255,
    g: (unsigned >>> 8) & 255,
    b: unsigned & 255,
  };
}

function colorPartToHex(value) {
  return value.toString(16).padStart(2, "0");
}

function signedColorToHex(value) {
  const { r, g, b } = signedColorToRgba(value);
  return `#${colorPartToHex(r)}${colorPartToHex(g)}${colorPartToHex(b)}`;
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
  };
}

function cleanNumber(value) {
  if (!Number.isFinite(value)) return value;
  return Number.parseFloat(value.toFixed(6));
}

function snapshotViewModelProperty(property) {
  const type = detectViewModelPropertyType(property);
  const base = {
    name: property?.name ?? null,
    type,
  };

  if (!property) return base;
  if (type === "trigger") return base;
  if (type === "color") {
    const rgba = signedColorToRgba(property.value);
    return {
      ...base,
      value: property.value,
      hex: signedColorToHex(property.value),
      alpha: rgba.a,
      rgba,
    };
  }
  if (type === "enum") {
    return {
      ...base,
      value: property.value,
      valueIndex: property.valueIndex,
      values: property.values,
    };
  }
  if (type === "list") {
    return {
      ...base,
      length: property.length,
    };
  }

  return {
    ...base,
    value: typeof property.value === "number" ? cleanNumber(property.value) : property.value,
  };
}

function resolveViewModelProperty(instance, path) {
  if (!instance) return null;

  const readers = [
    instance.number?.bind(instance),
    instance.string?.bind(instance),
    instance.boolean?.bind(instance),
    instance.color?.bind(instance),
    instance.enum?.bind(instance),
    instance.trigger?.bind(instance),
    instance.list?.bind(instance),
  ];

  for (const read of readers) {
    if (!read) continue;
    const property = read(path);
    if (property) return property;
  }

  return null;
}

function createRiveController(riveInstance) {
  const getViewModelByName = (name) => {
    if (!name) return riveInstance.defaultViewModel?.() ?? null;
    return riveInstance.viewModelByName(name) ?? null;
  };

  const getViewModelInstance = (viewModelName, instanceName) => {
    const viewModel = getViewModelByName(viewModelName);
    if (!viewModel) return null;
    if (instanceName) return viewModel.instanceByName(instanceName) ?? null;
    return viewModel.defaultInstance?.() ?? viewModel.instance?.() ?? null;
  };

  const bindViewModel = (viewModelName, instanceName) => {
    const instance = getViewModelInstance(viewModelName, instanceName);
    if (!instance) return null;
    riveInstance.bindViewModelInstance(instance);
    return {
      viewModelName: instance.viewModelName,
      properties: instance.properties.map((property) =>
        snapshotViewModelProperty(resolveViewModelProperty(instance, property.name)),
      ),
    };
  };

  return {
    rive: riveInstance,
    getSummary() {
      return {
        activeArtboard: riveInstance.activeArtboard,
        animationNames: riveInstance.animationNames,
        stateMachineNames: riveInstance.stateMachineNames,
        viewModelCount: riveInstance.viewModelCount,
      };
    },
    listViewModels() {
      return Array.from({ length: riveInstance.viewModelCount }, (_, index) => {
        const viewModel = riveInstance.viewModelByIndex(index);
        if (!viewModel) return null;
        return {
          name: viewModel.name,
          instanceCount: viewModel.instanceCount,
          instanceNames: viewModel.instanceNames,
          properties: viewModel.properties.map((property) => property.name),
        };
      }).filter(Boolean);
    },
    bindViewModel,
    getBoundViewModel() {
      const instance = riveInstance.viewModelInstance;
      if (!instance) return null;
      return {
        viewModelName: instance.viewModelName,
        properties: instance.properties.map((property) =>
          snapshotViewModelProperty(resolveViewModelProperty(instance, property.name)),
        ),
      };
    },
    getProperty(path) {
      const instance = riveInstance.viewModelInstance;
      const property = resolveViewModelProperty(instance, path);
      return snapshotViewModelProperty(property);
    },
    setProperty(path, value) {
      const instance = riveInstance.viewModelInstance;
      const property = resolveViewModelProperty(instance, path);
      const type = detectViewModelPropertyType(property);

      if (!property) {
        throw new Error(`View model property not found: ${path}`);
      }

      if (type === "trigger") {
        property.trigger();
        return snapshotViewModelProperty(property);
      }

      if (type === "color") {
        if (typeof value === "string") {
          const rgb = hexToRgb(value);
          if (!rgb) throw new Error(`Invalid color value: ${value}`);
          property.argb(signedColorToRgba(property.value).a, rgb.r, rgb.g, rgb.b);
          return snapshotViewModelProperty(property);
        }

        if (value && typeof value === "object") {
          const rgb = hexToRgb(value.hex ?? signedColorToHex(property.value));
          if (!rgb) throw new Error(`Invalid color value: ${value.hex}`);
          property.argb(value.alpha ?? signedColorToRgba(property.value).a, rgb.r, rgb.g, rgb.b);
          return snapshotViewModelProperty(property);
        }
      }

      if (type === "enum" && typeof value === "number") {
        property.valueIndex = value;
        return snapshotViewModelProperty(property);
      }

      property.value = value;
      return snapshotViewModelProperty(property);
    },
  };
}

function applyViewModelValues(controller, values) {
  values.forEach((property) => {
    if (property.type === "trigger" || property.type === "list") return;
    controller.setProperty(property.name, property.value);
  });
}

function setRockMetafyHoverState(value) {
  window.rockMetafyHoverState = value;
  try {
    window.rockMetafyRive?.setProperty("booleanProperty", value);
  } catch (error) {
    console.warn("Could not update rock-metafy booleanProperty", error);
  }
}

function XIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="icon">
      {/* Thick hollow diagonal (top-left to bottom-right)... */}
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M3 3h5.6L21 21h-5.6L3 3Zm2.7 1.4 10.4 15.2h2.2L7.9 4.4H5.7Z"
      />
      {/* ...crossed by a thin diagonal that breaks around it. */}
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        d="M20.2 3.2 13.7 10.5M10.3 13.5 3.8 20.8"
      />
    </svg>
  );
}

function LinkedinIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="icon">
      <circle cx="5.2" cy="5.3" r="2.1" fill="currentColor" />
      <rect x="3.4" y="9" width="3.6" height="11.5" rx="0.4" fill="currentColor" />
      <path
        fill="currentColor"
        d="M9.8 9h3.4v1.7c.6-1.1 1.9-2 3.8-2 3.2 0 4 2.1 4 5v6.8h-3.6v-6c0-1.5-.3-2.8-1.9-2.8s-2.1 1.2-2.1 2.8v6H9.8V9Z"
      />
    </svg>
  );
}

// View model number on the hero tree that follows the section-1 scroll.
const TREE_COLOR_PROPERTY = "tree-color";
// Intro for the hero frame: the view model's "hight" number starts at `from`
// and eases down to its saved value (rive-values.js) while the text reveals.
const HERO_HEIGHT_INTRO = { property: "hight", from: 1, duration: 1600, delay: 300 };

function RiveCanvas({ onReady }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    let riveInstance;
    let observer;
    let visibilityCleanup;
    let readyFrame = 0;
    // Keep content available if the engine cannot initialize or the request hangs.
    const readyFallback = window.setTimeout(() => onReady(true), 3000);

    const sizeCanvas = () => {
      resizeRiveCanvas(riveInstance, canvas, RIVE_HERO_MAX_DPR);
    };

    sizeCanvas();
    riveInstance = new Rive({
      src: `${import.meta.env.BASE_URL}portfolio-tree.riv`,
      canvas,
      artboard: "main",
      stateMachines: "State Machine 1",
      autoplay: true,
      layout: new Layout({
        fit: Fit.Cover,
        alignment: Alignment.Center,
      }),
      onLoad: () => {
        sizeCanvas();
        setRivePlayback(riveInstance, isElementVisibleInViewport(canvas) && !isPageAsleep());

        const controller = createRiveController(riveInstance);
        if (riveInstance.viewModelCount > 0) {
          controller.bindViewModel();
          applyViewModelValues(controller, RIVE_VIEW_MODEL_VALUES);
        }
        window.cardFireRive = controller;
        window.dispatchEvent(new CustomEvent("card-fire-rive-ready"));
        connectTreeColorToScroll();
        playHeightIntro();
        // Once the first frames are on screen, fade the canvas in and retire
        // the poster (see .rive-layer in styles.css).
        readyFrame = requestAnimationFrame(() => {
          readyFrame = requestAnimationFrame(() => {
            canvas.parentElement?.classList.add("is-rive-ready");
            window.clearTimeout(readyFallback);
            onReady(true);
          });
        });
      },
      onLoadError: (error) => {
        console.error("Failed to load the hero Rive", error);
        window.clearTimeout(readyFallback);
        onReady(true);
      },
    });

    // Ease "hight" from its intro value to its saved resting value.
    let heightFrame = 0;
    const playHeightIntro = () => {
      const property = riveInstance.viewModelInstance?.number(HERO_HEIGHT_INTRO.property) ?? null;
      if (!property) {
        console.warn(`Rive: number property "${HERO_HEIGHT_INTRO.property}" not found on the bound view model`);
        return;
      }
      const target = property.value;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

      const { from, duration, delay } = HERO_HEIGHT_INTRO;
      property.value = from;
      const startTime = performance.now() + delay;
      const step = (now) => {
        const t = clampValue((now - startTime) / duration, 0, 1);
        // Ease in and out: a gentle start, fastest in the middle, soft landing.
        const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
        property.value = from + (target - from) * eased;
        heightFrame = t < 1 ? requestAnimationFrame(step) : 0;
      };
      heightFrame = requestAnimationFrame(step);
    };

    // Drive the view model's "tree-color" number (0-100) from the section-1
    // scroll: 0 at the start of the hero scroll, 100 at the end (the same
    // progress that shrinks the hero).
    let treeColorProperty = null;
    let disconnectTreeColor = () => {};
    const scrollWrapper = canvas.closest(".section-1-scroll");
    const connectTreeColorToScroll = () => {
      treeColorProperty = riveInstance.viewModelInstance?.number(TREE_COLOR_PROPERTY) ?? null;
      if (!treeColorProperty) {
        console.warn(`Rive: number property "${TREE_COLOR_PROPERTY}" not found on the bound view model`);
        return;
      }
      let previousValue;
      disconnectTreeColor = observeScrollProgress(scrollWrapper, (progress) => {
        const value = Math.round(progress * 1000) / 10;
        if (value === previousValue) return;
        previousValue = value;
        treeColorProperty.value = value;
      });
    };

    observer = new ResizeObserver(sizeCanvas);
    observer.observe(canvas);
    visibilityCleanup = observeRiveVisibility(canvas, () => riveInstance);
    window.addEventListener(RIVE_QUALITY_EVENT, sizeCanvas);
    // The tree always draws at HERO_RIVE_FPS: its motion is slow, so 30fps
    // looks the same at half the work. (A cap holds for every Rive while
    // it's set, so it's only set while the tree is on screen.)
    const capObserver = new IntersectionObserver(([entry]) => {
      setRiveFrameCap("hero", entry?.isIntersecting ? HERO_RIVE_FPS : null);
    });
    capObserver.observe(canvas);

    return () => {
      capObserver.disconnect();
      setRiveFrameCap("hero", null);
      window.clearTimeout(readyFallback);
      if (readyFrame) cancelAnimationFrame(readyFrame);
      observer?.disconnect();
      window.removeEventListener(RIVE_QUALITY_EVENT, sizeCanvas);
      visibilityCleanup?.();
      disconnectTreeColor();
      if (heightFrame) cancelAnimationFrame(heightFrame);
      if (window.cardFireRive?.rive === riveInstance) {
        delete window.cardFireRive;
      }
      riveInstance?.cleanup();
    };
  }, [onReady]);

  return <canvas ref={canvasRef} />;
}

const LEAF_FILL_COLOR = "#8BAF58";

// Settings every vine shares; an entry in VINE_CONFIGS (src/vine-values.js)
// only lists what is its own, and can override any of these.
const DEFAULT_VINE_CONFIG = {
  // What the vine hangs between: a spot on each element, as a share of its
  // width (X) and height (Y).
  fromSelector: ".copy-card",
  fromX: 1,
  fromY: 0.5,
  toSelector: ".center-content",
  toX: 1.08,
  toY: 0.4,
  // The rope: number of points, tightening passes and strength, weight, how
  // hard the pointer pushes it, and how deep it hangs when first created.
  points: 20,
  iterations: 7,
  stiffness: 0.75,
  gravity: 2,
  pointerStrength: 10,
  sag: 0.42,
  thickness: 5,
  // Leaves and flowers: how many, how big, along which stretch of the vine
  // (0 = card end, 1 = far end), and how unevenly spaced.
  leaves: 4,
  leafSize: 24,
  leafStart: 0,
  leafEnd: 0.9,
  leafJitter: 0.08,
  leafAngle: 68,
  flowers: 1,
  flowerSize: 23,
  flowerStart: 0,
  flowerEnd: 0.8,
  flowerJitter: 0.06,
  // The vine only runs while this much of this element is on screen.
  triggerSelector: ".center-content",
  triggerThreshold: 0.01,
  seed: 1201,
};

// Vines are desktop-only: phones skip them entirely (no drawing, no physics).
const VINES_HIDDEN_MEDIA = "(max-width: 600px)";

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(query).matches,
  );
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function clampValue(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function readNumber(value, fallback) {
  const nextValue = Number.parseFloat(value);
  return Number.isNaN(nextValue) ? fallback : nextValue;
}

function formatScrubNumber(value, step = 1) {
  const precision = step < 1 ? Math.min(4, Math.max(2, String(step).split(".")[1]?.length || 2)) : 2;
  const rounded = Number(value.toFixed(precision));
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function defaultBookPanelPosition() {
  if (typeof window === "undefined") return { x: 16, y: 16 };
  return {
    x: Math.max(12, window.innerWidth - 396),
    y: 16,
  };
}

function clampPanelPosition(position) {
  if (typeof window === "undefined") return position;
  return {
    x: clampValue(position.x, 8, Math.max(8, window.innerWidth - 80)),
    y: clampValue(position.y, 8, Math.max(8, window.innerHeight - 72)),
  };
}

// Smooth scrolling. Native scrolling would leave the scroll-linked hero and
// book (driven from JS) a frame behind the page, and Chrome on a Mac doesn't
// animate mouse-wheel steps at all; Lenis moves the page and the effects in
// the same frame.
// Whether lite mode is on (src/performance-mode.js), as React state.
function useLiteMode() {
  const [lite, setLite] = useState(isLiteMode);
  useEffect(() => {
    setLite(isLiteMode());
    return onLiteModeChange(setLite);
  }, []);
  return lite;
}

// Smooth scrolling, except in lite mode: Lenis scrolls from script, every
// frame on the main thread, so a struggling device stutters; the browser's
// own scrolling runs on the compositor and stays smooth.
function LenisSmoothScroll() {
  const lite = useLiteMode();
  useEffect(() => {
    if (lite || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return undefined;
    }

    const lenis = new Lenis({
      // How quickly the page catches up with the wheel/trackpad each frame:
      // lower is floatier but feels laggy (the page keeps gliding after the
      // fingers stop); 0.1 is Lenis's default.
      lerp: 0.14,
      smoothWheel: true,
      syncTouch: true,
    });

    // Only tick Lenis while it is easing a smooth scroll. An always-on loop
    // would wake the main thread every frame even when the page sits still.
    let frame = 0;
    const raf = (time) => {
      lenis.raf(time);
      frame = lenis.isScrolling === "smooth" ? requestAnimationFrame(raf) : 0;
    };
    const wake = () => {
      if (frame) return;
      // Forget the last frame time so the first frame after a rest does not
      // see a huge time step and jump straight to the target.
      lenis.time = 0;
      frame = requestAnimationFrame(raf);
    };
    const offVirtualScroll = lenis.on("virtual-scroll", wake);
    wake();

    return () => {
      offVirtualScroll?.();
      if (frame) cancelAnimationFrame(frame);
      lenis.destroy();
    };
  }, [lite]);

  return null;
}

// Share one progress sample between the hero's CSS, Rive tree, and vines.
// The wrapper stays in document flow: measure its geometry on resize, then
// scroll frames need only the scroll offset, without another layout query.
const scrollProgressTrackers = new WeakMap();

function observeScrollProgress(wrapper, onProgress) {
  if (!wrapper) return () => {};
  let tracker = scrollProgressTrackers.get(wrapper);
  if (!tracker) {
    const listeners = new Set();
    let frame = 0;
    let geometryDirty = true;
    let top = 0;
    let distance = 1;
    tracker = { progress: undefined, listeners };
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      frame = 0;
      const scroll = window.scrollY;
      if (geometryDirty) {
        const rect = wrapper.getBoundingClientRect();
        top = rect.top + scroll;
        distance = Math.max(1, rect.height - window.innerHeight);
        geometryDirty = false;
      }
      const progress = motionPreference.matches
        ? 0
        : Number(clampValue((scroll - top) / distance, 0, 1).toFixed(4));
      if (progress === tracker.progress) return;
      tracker.progress = progress;
      listeners.forEach((listener) => listener(progress));
    };
    const requestUpdate = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const invalidateGeometry = () => {
      geometryDirty = true;
      requestUpdate();
    };
    const observer = new ResizeObserver(invalidateGeometry);
    observer.observe(wrapper);
    motionPreference.addEventListener("change", requestUpdate);
    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", invalidateGeometry);
    tracker.disconnect = () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      motionPreference.removeEventListener("change", requestUpdate);
      window.removeEventListener("scroll", requestUpdate);
      window.removeEventListener("resize", invalidateGeometry);
    };
    scrollProgressTrackers.set(wrapper, tracker);
    update();
  }
  tracker.listeners.add(onProgress);
  onProgress(tracker.progress);
  return () => {
    tracker.listeners.delete(onProgress);
    if (tracker.listeners.size === 0) {
      tracker.disconnect();
      scrollProgressTrackers.delete(wrapper);
    }
  };
}

// Writes the scroll progress of `wrapperRef` as a CSS custom property onto
// the elements inside it that match `targetSelector`. The property is
// registered as non-inherited (styles.css), so only those elements restyle on
// a scroll frame, not everything inside the wrapper.
// `step` (optional) rounds the value, so the targets only change (and
// repaint) once per step instead of on every scroll frame.
function useScrollProgress(wrapperRef, property, reducedMotionValue, targetSelector, step = 0) {
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;
    const targets = targetSelector ? [...wrapper.querySelectorAll(targetSelector)] : [wrapper];
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let written;
    return observeScrollProgress(wrapper, (progress) => {
      let value = motionPreference.matches ? reducedMotionValue : progress;
      if (step && typeof value === "number") value = Number((Math.round(value / step) * step).toFixed(4));
      if (value === written) return;
      written = value;
      targets.forEach((target) => target.style.setProperty(property, String(value)));
    });
  }, [wrapperRef, property, reducedMotionValue, targetSelector, step]);
}

// Hero subtitle: each word is its own span so CSS can fade it up out of a
// blur, one word after another (see .reveal-blur-word).
function RevealSubtitle({ text }) {
  const words = text.trim().split(/\s+/);
  return (
    <p className="reveal-subtitle">
      {words.map((word, index) => (
        <React.Fragment key={`${word}-${index}`}>
          <span className="reveal-blur-word" style={{ "--word-index": index }}>
            {word}
          </span>
          {index < words.length - 1 ? " " : null}
        </React.Fragment>
      ))}
    </p>
  );
}

// Hero title with a word-by-word reveal: each word is its own span so CSS can
// sweep a gradient across it, one word after another (see .reveal-word).
function RevealTitle({ text }) {
  const words = text.trim().split(/\s+/);
  return (
    <h1 className="reveal-title">
      {words.map((word, index) => (
        <React.Fragment key={`${word}-${index}`}>
          <span className="reveal-word" style={{ "--word-index": index }}>
            {word}
          </span>
          {index < words.length - 1 ? " " : null}
        </React.Fragment>
      ))}
    </h1>
  );
}

// Giant "我希望" behind the hero. The glyphs and their progressive blur are
// baked into public/hero-backdrop.webp (drawing them live as blurred text was
// slowing the whole hero down). While it is revealed, the image is used as a
// mask over a sliding gradient (see .hero-backdrop-reveal); once that has
// played, only the plain image is left.
function HeroBackdropText() {
  const [revealing, setRevealing] = useState(
    () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  return (
    <div className={revealing ? "hero-backdrop-text is-revealing" : "hero-backdrop-text"} aria-hidden="true">
      <img src={`${import.meta.env.BASE_URL}hero-backdrop.webp`} alt="" decoding="sync" draggable="false" />
      {revealing ? (
        <span className="hero-backdrop-reveal" onAnimationEnd={() => setRevealing(false)} />
      ) : null}
    </div>
  );
}

function seededNoise(seed, index) {
  const x = Math.sin(seed * 12.9898 + index * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Where one end of a vine hangs ("from" or "to"), in the vine layer's own
// coordinates: a spot on the element named by that end's selector, given as
// a share of the element's width and height (0-1, and beyond to reach past
// its edges).
// A fresh snapshot per vine frame, collected before changing any SVG/style.
// All vines sharing an anchor reuse the same rect and container dimensions.
function createVineFrameGeometry(container) {
  const rects = new Map();
  const elements = new Map();
  const measure = (element) => {
    if (!rects.has(element)) rects.set(element, element.getBoundingClientRect());
    return rects.get(element);
  };
  const select = (selector) => {
    if (!elements.has(selector)) elements.set(selector, document.querySelector(selector));
    return elements.get(selector);
  };
  return {
    measure,
    select,
    containerRect: measure(container),
    width: container.clientWidth,
    height: container.clientHeight,
  };
}

function resolveVineAnchor(config, prefix, container, geometry) {
  const { containerRect, width, height, measure, select } = geometry;
  // Rects include ancestor transforms; convert to unscaled vine coordinates.
  const scaleX = width ? containerRect.width / width : 1;
  const scaleY = height ? containerRect.height / height : 1;
  const rect = measure(select(config[`${prefix}Selector`]) ?? container);
  return {
    x: (rect.left + rect.width * config[`${prefix}X`] - containerRect.left) / scaleX,
    y: (rect.top + rect.height * config[`${prefix}Y`] - containerRect.top) / scaleY,
  };
}

function getElementVisibilityRatio(element, geometry) {
  if (!element) return 1;
  const rect = geometry.measure(element);
  const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
  const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
  const area = Math.max(1, rect.width * rect.height);
  return (visibleWidth * visibleHeight) / area;
}

function isVineTriggerActive(config, geometry) {
  if (!config.triggerSelector) return true;
  const element = geometry.select(config.triggerSelector);
  if (!element) return true;
  return getElementVisibilityRatio(element, geometry) >= config.triggerThreshold;
}

function createVineParticles(config, start, end) {
  const count = clampValue(Math.round(config.points), 4, 80);
  return Array.from({ length: count }, (_, index) => {
    const t = index / (count - 1);
    const curve = Math.sin(t * Math.PI) * config.sag * 120;
    const x = start.x + (end.x - start.x) * t;
    const y = start.y + (end.y - start.y) * t + curve;
    return { x, y, px: x, py: y };
  });
}

function buildVinePath(points) {
  if (points.length < 2) return "";

  let path = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    path += ` Q ${current.x.toFixed(2)} ${current.y.toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
  }

  const last = points[points.length - 1];
  return `${path} L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
}

// The simulated points are the control points of the stem's curve, so the
// drawn line passes near them, not through them. This is the spot on the
// drawn line that belongs to point `index` (the middle of its curve piece).
function getVineCurvePoint(points, index) {
  const point = points[index];
  const before = points[index - 1];
  const after = points[index + 1];
  const from = index === 1 ? before : { x: (before.x + point.x) / 2, y: (before.y + point.y) / 2 };
  const to = { x: (point.x + after.x) / 2, y: (point.y + after.y) / 2 };
  return {
    x: from.x * 0.25 + point.x * 0.5 + to.x * 0.25,
    y: from.y * 0.25 + point.y * 0.5 + to.y * 0.25,
  };
}

function buildVineLeaves(points, config) {
  const count = Math.round(config.leaves);
  if (points.length < 4 || count <= 0) return [];

  const start = Math.min(config.leafStart, config.leafEnd);
  const end = Math.max(config.leafStart, config.leafEnd);
  const range = Math.max(0.01, end - start);

  return Array.from({ length: count }, (_, index) => {
    const baseT = (index + 1) / (count + 1);
    const jitter = (seededNoise(config.seed, index) - 0.5) * config.leafJitter;
    const t = clampValue(start + baseT * range + jitter, 0.02, 0.98);
    const pointIndex = clampValue(Math.round(t * (points.length - 1)), 1, points.length - 2);
    const before = points[pointIndex - 1];
    const after = points[pointIndex + 1];
    let tangentAngle = Math.atan2(after.y - before.y, after.x - before.x);
    if (Math.cos(tangentAngle) < 0) {
      tangentAngle += Math.PI;
    }
    const angle = (tangentAngle * 180) / Math.PI;
    const side = seededNoise(config.seed + 29, index) > 0.5 ? 1 : -1;
    const scale = 0.78 + seededNoise(config.seed + 71, index) * 0.38;
    // The leaf is attached on the drawn line itself: its stalk end sits on
    // the middle of the line and the leaf turns around that point.
    const onLine = getVineCurvePoint(points, pointIndex);
    return {
      id: `${pointIndex}-${index}`,
      x: onLine.x,
      y: onLine.y,
      angle: angle + side * (config.leafAngle + seededNoise(config.seed + 113, index) * 10),
      size: config.leafSize * scale,
    };
  });
}

function buildVineFlowers(points, config) {
  const count = Math.round(config.flowers);
  if (points.length < 4 || count <= 0) return [];

  const start = Math.min(config.flowerStart, config.flowerEnd);
  const end = Math.max(config.flowerStart, config.flowerEnd);
  const range = Math.max(0.01, end - start);

  return Array.from({ length: count }, (_, index) => {
    const baseT = (index + 1) / (count + 1);
    const jitter = (seededNoise(config.seed + 401, index) - 0.5) * config.flowerJitter;
    const t = clampValue(start + baseT * range + jitter, 0.02, 0.98);
    const pointIndex = clampValue(Math.round(t * (points.length - 1)), 1, points.length - 2);
    const before = points[pointIndex - 1];
    const after = points[pointIndex + 1];
    let tangentAngle = Math.atan2(after.y - before.y, after.x - before.x);
    if (Math.cos(tangentAngle) < 0) {
      tangentAngle += Math.PI;
    }
    const scale = 0.86 + seededNoise(config.seed + 503, index) * 0.28;
    // The flower stands on the drawn line, upright to it.
    const onLine = getVineCurvePoint(points, pointIndex);
    return {
      id: `${pointIndex}-${index}`,
      x: onLine.x,
      y: onLine.y,
      angle: (tangentAngle * 180) / Math.PI,
      size: config.flowerSize * scale,
    };
  });
}

function vineLeafTransform(leaf) {
  return `translate(${leaf.x.toFixed(2)} ${leaf.y.toFixed(2)}) rotate(${leaf.angle.toFixed(2)})`;
}

function vineFlowerTransform(flower) {
  return `translate(${flower.x.toFixed(2)} ${flower.y.toFixed(2)}) rotate(${flower.angle.toFixed(2)}) translate(${(-flower.size / 2).toFixed(2)} ${(-flower.size * (21 / 23)).toFixed(2)}) scale(${(flower.size / 23).toFixed(4)})`;
}

// Moves one vine's SVG elements to its latest simulated shape, straight on
// the DOM. The <g> holds, in order: the stem, its leaves, its flowers (see
// the JSX in ProceduralVines).
function writeVineToDom(group, vine) {
  if (!group) return;
  const nodes = group.children;
  nodes[0]?.setAttribute("d", vine.path);
  vine.leaves.forEach((leaf, index) => {
    nodes[1 + index]?.setAttribute("transform", vineLeafTransform(leaf));
  });
  vine.flowers.forEach((flower, index) => {
    nodes[1 + vine.leaves.length + index]?.setAttribute("transform", vineFlowerTransform(flower));
  });
}

function ProceduralVines({ configs, colors: vineColors, ready }) {
  const containerRef = useRef(null);
  const pageVisibleRef = useRef(true);
  const pointerRef = useRef({ active: false, x: 0, y: 0 });
  const simulationRef = useRef(new Map());
  // The latest simulated vines. React renders from this, but only re-renders
  // when the set of vines being shown changes (structureRef); ordinary
  // frames of motion are written straight onto the SVG elements instead (see
  // writeVineToDom), which is much cheaper than a React render per frame.
  const renderedRef = useRef([]);
  const groupRefs = useRef(new Map());
  // The vines are drawn on two layers, one for each side of the card, so each
  // side can be slid as a whole while the page scrolls (see `frozen` below).
  const sideRefs = useRef({ left: null, right: null });
  const structureRef = useRef("");
  const [, setStructureVersion] = useState(0);
  // The intro sweep (a CSS mask animation); dropped once it has played so the
  // mask doesn't have to be re-applied on every vine frame afterwards.
  const [revealing, setRevealing] = useState(true);
  // When the reveal gust starts (ms, performance.now clock); set once on mount.
  const revealGustStartRef = useRef(null);

  useEffect(() => {
    if (!ready) return undefined;
    let frameId;
    let idleTimeoutId;
    let lastTime = performance.now();
    let physicsClock = 0;
    let wasPageVisible = !isPageAsleep();
    if (revealGustStartRef.current === null) {
      revealGustStartRef.current = performance.now() + VINE_REVEAL_WIGGLE.delay;
    }

    const scheduleUpdate = (delay = 0) => {
      if (delay > 0) {
        idleTimeoutId = window.setTimeout(() => {
          frameId = requestAnimationFrame(update);
        }, delay);
        return;
      }

      frameId = requestAnimationFrame(update);
    };

    const resetVineMotion = () => {
      pointerRef.current.active = false;
      simulationRef.current.forEach((simulation) => {
        if (!Array.isArray(simulation.particles)) return;
        simulation.particles = simulation.particles.map((particle) => ({
          ...particle,
          px: particle.x,
          py: particle.y,
        }));
        simulation.settleFrames = 0;
        simulation.asleep = false;
      });
    };

    // Asleep (src/page-sleep.js): the loop stops entirely (see update) and
    // starts again on waking.
    const updatePageVisibility = () => {
      const isPageVisible = !isPageAsleep();
      pageVisibleRef.current = isPageVisible;

      if (isPageVisible && !wasPageVisible) {
        lastTime = performance.now();
        resetVineMotion();
        cancelAnimationFrame(frameId);
        window.clearTimeout(idleTimeoutId);
        scheduleUpdate();
      }

      wasPageVisible = isPageVisible;
    };

    updatePageVisibility();
    const offPageSleep = onPageSleepChange(updatePageVisibility);

    const updatePointer = (event) => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const scaleX = container.clientWidth ? rect.width / container.clientWidth : 1;
      const scaleY = container.clientHeight ? rect.height / container.clientHeight : 1;
      pointerRef.current = {
        active: true,
        x: (event.clientX - rect.left) / scaleX,
        y: (event.clientY - rect.top) / scaleY,
        movedAt: performance.now(),
      };
    };

    const clearPointer = () => {
      pointerRef.current.active = false;
    };

    window.addEventListener("pointermove", updatePointer, { passive: true });
    window.addEventListener("pointerleave", clearPointer);

    // While the page is scrolling the vines sleep: no physics and no
    // reshaping. The hero changes shape as it scrolls, which moves both the
    // card the vines hang from and the edge they run to, so each side's layer
    // is stretched and shifted to keep its vines' ends on both - a transform
    // the browser can apply without repainting. Their colour still follows
    // the scroll, in small steps (VINE_SCROLL_COLOR_STEP) so they are
    // repainted a few dozen times instead of on every frame. Moving the
    // pointer over a vine wakes just that vine until the scroll ends. When
    // the scroll stops, all the vines wake up exactly where they are shown.
    let scrolling = false;
    let scrollTimer;
    let frozen = null;
    let colorMixRef = null;

    // Off screen (the page scrolled past the hero) the vines stop entirely:
    // no frames, no layout reads on scroll. Coming back wakes them.
    let onScreen = true;
    const screenObserver =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => {
            const next = Boolean(entry?.isIntersecting);
            if (next === onScreen) return;
            onScreen = next;
            if (onScreen) {
              lastTime = performance.now();
              resetVineMotion();
              runNow();
            }
          });

    const runNow = () => {
      window.clearTimeout(idleTimeoutId);
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(update);
    };
    const sleepFor = (release) => {
      scrolling = true;
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        scrolling = false;
        runNow();
      }, release);
      runNow();
    };
    const onScroll = () => {
      if (onScreen) sleepFor(VINE_SCROLL_SLEEP_RELEASE);
    };
    // Resizing the window moves the vines' ends in jumps, which, fed straight
    // to the physics, throws the vines around. While a resize is going on,
    // each vine is instead carried along with its two ends (see `resizing`
    // in the update below): it stays a real, undistorted vine, just re-spanned.
    let resizing = false;
    let resizeTimer;
    const onResize = () => {
      resizing = true;
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizing = false;
      }, VINE_RESIZE_CARRY_RELEASE);
      runNow();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    if (containerRef.current) screenObserver?.observe(containerRef.current);

    const update = (time) => {
      const container = containerRef.current;
      if (!container) {
        scheduleUpdate(VINE_IDLE_FRAME_DELAY);
        return;
      }

      if (!pageVisibleRef.current) {
        lastTime = time;
        return;
      }

      // Colour follows the hero scroll, in steps (VINE_SCROLL_COLOR_STEP), so
      // the vines are repainted a few dozen times over the scroll instead of
      // on every frame.
      {
        const progress = scrollProgressTrackers.get(container.closest(".section-1-scroll"))?.progress ?? 0;
        const colorMix = Math.round(((1 - progress) * 100) / VINE_SCROLL_COLOR_STEP) * VINE_SCROLL_COLOR_STEP;
        if (colorMix !== colorMixRef) {
          colorMixRef = colorMix;
          container.style.setProperty("--vine-color-mix", `${colorMix}%`);
        }
      }

      // Off screen: stop here; the screen observer restarts the loop.
      if (!onScreen) {
        lastTime = time;
        return;
      }

      const rawDelta = time - lastTime;
      if (rawDelta > 250) {
        lastTime = time;
        resetVineMotion();
      }

      const geometry = createVineFrameGeometry(container);
      const activeConfigs = configs.filter((config) => isVineTriggerActive(config, geometry));
      if (activeConfigs.length === 0) {
        lastTime = time;
        scheduleUpdate(VINE_IDLE_FRAME_DELAY);
        return;
      }

      const anchors = new Map(activeConfigs.map((config) => [config.id, {
        start: resolveVineAnchor(config, "from", container, geometry),
        end: resolveVineAnchor(config, "to", container, geometry),
      }]));

      // A "fit" is a horizontal stretch plus a shift: x -> x * sx + tx,
      // y -> y + ty. It is how a sleeping side is kept on the hero (below).
      const noFit = { sx: 1, tx: 0, ty: 0 };
      const applyFit = (fit, point) => ({ x: point.x * fit.sx + fit.tx, y: point.y + fit.ty });
      const undoFit = (fit) => ({ sx: 1 / fit.sx, tx: -fit.tx / fit.sx, ty: -fit.ty });
      // Rewrites a vine from the coordinates it was last drawn in (`baked`)
      // into real ones, given its side's current fit - so it does not move
      // on screen - and drops its old momentum.
      const bakeFit = (simulation, fit) => {
        const back = undoFit(simulation.baked ?? noFit);
        const move = (point) => applyFit(fit, applyFit(back, point));
        simulation.particles = simulation.particles.map((particle) => {
          const moved = move(particle);
          return { x: moved.x, y: moved.y, px: moved.x, py: moved.y };
        });
        simulation.start = move(simulation.start);
        simulation.end = move(simulation.end);
      };
      const pointerNow = pointerRef.current;
      const pointerMoving =
        pointerNow.active && time - (pointerNow.movedAt ?? 0) < VINE_POINTER_AWAKE_TIME;

      if (scrolling) {
        if (!frozen) {
          frozen = { left: noFit, right: noFit };
          simulationRef.current.forEach((simulation) => {
            // Where the vine's two ends were when the scroll began.
            simulation.frozenStart = simulation.start;
            simulation.frozenEnd = simulation.end;
            simulation.baked = noFit;
            simulation.awake = false;
          });
        }
        // Fit each side's layer to the hero as it is now: stretched sideways
        // and shifted so that both ends of its vines - at the card and at the
        // hero's edge - land where they belong. (One fit per side, taken from
        // its first vine; the others differ by a pixel or two, off screen.)
        ["left", "right"].forEach((side) => {
          const config = activeConfigs.find((item) => {
            const simulation = simulationRef.current.get(item.id);
            return simulation?.side === side && simulation.frozenStart;
          });
          if (!config) return;
          const simulation = simulationRef.current.get(config.id);
          const { start: liveStart, end: liveEnd } = anchors.get(config.id);
          const span = simulation.frozenEnd.x - simulation.frozenStart.x;
          const sx = Math.abs(span) > 1 ? clampValue((liveEnd.x - liveStart.x) / span, 0.5, 2) : 1;
          const fit = {
            sx,
            tx: liveStart.x - simulation.frozenStart.x * sx,
            ty: liveStart.y - simulation.frozenStart.y,
          };
          frozen[side] = fit;
          const layer = sideRefs.current[side];
          if (layer) {
            layer.style.transform = `matrix(${fit.sx.toFixed(5)}, 0, 0, 1, ${fit.tx.toFixed(2)}, ${fit.ty.toFixed(2)})`;
          }
        });
      } else if (frozen) {
        // The scroll stopped: write each side's fit into its vines' own
        // coordinates and drop the layer transform. Nothing moves on screen,
        // and the ends are already where the hero's edges are, so the
        // physics simply carries on from there.
        simulationRef.current.forEach((simulation, id) => {
          if (Array.isArray(simulation.particles) && simulation.start) {
            bakeFit(simulation, frozen[simulation.side] ?? noFit);
          }
          simulation.frozenStart = undefined;
          simulation.frozenEnd = undefined;
          simulation.baked = undefined;
          simulation.awake = false;
          simulation.settleFrames = 0;
          simulation.asleep = false;
          groupRefs.current.get(id)?.removeAttribute("transform");
        });
        Object.values(sideRefs.current).forEach((layer) => {
          if (layer) layer.style.transform = "";
        });
        frozen = null;
      }

      // Reveal gust: a push that swells, reverses and fades over its duration.
      const gustElapsed = time - revealGustStartRef.current;
      const gustActive = gustElapsed >= 0 && gustElapsed <= VINE_REVEAL_WIGGLE.duration;
      const gustPhase = gustActive ? gustElapsed / VINE_REVEAL_WIGGLE.duration : 0;
      const gustForce = gustActive
        ? Math.sin(gustPhase * Math.PI * 2) * Math.sin(gustPhase * Math.PI) * VINE_REVEAL_WIGGLE.strength
        : 0;

      // How many physics steps this frame owes. One on a display running at
      // VINE_PHYSICS_RATE; more when frames come slower (a busy or throttled
      // page), so the vines behave the same instead of going slack.
      physicsClock += Math.min(time - lastTime, 250);
      let physicsSteps = Math.round(physicsClock / VINE_PHYSICS_STEP);
      if (physicsSteps > VINE_PHYSICS_MAX_STEPS) {
        physicsSteps = VINE_PHYSICS_MAX_STEPS;
        physicsClock = 0;
      } else {
        physicsSteps = Math.max(0, physicsSteps);
        physicsClock -= physicsSteps * VINE_PHYSICS_STEP;
      }

      const nextRendered = activeConfigs.map((config, configIndex) => {
        const { start: liveStart, end: liveEnd } = anchors.get(config.id);
        const existing = simulationRef.current.get(config.id);

        if (frozen && existing) {
          // Sleeping through the scroll - unless the pointer is moved over
          // this vine, which wakes it (and only it) for the rest of the
          // scroll. An awake vine lives in real coordinates, so its side's
          // fit is undone on its own <g> (after the DOM writes below).
          const fit = frozen[existing.side] ?? noFit;
          if (!existing.awake) {
            const back = undoFit(existing.baked ?? noFit);
            const touched =
              pointerMoving &&
              config.pointerStrength > 0 &&
              existing.particles?.some((particle) => {
                const shown = applyFit(fit, applyFit(back, particle));
                return Math.hypot(shown.x - pointerNow.x, shown.y - pointerNow.y) < 90;
              });
            if (!touched) return existing.rendered;
            bakeFit(existing, fit);
            existing.awake = true;
          }
          existing.baked = fit;
        }

        const start = liveStart;
        const end = liveEnd;
        const pointer = pointerRef.current;
        const pointerNearby =
          config.pointerStrength > 0 &&
          pointer.active &&
          existing?.particles?.some(
            (particle) => Math.hypot(particle.x - pointer.x, particle.y - pointer.y) < 90,
          );
        const endpointMoved =
          !existing?.start ||
          Math.hypot(start.x - existing.start.x, start.y - existing.start.y) > 0.25 ||
          Math.hypot(end.x - existing.end.x, end.y - existing.end.y) > 0.25;

        if (existing?.asleep && !endpointMoved && !pointerNearby && !gustActive) {
          return existing.rendered;
        }

        let particles = existing?.particles ?? createVineParticles(config, start, end);

        if (resizing && particles === existing?.particles && existing.start) {
          // Carry the vine along: every point moves by its share of how far
          // the two ends moved (all of the start's move at the start, all of
          // the end's at the end), and its momentum is left untouched - so
          // the ends moving does not tug on it at all.
          const startMove = { x: start.x - existing.start.x, y: start.y - existing.start.y };
          const endMove = { x: end.x - existing.end.x, y: end.y - existing.end.y };
          particles = particles.map((particle, index) => {
            const t = index / (particles.length - 1);
            const dx = startMove.x + (endMove.x - startMove.x) * t;
            const dy = startMove.y + (endMove.y - startMove.y) * t;
            return { x: particle.x + dx, y: particle.y + dy, px: particle.px + dx, py: particle.py + dy };
          });
        }

        const delta = VINE_PHYSICS_STEP / 16.67;
        const segmentLength =
          Math.hypot(end.x - start.x, end.y - start.y) / Math.max(1, particles.length - 1);
        const gravity = config.gravity * 0.26 * delta;
        // Neighbouring vines are pushed in opposite directions.
        const gust = gustForce * (configIndex % 2 === 0 ? 1 : -1) * delta;

        // The physics always advances in steps of the same length, however
        // fast or slow the page is actually drawing (see VINE_PHYSICS_RATE).
        for (let physicsStep = 0; physicsStep < physicsSteps; physicsStep += 1) {
        particles = particles.map((particle, index) => {
          if (index === 0) return { ...particle, x: start.x, y: start.y, px: start.x, py: start.y };
          if (index === particles.length - 1) return { ...particle, x: end.x, y: end.y, px: end.x, py: end.y };

          const t = index / (particles.length - 1);
          // The gust pushes hardest in the middle of the vine.
          const gustWeight = Math.sin(t * Math.PI);
          const vx = (particle.x - particle.px) * 0.955;
          const vy = (particle.y - particle.py) * 0.93;
          const pointerDx = particle.x - pointer.x;
          const pointerDy = particle.y - pointer.y;
          const pointerDistance = Math.hypot(pointerDx, pointerDy) || 1;
          const pointerStrength =
            config.pointerStrength > 0 && pointer.active && pointerDistance < 90
              ? ((90 - pointerDistance) / 90) * 0.28 * config.pointerStrength * delta
              : 0;
          return {
            x: particle.x + vx + gust * 0.4 * gustWeight + (pointerDx / pointerDistance) * pointerStrength,
            y: particle.y + vy + gravity - gust * gustWeight + (pointerDy / pointerDistance) * pointerStrength,
            px: particle.x,
            py: particle.y,
          };
        });

        for (let pass = 0; pass < config.iterations; pass += 1) {
          particles[0].x = start.x;
          particles[0].y = start.y;
          particles[particles.length - 1].x = end.x;
          particles[particles.length - 1].y = end.y;

          for (let index = 0; index < particles.length - 1; index += 1) {
            const current = particles[index];
            const next = particles[index + 1];
            const dx = next.x - current.x;
            const dy = next.y - current.y;
            const distance = Math.hypot(dx, dy) || 1;
            const correction = ((distance - segmentLength) / distance) * config.stiffness;
            const offsetX = dx * correction * 0.5;
            const offsetY = dy * correction * 0.5;

            if (index !== 0) {
              current.x += offsetX;
              current.y += offsetY;
            }

            if (index + 1 !== particles.length - 1) {
              next.x -= offsetX;
              next.y -= offsetY;
            }
          }
        }
        }

        const settleFrames =
          !endpointMoved && !pointerNearby && !gustActive ? (existing?.settleFrames ?? 0) + 1 : 0;
        const side = existing?.side ?? (start.x < geometry.width / 2 ? "left" : "right");
        const rendered = {
          id: config.id,
          side,
          thickness: config.thickness,
          path: buildVinePath(particles),
          leaves: buildVineLeaves(particles, config),
          flowers: buildVineFlowers(particles, config),
        };

        simulationRef.current.set(config.id, {
          particles,
          start,
          end,
          side,
          settleFrames,
          asleep: settleFrames > VINE_SLEEP_AFTER_FRAMES,
          rendered,
          frozenStart: existing?.frozenStart,
          frozenEnd: existing?.frozenEnd,
          baked: frozen ? frozen[side] : undefined,
          awake: Boolean(frozen),
        });

        return rendered;
      });

      lastTime = time;
      const previousRendered = renderedRef.current;
      renderedRef.current = nextRendered;
      const structure = activeConfigs.map((config) => config.id).join("|");
      if (structure !== structureRef.current) {
        // The set of vines being shown changed: let React rebuild.
        structureRef.current = structure;
        setStructureVersion((version) => version + 1);
      } else {
        nextRendered.forEach((vine, index) => {
          if (previousRendered[index] !== vine) writeVineToDom(groupRefs.current.get(vine.id), vine);
        });
      }
      if (frozen) {
        activeConfigs.forEach((config) => {
          const simulation = simulationRef.current.get(config.id);
          if (!simulation?.awake) return;
          const back = undoFit(frozen[simulation.side] ?? noFit);
          groupRefs.current
            .get(config.id)
            ?.setAttribute(
              "transform",
              `matrix(${back.sx.toFixed(5)} 0 0 1 ${back.tx.toFixed(2)} ${back.ty.toFixed(2)})`,
            );
        });
      }

      const allActiveVinesSleeping = activeConfigs.every((config) => {
        const simulation = simulationRef.current.get(config.id);
        return simulation?.asleep;
      });
      scheduleUpdate(!frozen && allActiveVinesSleeping && !pointerRef.current.active ? VINE_IDLE_FRAME_DELAY : 0);
    };

    scheduleUpdate();
    return () => {
      cancelAnimationFrame(frameId);
      window.clearTimeout(idleTimeoutId);
      screenObserver?.disconnect();
      offPageSleep();
      window.removeEventListener("pointermove", updatePointer);
      window.removeEventListener("pointerleave", clearPointer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      window.clearTimeout(resizeTimer);
      window.clearTimeout(scrollTimer);
    };
  }, [configs, ready]);

  return (
    <>
      <div
        ref={containerRef}
        className={revealing ? "vine-layer vine-layer-reveal" : "vine-layer"}
        aria-hidden="true"
        // The colours at the end of the scroll; styles.css starts from the
        // --vine-cold-* colours and blends to these as the hero scroll progresses.
        style={{
          "--vine-warm-stem": vineColors.vineColor,
          "--vine-warm-leaf-fill": LEAF_FILL_COLOR,
          "--vine-warm-leaf-stroke": vineColors.leafStrokeColor,
        }}
        onAnimationEnd={(event) => {
          if (event.animationName === "vine-reveal") setRevealing(false);
        }}
      >
        {["left", "right"].map((side) => (
        // The scroll transform goes on this div, not the <svg>: moving an
        // <svg> element makes the browser lay out all its vines again.
        <div
          key={side}
          className="vine-side"
          ref={(node) => {
            sideRefs.current[side] = node;
          }}
        >
        <svg className="vine-side-svg">
        {renderedRef.current.filter((vine) => vine.side === side).map((vine) => (
          <g
            key={vine.id}
            ref={(node) => {
              if (node) groupRefs.current.set(vine.id, node);
              else groupRefs.current.delete(vine.id);
            }}
          >
            <path
              className="vine-stem"
              d={vine.path}
              stroke={vineColors.vineColor}
              strokeWidth={vine.thickness}
            />
            {vine.leaves.map((leaf) => (
              <path
                key={leaf.id}
                className="vine-leaf"
                d={`M 0 0 C ${leaf.size * 0.32} ${-leaf.size * 0.5}, ${leaf.size * 0.88} ${-leaf.size * 0.34}, ${leaf.size} 0 C ${leaf.size * 0.82} ${leaf.size * 0.34}, ${leaf.size * 0.32} ${leaf.size * 0.5}, 0 0 Z`}
                fill={LEAF_FILL_COLOR}
                stroke={vineColors.leafStrokeColor}
                strokeWidth={2}
                transform={vineLeafTransform(leaf)}
              />
            ))}
            {vine.flowers.map((flower) => (
              // Drawn inline (same shapes as /document.svg, 23x21) so CSS can
              // recolour the petals and base with the scroll.
              <g
                key={flower.id}
                className="vine-flower"
                transform={vineFlowerTransform(flower)}
              >
                <path className="vine-flower-petal-light" d={VINE_FLOWER_PATHS.petalLight} />
                <path className="vine-flower-petal" d={VINE_FLOWER_PATHS.petal} />
                <path className="vine-flower-base" d={VINE_FLOWER_PATHS.base} />
              </g>
            ))}
          </g>
        ))}
        </svg>
        </div>
        ))}
      </div>
      {/* Orange glow that rides the growing edges of the reveal (see
          .vine-reveal-glow); gone once the reveal has played. */}
      {revealing ? <div className="vine-reveal-glow" aria-hidden="true" /> : null}
    </>
  );
}

const TICKER_LOGOS = [
  { src: `${import.meta.env.BASE_URL}logo-black-2.svg`, alt: "PIG GY", className: "logo-ticker-black" },
  { src: `${import.meta.env.BASE_URL}logo-sheepy.svg`, alt: "Sheepy", className: "logo-ticker-sheepy" },
  { src: `${import.meta.env.BASE_URL}logo-nude-crock.svg`, alt: "Nude Crock", className: "logo-ticker-nude-crock" },
  { src: `${import.meta.env.BASE_URL}logo-metafy.svg`, alt: "Metafy", className: "logo-ticker-metafy" },
];

function LogoTickerGroup({ hidden = false }) {
  return (
    <div className="logo-ticker-group" aria-hidden={hidden || undefined}>
      {TICKER_LOGOS.map((logo) => (
        <div className="logo-ticker-slot" key={logo.src}>
          <img className={logo.className} src={logo.src} alt={hidden ? "" : logo.alt} />
        </div>
      ))}
    </div>
  );
}

function LogoTicker() {
  return (
    <div className="logo-ticker" aria-label="Client logos">
      <div className="logo-ticker-track">
        <LogoTickerGroup />
        {Array.from({ length: 5 }, (_, index) => (
          <LogoTickerGroup key={index} hidden />
        ))}
      </div>
    </div>
  );
}

const BOOK_EASING_OPTIONS = [
  "ease",
  "ease-in-out",
  "cubic-bezier(0.22, 0.61, 0.36, 1)",
  "cubic-bezier(0.65, 0, 0.35, 1)",
  "linear",
];

const BOOK_CONTENT_TYPES = ["image", "rive"];

const BOOK_RIVE_FIT_OPTIONS = [
  "contain",
  "cover",
  "fill",
  "fitWidth",
  "fitHeight",
  "none",
];

const BOOK_RIVE_ALIGNMENT_OPTIONS = [
  "center",
  "topCenter",
  "bottomCenter",
  "centerLeft",
  "centerRight",
];

function normalizeBookPage(page, index = 0) {
  const contentType = BOOK_CONTENT_TYPES.includes(page?.contentType)
    ? page.contentType
    : "image";
  return {
    id: page?.id || `page-${index + 1}`,
    label: page?.label || `Page ${index + 1}`,
    contentType,
    imageUrl: page?.imageUrl || "",
    backgroundPosition: page?.backgroundPosition || "center center",
    backgroundColor: page?.backgroundColor || "#ffffff",
    riveUrl: page?.riveUrl || "",
    riveArtboard: page?.riveArtboard || "",
    riveStateMachine: page?.riveStateMachine || "",
    riveFit: BOOK_RIVE_FIT_OPTIONS.includes(page?.riveFit) ? page.riveFit : "contain",
    riveAlignment: BOOK_RIVE_ALIGNMENT_OPTIONS.includes(page?.riveAlignment)
      ? page.riveAlignment
      : "center",
    riveWidth: readNumber(page?.riveWidth, 100),
    riveHeight: readNumber(page?.riveHeight, 100),
    riveX: readNumber(page?.riveX, 0),
    riveY: readNumber(page?.riveY, 0),
    riveVersion: page?.riveVersion || "",
    riveInteractive: page?.riveInteractive !== false,
    alt: page?.alt || page?.label || `Page ${index + 1}`,
  };
}

function normalizeBookConfig(config) {
  const pages = Array.isArray(config?.pages) ? config.pages.map(normalizeBookPage) : [];
  return {
    pages: pages.length ? pages : [normalizeBookPage(null, 0), normalizeBookPage(null, 1)],
    pageWidth: readNumber(config?.pageWidth, 360),
    pageRatio: readNumber(config?.pageRatio, 0.75),
    // Height is its own setting so width and height change independently;
    // older saved configs without it keep their width x ratio height.
    pageHeight: readNumber(
      config?.pageHeight,
      readNumber(config?.pageWidth, 360) * readNumber(config?.pageRatio, 0.75),
    ),
    bookScale: readNumber(config?.bookScale, 1),
    perspective: readNumber(config?.perspective, 1600),
    tiltX: readNumber(config?.tiltX, 12),
    flipDuration: readNumber(config?.flipDuration, 1100),
    turnUnlockDelay: readNumber(config?.turnUnlockDelay, 0),
    easing: config?.easing || "cubic-bezier(0.22, 0.61, 0.36, 1)",
    hoverLiftAngle: readNumber(config?.hoverLiftAngle, 10),
    lockedDuringTurn: config?.lockedDuringTurn !== false,
  };
}

function padBookPages(pages) {
  return pages.length % 2 === 0
    ? pages
    : [
        ...pages,
        {
          id: "generated-blank-back",
          label: "Blank back",
          contentType: "image",
          imageUrl: "",
          backgroundPosition: "center center",
          backgroundColor: "#ffffff",
          riveWidth: 100,
          riveHeight: 100,
          riveX: 0,
          riveY: 0,
          riveVersion: "",
          riveInteractive: true,
          alt: "Blank back page",
        },
      ];
}

const BOOK_AUTO_FLIP_DELAY = 50;
// The book starts closed: its cover lies over the right-hand pages and the
// closed book sits centred. When the book comes into view the cover swings
// open over the spine (this long, ms) while the book slides back to the
// centre, and the intro page riffle starts once the cover is
// BOOK_COVER_RIFFLE_AT of the way open. See .book-cover in styles.css.
const BOOK_COVER_OPEN_DURATION = 900;
const BOOK_COVER_RIFFLE_AT = 0.8;
// The butterflies sit on the chapter 1 spread (see FlipBook) and take off
// this long (ms) after the "Chapter 1" sheet has landed.
const BOOK_BUTTERFLIES_REST = 700;
// Blank sheets in front of the configured pages, riffled through on the way
// to chapter 1, and the gap between each of those flips.
const BOOK_INTRO_SHEETS = 4;
const BOOK_INTRO_FLIP_STAGGER = 80;
// Intro sheets and the chapter 1 reveal flip faster than normal pages (book
// flipDuration).
const BOOK_INTRO_FLIP_DURATION = 600;
// Spread index showing chapter 1; once reached, the book can't go back past it.
const BOOK_CHAPTER_SPREAD = BOOK_INTRO_SHEETS + 1;
// Depth gap between stacked sheets (see .book-sheet in styles.css). Must stay
// larger than the translateZ lift of decorations on a page (see
// archive/bookmark/README.md), and the rock page's butterflies above the
// rock (BOOK_ROCK_BUTTERFLIES_LIFT).
const BOOK_SHEET_DEPTH_STEP = 0.5;
// How high above the rock page its butterflies lie: over the rock
// (.vector-bender-rive-wrap is lifted 0.35px) and under the sheet above.
const BOOK_ROCK_BUTTERFLIES_LIFT = 0.42;
// Content pages, numbered from the first configured page (after the intro).
const BOOK_CHAPTER_PAGE = 2;
const BOOK_ILLUSTRATIONS_PAGE = 3;

const BOOK_INTRO_PAGES = Array.from({ length: BOOK_INTRO_SHEETS * 2 }, (_, index) => ({
  id: `intro-${index + 1}`,
  label: `Intro page ${index + 1}`,
  contentType: "image",
  imageUrl: "",
  alt: "Blank book page",
}));

// When a fast scroll leaves more than one page to turn, the gap between them (ms).
const BOOK_SCROLL_FLIP_STAGGER = 110;

function FlipBook({ config }) {
  const normalized = useMemo(() => normalizeBookConfig(config), [config]);
  const pages = useMemo(
    () => [...BOOK_INTRO_PAGES, ...padBookPages(normalized.pages)],
    [normalized.pages],
  );
  const sheets = useMemo(
    () =>
      Array.from({ length: Math.ceil(pages.length / 2) }, (_, index) => ({
        id: `sheet-${pages[index * 2]?.id || index}`,
        index,
        front: pages[index * 2],
        frontPageNumber: index * 2 + 1,
        back: pages[index * 2 + 1],
        backPageNumber: index * 2 + 2,
      })),
    [pages],
  );
  const [currentSpreadIndex, setCurrentSpreadIndex] = useState(0);
  const [turning, setTurning] = useState(false);
  const [animatingSheetIndex, setAnimatingSheetIndex] = useState(null);
  const [introComplete, setIntroComplete] = useState(false);
  // Cover: shut until the book is first seen, then open; landed once it lies
  // flat on the left (the decoration's left half is shown from then on).
  const [coverOpen, setCoverOpen] = useState(false);
  const [coverLanded, setCoverLanded] = useState(false);
  const minSpreadIndex = introComplete ? BOOK_CHAPTER_SPREAD : 0;

  useEffect(() => {
    if (currentSpreadIndex >= BOOK_CHAPTER_SPREAD) setIntroComplete(true);
  }, [currentSpreadIndex]);
  const unlockTimerRef = useRef(null);
  const animationTimerRef = useRef(null);
  const compositionRef = useRef(null);
  // A layer on the back of the "Chapter 1" sheet, for the butterflies that
  // ride it to the left page.
  const sheetButterfliesRef = useRef(null);
  // The book-wide layer the rock page's butterflies lie in (over that page,
  // not on it, so turning it doesn't carry them along).
  const butterfliesRef = useRef(null);
  // While they're out, the rock page doesn't lift on hover: lifted, it would
  // rise over them and hide them (.is-butterflies-out in styles.css).
  const [butterfliesOut, setButterfliesOut] = useState(false);
  const autoFlippedRef = useRef(false);

  // --- Scrolling through the section turns the pages -------------------
  // The section's scroll track is one stretch per page turn after the
  // chapter spread (contentSteps). Where the page is scrolled to names the
  // spread the book should be open at (scrollTarget), and the book turns
  // towards it one sheet at a time. Clicking a page still turns it, and
  // then scrolls the page to the matching position so the two never
  // disagree; while that scroll is under way (syncRef) the scroll position
  // is not read back, or it would undo the click halfway there.
  const contentSteps = Math.max(1, sheets.length - BOOK_CHAPTER_SPREAD);
  const [scrollTarget, setScrollTarget] = useState(null);
  const scrollStepRef = useRef(null);
  const syncRef = useRef(null);

  useEffect(() => {
    const track = compositionRef.current?.closest(".section-2-scroll");
    if (!track) return undefined;
    track.style.setProperty("--book-scroll-steps", String(contentSteps));

    let frame = 0;
    const read = () => {
      frame = 0;
      const rect = track.getBoundingClientRect();
      const distance = rect.height - window.innerHeight;
      // Not pinned (phones): there is no scroll stretch to drive the pages.
      if (distance < 40) {
        scrollStepRef.current = null;
        setScrollTarget(null);
        return;
      }
      const progress = clampValue(-rect.top / distance, 0, 1);

      const sync = syncRef.current;
      if (sync) {
        if (Math.abs(window.scrollY - sync.dest) > 2 && performance.now() < sync.until) return;
        syncRef.current = null;
      }
      // Switch to the next spread a little past the halfway point between
      // two, so hovering on the boundary cannot flip a page back and forth.
      const raw = progress * contentSteps;
      if (scrollStepRef.current === null || Math.abs(raw - scrollStepRef.current) > 0.6) {
        scrollStepRef.current = Math.round(raw);
      }
      setScrollTarget(BOOK_CHAPTER_SPREAD + scrollStepRef.current);
    };
    // Only measure while the book's scroll track is near the screen; far
    // from it the result cannot change, and a layout read per scroll frame
    // across the whole page is wasted work.
    let near = true;
    const requestRead = () => {
      if (near && !frame) frame = requestAnimationFrame(read);
    };
    const nearObserver =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            ([entry]) => {
              near = Boolean(entry?.isIntersecting);
              // One last read on the way out settles the final position.
              if (!frame) frame = requestAnimationFrame(read);
            },
            { rootMargin: "50% 0px" },
          );
    nearObserver?.observe(track);
    // The visitor scrolling by hand takes over from a click's scroll.
    const takeOver = () => {
      syncRef.current = null;
    };

    read();
    window.addEventListener("scroll", requestRead, { passive: true });
    window.addEventListener("resize", requestRead);
    window.addEventListener("wheel", takeOver, { passive: true });
    window.addEventListener("touchstart", takeOver, { passive: true });
    window.addEventListener("keydown", takeOver);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      nearObserver?.disconnect();
      window.removeEventListener("scroll", requestRead);
      window.removeEventListener("resize", requestRead);
      window.removeEventListener("wheel", takeOver);
      window.removeEventListener("touchstart", takeOver);
      window.removeEventListener("keydown", takeOver);
    };
  }, [contentSteps]);

  // Turn towards the spread the scroll position asks for, a sheet at a time.
  useEffect(() => {
    if (!introComplete || scrollTarget === null || scrollTarget === currentSpreadIndex) return undefined;
    const direction = scrollTarget > currentSpreadIndex ? 1 : -1;
    const from = currentSpreadIndex;
    const timer = window.setTimeout(
      () => {
        setAnimatingSheetIndex(direction > 0 ? from : from - 1);
        setCurrentSpreadIndex((current) =>
          current === from ? clampValue(current + direction, BOOK_CHAPTER_SPREAD, sheets.length) : current,
        );
        if (animationTimerRef.current) window.clearTimeout(animationTimerRef.current);
        animationTimerRef.current = window.setTimeout(() => {
          setAnimatingSheetIndex(null);
          animationTimerRef.current = null;
        }, normalized.flipDuration);
      },
      // More than one sheet to go (a fast scroll): riffle through them.
      Math.abs(scrollTarget - currentSpreadIndex) > 1 ? BOOK_SCROLL_FLIP_STAGGER : 0,
    );
    return () => window.clearTimeout(timer);
  }, [introComplete, scrollTarget, currentSpreadIndex, sheets.length, normalized.flipDuration]);

  // After a click: scroll the page to where the spread now showing lives.
  const scrollToSpread = (spread) => {
    const track = compositionRef.current?.closest(".section-2-scroll");
    if (!track || spread < BOOK_CHAPTER_SPREAD) return;
    const rect = track.getBoundingClientRect();
    const distance = rect.height - window.innerHeight;
    if (distance < 40) return;
    const step = clampValue(spread - BOOK_CHAPTER_SPREAD, 0, contentSteps);
    const dest = window.scrollY + rect.top + (step / contentSteps) * distance;
    scrollStepRef.current = step;
    setScrollTarget(BOOK_CHAPTER_SPREAD + step);
    syncRef.current = { dest, until: performance.now() + 1600 };
    window.scrollTo({ top: dest, behavior: "smooth" });
  };

  useEffect(() => {
    setCurrentSpreadIndex((current) => clampValue(current, 0, sheets.length));
  }, [sheets.length]);

  useEffect(
    () => () => {
      if (unlockTimerRef.current) {
        window.clearTimeout(unlockTimerRef.current);
      }
      if (animationTimerRef.current) {
        window.clearTimeout(animationTimerRef.current);
      }
    },
    [],
  );

  const turnPage = (direction) => {
    if (normalized.lockedDuringTurn && turning) return;
    if (direction === "forward" && currentSpreadIndex >= sheets.length) return;
    if (direction === "backward" && currentSpreadIndex <= minSpreadIndex) return;

    if (unlockTimerRef.current) {
      window.clearTimeout(unlockTimerRef.current);
    }
    if (animationTimerRef.current) {
      window.clearTimeout(animationTimerRef.current);
    }

    const unlockDelay = normalized.lockedDuringTurn
      ? clampValue(normalized.turnUnlockDelay, 0, normalized.flipDuration)
      : 0;
    const nextSheetIndex = direction === "forward" ? currentSpreadIndex : currentSpreadIndex - 1;
    scrollToSpread(direction === "forward" ? currentSpreadIndex + 1 : currentSpreadIndex - 1);
    setTurning(unlockDelay > 0);
    setAnimatingSheetIndex(nextSheetIndex);
    setCurrentSpreadIndex((current) =>
      direction === "forward"
        ? clampValue(current + 1, 0, sheets.length)
        : clampValue(current - 1, 0, sheets.length),
    );
    unlockTimerRef.current = window.setTimeout(() => {
      setTurning(false);
      unlockTimerRef.current = null;
    }, unlockDelay);
    animationTimerRef.current = window.setTimeout(() => {
      setAnimatingSheetIndex(null);
      animationTimerRef.current = null;
    }, normalized.flipDuration);
  };

  // While the window is being resized, book transitions are off (see
  // .is-resizing in styles.css).
  useEffect(() => {
    const root = document.documentElement;
    let timer;
    const onResize = () => {
      root.classList.add("is-resizing");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => root.classList.remove("is-resizing"), 200);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.clearTimeout(timer);
      root.classList.remove("is-resizing");
    };
  }, []);

  // Open to the chapter 1 spread the first time the book comes into view,
  // unless the visitor has already turned a page themselves.
  useEffect(() => {
    const composition = compositionRef.current;
    if (!composition || typeof IntersectionObserver === "undefined") return undefined;

    let flipTimer;
    let landTimer;
    let stopButterflies = () => {};
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || autoFlippedRef.current) return;
        autoFlippedRef.current = true;
        observer.disconnect();
        const coverDuration = reducedMotion ? 0 : BOOK_COVER_OPEN_DURATION;
        setCoverOpen(true);
        landTimer = window.setTimeout(() => setCoverLanded(true), coverDuration);
        // Butterflies sit on both pages of the chapter 1 spread and fly out
        // once it has opened:
        //   * over the right (rock) page, in depth between it (above the
        //     rock) and the "Chapter 1" sheet, so that sheet and everything
        //     in front hide them until it turns away and shows them sitting
        //     there. That page doesn't lift on hover until they've gone;
        //   * on the back of the "Chapter 1" sheet itself, so they ride it
        //     over the spine and land sitting on the left page.
        // On a phone the book is stacked: right becomes bottom, left top.
        // They rest a moment once the sheet has landed, then take off.
        const stacked = window.matchMedia("(max-width: 600px)").matches;
        const chapterSheetTurnsAt =
          BOOK_AUTO_FLIP_DELAY + coverDuration * BOOK_COVER_RIFFLE_AT + BOOK_INTRO_SHEETS * BOOK_INTRO_FLIP_STAGGER;
        const takeOffAt = chapterSheetTurnsAt + BOOK_INTRO_FLIP_DURATION + BOOK_BUTTERFLIES_REST;
        setButterfliesOut(true);
        const fromRockPage = launchBookButterflies(butterfliesRef.current, {
          area: stacked ? { x: 0, y: 0.5, width: 1, height: 0.5 } : { x: 0.5, y: 0, width: 0.5, height: 1 },
          z: (sheets.length - BOOK_INTRO_SHEETS - 1) * BOOK_SHEET_DEPTH_STEP + BOOK_ROCK_BUTTERFLIES_LIFT,
          onDone: () => setButterfliesOut(false),
          launchAt: takeOffAt,
          drift: stacked ? 0 : 1,
          count: isLiteMode() ? 3 : 5,
        });
        const fromChapterPage = launchBookButterflies(sheetButterfliesRef.current, {
          area: { x: 0, y: 0, width: 1, height: 1 },
          launchAt: takeOffAt + 250,
          drift: stacked ? 0 : -1,
          count: isLiteMode() ? 3 : 5,
        });
        stopButterflies = () => {
          fromRockPage();
          fromChapterPage();
        };
        // Riffle through the intro sheets, then the sheet that reveals the
        // chapter. Each step turns sheet `step` only if the book is still
        // exactly there, so it does nothing once the visitor has turned a
        // page themselves. It sets the state directly instead of going
        // through turnPage: that one reads the turn lock and spread index
        // from the last render, and while the page is still loading the
        // timers can fire faster than React re-renders - a step then saw
        // stale values, was refused, and the book stayed shut.
        const flipTo = (step) => {
          setAnimatingSheetIndex(step);
          setCurrentSpreadIndex((current) => (current === step ? step + 1 : current));
          flipTimer = window.setTimeout(
            step < BOOK_INTRO_SHEETS ? () => flipTo(step + 1) : () => setAnimatingSheetIndex(null),
            step < BOOK_INTRO_SHEETS ? BOOK_INTRO_FLIP_STAGGER : BOOK_INTRO_FLIP_DURATION,
          );
        };
        flipTimer = window.setTimeout(
          () => flipTo(0),
          BOOK_AUTO_FLIP_DELAY + coverDuration * BOOK_COVER_RIFFLE_AT,
        );
      },
      { threshold: 0.6 },
    );
    observer.observe(composition);

    return () => {
      observer.disconnect();
      window.clearTimeout(flipTimer);
      window.clearTimeout(landTimer);
      stopButterflies();
    };
  }, []);

  const pageHeight = normalized.pageHeight;
  const bookStyle = {
    "--book-page-width": `${normalized.pageWidth}px`,
    "--book-page-height": `${pageHeight}px`,
    "--book-page-ratio": pageHeight / normalized.pageWidth,
    "--book-scale": normalized.bookScale,
    "--book-perspective": `${normalized.perspective}px`,
    "--book-tilt-x": `${normalized.tiltX}deg`,
    "--book-flip-duration": `${normalized.flipDuration}ms`,
    "--book-easing": normalized.easing,
    "--book-hover-angle": `${normalized.hoverLiftAngle}deg`,
    "--book-hover-forward-angle": `${-normalized.hoverLiftAngle}deg`,
    "--book-hover-backward-angle": `${-180 + normalized.hoverLiftAngle}deg`,
    "--book-cover-duration": `${BOOK_COVER_OPEN_DURATION}ms`,
  };

  return (
    <div className="book-shell" style={bookStyle}>
      <div
        className={[
          "book-composition",
          coverOpen ? "" : "is-cover-closed",
          coverLanded ? "" : "is-cover-shut",
          butterfliesOut ? "is-butterflies-out" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        ref={compositionRef}
      >
        <div className="book-decoration-layer" aria-hidden="true">
          <img
            className="book-gold-corner book-gold-corner-top-left"
            src={`${import.meta.env.BASE_URL}gold-1.svg`} loading="lazy" decoding="async"
            alt=""
          />
          <img
            className="book-gold-corner book-gold-corner-top-right"
            src={`${import.meta.env.BASE_URL}gold-1.svg`} loading="lazy" decoding="async"
            alt=""
          />
          <img
            className="book-gold-corner book-gold-corner-bottom-left"
            src={`${import.meta.env.BASE_URL}gold-2.svg`} loading="lazy" decoding="async"
            alt=""
          />
          <img
            className="book-gold-corner book-gold-corner-bottom-right"
            src={`${import.meta.env.BASE_URL}gold-2.svg`} loading="lazy" decoding="async"
            alt=""
          />
          <div className="book-stage-backplate" />
          <div className="decoration-book decoration-book-left" />
          <div className="decoration-book decoration-book-top" />
          <div className="decoration-book decoration-book-right" />
          <div className="decoration-book decoration-book-bottom" />
          <div className="decoration-book decoration-book-bottom-2" />
          {/* The spine tab, in halves: each one turns with its own side. */}
          <div className="decoration-book decoration-book-tab decoration-book-tab-left" />
          <div className="decoration-book decoration-book-tab decoration-book-tab-right" />
        </div>
        <div className="book-stage" aria-label="Flip book">
          <div className="book-stage-group book-stage-group-left" aria-hidden="true" />
          <div className="book-stage-group book-stage-group-right" aria-hidden="true" />
          {sheets.map((sheet, index) => {
            const flipped = index < currentSpreadIndex;
            const activeForward = index === currentSpreadIndex;
            const activeBackward = index === currentSpreadIndex - 1;
            // After chapter 1 is revealed, the intro sheets stay flipped for good.
            const canFlipBack = activeBackward && currentSpreadIndex > minSpreadIndex;
            const interactive = coverLanded && !turning && (activeForward || canFlipBack);
            const zIndex = flipped ? index + 1 : sheets.length - index + sheets.length;
            const direction = activeForward ? "forward" : "backward";
            // Once no page is turning, sheets fully covered by others are
            // hidden so the browser stops compositing them. The two either
            // side of the open spread stay, since a hovered page lifts and
            // shows the one underneath. Any turn shows them all again
            // (a fast scroll can have several sheets in flight at once).
            const settled = animatingSheetIndex === null;
            const buried = settled && (index < currentSpreadIndex - 2 || index > currentSpreadIndex + 1);
            // Pages that can actually be seen run their animations: the
            // front of the sheet on the right, the back of the one on the left.
            const turningNearby = !settled && Math.abs(index - currentSpreadIndex) <= 2;
            const liveFront = turningNearby || (settled && index === currentSpreadIndex);
            const liveBack = turningNearby || (settled && index === currentSpreadIndex - 1);
            const live = liveFront || liveBack;

            return (
              <button
                key={sheet.id}
                className={[
                  "book-sheet",
                  flipped ? "is-flipped" : "",
                  activeForward ? "is-active-forward" : "",
                  activeBackward ? "is-active-backward" : "",
                  animatingSheetIndex === index ? "is-animating" : "",
                  buried ? "is-buried" : "",
                  live ? "is-live" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                type="button"
                disabled={!interactive}
                style={{
                  zIndex,
                  "--sheet-depth": `${(sheets.length - index) * BOOK_SHEET_DEPTH_STEP}px`,
                  "--sheet-flipped-depth": `${(index + 1) * BOOK_SHEET_DEPTH_STEP}px`,
                  "--sheet-flip-duration":
                    index < BOOK_CHAPTER_SPREAD ? `${BOOK_INTRO_FLIP_DURATION}ms` : undefined,
                }}
                onClick={interactive ? () => turnPage(direction) : undefined}
                aria-label={activeForward ? "Flip page forward" : "Flip page backward"}
              >
                <BookFace
                  className="book-face book-face-front"
                  page={sheet.front}
                  pageNumber={sheet.frontPageNumber}
                  side="front"
                  live={liveFront}
                />
                <BookFace
                  className="book-face book-face-back"
                  page={sheet.back}
                  pageNumber={sheet.backPageNumber}
                  side="back"
                  live={liveBack}
                />
                {index === BOOK_INTRO_SHEETS ? (
                  <div className="sheet-butterflies" ref={sheetButterfliesRef} aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
          <BookCover
            open={coverOpen}
            done={introComplete}
            depth={(sheets.length + 1) * BOOK_SHEET_DEPTH_STEP}
          />
          <div className="book-butterflies" ref={butterfliesRef} aria-hidden="true" />
          <ChapterEyes active={introComplete && currentSpreadIndex === BOOK_CHAPTER_SPREAD} />
        </div>
      </div>
    </div>
  );
}

// The book's front cover, hinged at the spine like the pages. Its outside
// (closed book: brown board, embossed frame, gold corners) lies over the
// right-hand pages; its inside is drawn like the open book's left half, so
// once it has swung over it matches the static decoration beneath it. After
// the intro (done) the static decoration takes over and the cover is hidden.
// Corners only used in one layout are hidden by CSS in the other (phones
// stack the book vertically and flip upwards).
function BookCover({ open, done, depth }) {
  const corner = (name, src) => (
    <img className={`book-cover-corner book-cover-corner-${name}`} src={src} decoding="async" alt="" draggable="false" />
  );
  return (
    <div
      className={["book-cover", open ? "is-open" : "", done ? "is-done" : ""].filter(Boolean).join(" ")}
      style={{ "--cover-depth": `${depth}px` }}
      aria-hidden="true"
    >
      {/* Paint order inside a face is DOM order. Outside, the corners go
          under the board so only their tips show; inside they sit on the
          board but under the page, like the open book's. The faces swap at 90deg, so the corners
          change sides mid-swing with no jump. */}
      <div className="book-cover-face book-cover-front">
        <div className="decoration-book decoration-book-tab book-cover-front-tab" />
        {corner("top-right", `${import.meta.env.BASE_URL}gold-1.svg`)}
        {corner("bottom-left", `${import.meta.env.BASE_URL}gold-2.svg`)}
        {corner("bottom-right", `${import.meta.env.BASE_URL}gold-2.svg`)}
        <div className="book-cover-board">
          <div className="book-cover-frame" />
          <p className="book-cover-title">
            <span>
              Book of
              <br />
              Dani’s
              <br />
              works
            </span>
          </p>
        </div>
      </div>
      <div className="book-cover-face book-cover-back">
        <div className="book-cover-edge book-cover-edge-1" />
        <div className="book-cover-edge book-cover-edge-2" />
        <div className="decoration-book decoration-book-tab book-cover-tab" />
        <div className="book-cover-board" />
        {corner("top-left", `${import.meta.env.BASE_URL}gold-1.svg`)}
        {corner("top-right-inside", `${import.meta.env.BASE_URL}gold-1.svg`)}
        {corner("bottom-left-inside", `${import.meta.env.BASE_URL}gold-2.svg`)}
        <div className="book-cover-page" />
      </div>
    </div>
  );
}

function BookFace({ className, page, pageNumber, side, live = true }) {
  const contentType = page?.contentType || "image";
  const hasImage = contentType === "image" && Boolean(page?.imageUrl);
  // Opening spread and intro sheets are blank; the flip after them reveals the
  // chapter title next to the Rive illustration page.
  const contentPageNumber = pageNumber - BOOK_INTRO_SHEETS * 2;
  const showChapterTitle = contentPageNumber === BOOK_CHAPTER_PAGE && side === "back";
  const showVectorBenderUi = contentPageNumber === BOOK_ILLUSTRATIONS_PAGE && side === "front";
  const handleRockMetafyEnter = showVectorBenderUi ? () => setRockMetafyHoverState(true) : undefined;
  const handleRockMetafyLeave = showVectorBenderUi ? () => setRockMetafyHoverState(false) : undefined;

  return (
    <div
      className={[
        className,
        "book-page",
        `book-page-${pageNumber}`,
        `book-page-${side}`,
        `book-page-${side}-${pageNumber}`,
        showChapterTitle ? "book-page-chapter" : "",
        showVectorBenderUi ? "book-page-illustrations" : "",
        hasImage ? "has-image" : "",
        live ? "is-live" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{
        backgroundImage: hasImage ? `url("${page.imageUrl}")` : undefined,
      }}
      aria-label={page?.alt || page?.label}
      onPointerEnter={handleRockMetafyEnter}
      onPointerLeave={handleRockMetafyLeave}
      onFocus={handleRockMetafyEnter}
      onBlur={handleRockMetafyLeave}
    >
      {showVectorBenderUi ? <VectorBenderPageUi live={live} /> : null}
      {showChapterTitle ? (
        <img
          className="book-chapter-frame"
          src={`${import.meta.env.BASE_URL}book-chapter-frame.webp`} loading="lazy" decoding="async"
          alt=""
          aria-hidden="true"
          draggable="false"
        />
      ) : null}
      {showChapterTitle ? <BookChapterTitle /> : null}
    </div>
  );
}

// Draggable Rive eyes with simple physics, piled on the chapter-title page
// (ported from the VectorBender site). eyes.riv has one "Eyes" artboard that
// nests all seven eyes; its view model has x1..y7 for their positions. One
// Rive instance draws them all on one canvas over the page, and the physics
// loop writes each eye's position into the view model. The empty
// .chapter-eye divs on top are only hit targets for dragging.
const CHAPTER_EYES_SRC = `${import.meta.env.BASE_URL}eyes.riv`;
const CHAPTER_EYE_COUNT = 7;
// Each eye artboard is 174 units square.
const CHAPTER_EYE_ARTBOARD_SIZE = 174;
// Collision radius as a share of the eye's size (the eyes are round).
const CHAPTER_EYE_RADIUS = 0.49;
// Eye size: a share of the page width, within these limits (px).
const CHAPTER_EYE_PAGE_SHARE = 1 / 5.5;
const CHAPTER_EYE_MIN_SIZE = 56;
const CHAPTER_EYE_MAX_SIZE = 110;
// How many times per frame overlapping eyes are pushed apart. More passes
// keep a tightly squeezed pile from sinking into itself.
const CHAPTER_EYE_SOLVER_PASSES = 10;
// How much the held eye gives way when it collides (0 = not at all, it
// ploughs through anything; 1 = as much as a free eye).
const CHAPTER_EYE_HELD_GIVE = 0.2;
// Frames of (almost) no movement before the physics loop goes to sleep.
const CHAPTER_EYES_SLEEP_AFTER_FRAMES = 90;

function getChapterEyeSize(playground) {
  return clampValue(
    Math.round(playground.clientWidth * CHAPTER_EYE_PAGE_SHARE),
    CHAPTER_EYE_MIN_SIZE,
    CHAPTER_EYE_MAX_SIZE,
  );
}

// Where each eye starts: in a loose column above the page, so they rain in.
function getChapterEyeSpawn(index, count, width, eyeSize) {
  const columns = Math.min(6, Math.max(4, Math.ceil(Math.sqrt(count || 1))));
  const row = Math.floor(index / columns);
  const column = index % columns;
  const centeredColumn = column - (columns - 1) / 2;
  const unit = eyeSize / 72;
  return {
    x: clampValue(width / 2 - eyeSize / 2 + (centeredColumn * 18 + (row % 2) * 10) * unit, 0, width - eyeSize),
    y: (-230 - row * 86 - column * 14) * unit,
    vx: centeredColumn * 4 * unit,
  };
}

function constrainChapterEye(eye, maxX, maxY, eyeSize) {
  if (eye.x < 0) {
    eye.x = 0;
    eye.vx = Math.abs(eye.vx) * 0.55;
  } else if (eye.x > maxX) {
    eye.x = maxX;
    eye.vx = -Math.abs(eye.vx) * 0.55;
  }

  if (eye.y < -eyeSize && eye.vy < 0) {
    eye.y = -eyeSize;
    eye.vy = Math.abs(eye.vy) * 0.4;
  } else if (eye.y > maxY) {
    eye.y = maxY;
    eye.vy = -Math.abs(eye.vy) * 0.28;
    eye.vx *= 0.62;
    if (Math.abs(eye.vy) < 18) eye.vy = 0;
    if (Math.abs(eye.vx) < 4) eye.vx = 0;
  }
}

// Moves the held eye out of every eye it overlaps, without moving those.
function blockHeldChapterEye(held, eyes, eyeSize) {
  eyes.forEach((other) => {
    if (other === held) return;
    const dx = held.x - other.x;
    const dy = held.y - other.y;
    const distance = Math.hypot(dx, dy) || 0.001;
    const minDistance = 2 * CHAPTER_EYE_RADIUS * eyeSize;
    if (distance >= minDistance) return;
    held.x += (dx / distance) * (minDistance - distance);
    held.y += (dy / distance) * (minDistance - distance);
  });
}

function resolveChapterEyeCollisions(eyes, eyeSize) {
  for (let firstIndex = 0; firstIndex < eyes.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < eyes.length; secondIndex += 1) {
      const first = eyes[firstIndex];
      const second = eyes[secondIndex];
      // How much of the push each eye takes. The held eye takes a little
      // (CHAPTER_EYE_HELD_GIVE): it shoves the others aside, but a pile that
      // is wedged against a wall pushes back and stops it.
      const firstMass = first.dragging ? CHAPTER_EYE_HELD_GIVE : 1;
      const secondMass = second.dragging ? CHAPTER_EYE_HELD_GIVE : 1;

      const dx = second.x - first.x;
      const dy = second.y - first.y;
      let distance = Math.hypot(dx, dy);
      let normalX;
      let normalY;
      if (distance < 0.5) {
        // Two eyes on (almost) the same spot have no direction to part in;
        // without one they stay fused. Send the second one up and to a side.
        distance = 0;
        normalX = secondIndex % 2 ? 0.35 : -0.35;
        normalY = -0.937;
      } else {
        normalX = dx / distance;
        normalY = dy / distance;
      }
      const minDistance = 2 * CHAPTER_EYE_RADIUS * eyeSize;
      if (distance >= minDistance) continue;

      const correction = (minDistance - distance) / (firstMass + secondMass);
      first.x -= normalX * correction * firstMass;
      first.y -= normalY * correction * firstMass;
      second.x += normalX * correction * secondMass;
      second.y += normalY * correction * secondMass;

      // Bounce. The held eye's speed is the pointer's, so it is not changed.
      const firstBounce = first.dragging ? 0 : 1;
      const secondBounce = second.dragging ? 0 : 1;
      const normalVelocity = (second.vx - first.vx) * normalX + (second.vy - first.vy) * normalY;
      if (normalVelocity < 0 && firstBounce + secondBounce > 0) {
        const impulse = (-(1 + 0.34) * normalVelocity) / (firstBounce + secondBounce);
        first.vx -= impulse * normalX * firstBounce;
        first.vy -= impulse * normalY * firstBounce;
        second.vx += impulse * normalX * secondBounce;
        second.vy += impulse * normalY * secondBounce;
      }

      first.vx *= 0.992;
      first.vy *= 0.992;
      second.vx *= 0.992;
      second.vy *= 0.992;
    }
  }
}

// `active`: the book is open at the chapter page. The eyes are dropped in the
// first time that happens (once the page has landed); while the page is
// covered or off screen they are hidden and everything is paused.
function ChapterEyes({ active }) {
  const playgroundRef = useRef(null);
  const canvasRef = useRef(null);
  const nodesRef = useRef([]);
  const riveRef = useRef(null);
  // [x, y] view model numbers per eye.
  const positionsRef = useRef([]);
  const eyesRef = useRef([]);
  const eyeSizeRef = useRef(72);
  const wakeRef = useRef(() => {});
  const [started, setStarted] = useState(false);
  const [ready, setReady] = useState(false);
  const [inView, setInView] = useState(true);
  const running = active && started && inView;

  useEffect(() => {
    if (!active || started) return undefined;
    const timer = window.setTimeout(() => setStarted(true), BOOK_INTRO_FLIP_DURATION);
    return () => window.clearTimeout(timer);
  }, [active, started]);

  useEffect(() => {
    const playground = playgroundRef.current;
    if (!playground || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)), {
      threshold: 0.01,
    });
    observer.observe(playground);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!started) return undefined;
    const playground = playgroundRef.current;
    let rive = null;
    let cancelled = false;
    // From the shared cache: usually already parsed (preloadRiveFiles).
    loadRiveFile(CHAPTER_EYES_SRC).then((riveFile) => {
      if (cancelled) return;
      rive = new Rive({
        riveFile,
        canvas: canvasRef.current,
        // The shared context, already warmed up (preloadRiveFiles).
        useOffscreenRenderer: true,
        artboard: "Eyes",
        stateMachines: "State Machine 1",
        autoplay: true,
        autoBind: true,
        shouldDisableRiveListeners: true,
        onLoad: () => {
          if (cancelled) return;
          const viewModel = rive.viewModelInstance;
          positionsRef.current = Array.from({ length: CHAPTER_EYE_COUNT }, (_, index) => [
            viewModel?.number(`x${index + 1}`),
            viewModel?.number(`y${index + 1}`),
          ]);
          const width = playground.clientWidth;
          const eyeSize = getChapterEyeSize(playground);
          eyesRef.current = Array.from({ length: CHAPTER_EYE_COUNT }, (_, index) => ({
            ...getChapterEyeSpawn(index, CHAPTER_EYE_COUNT, width, eyeSize),
            vy: 0,
            dragging: false,
          }));
          riveRef.current = rive;
          setReady(true);
        },
        onLoadError: (error) => console.error("Failed to load eyes.riv", error),
      });
    }, (error) => console.error("Failed to load eyes.riv", error));
    return () => {
      cancelled = true;
      riveRef.current = null;
      rive?.cleanup();
    };
  }, [started]);

  // Physics loop. Sleeps once the pile has settled; wakeRef restarts it.
  useEffect(() => {
    const playground = playgroundRef.current;
    const canvas = canvasRef.current;
    const rive = riveRef.current;
    if (!running || !ready || !playground || !rive) return undefined;

    let frame = 0;
    let lastTime = performance.now();
    let calmFrames = 0;

    // Page px -> eye artboard units.
    let unitsPerPx = 1;
    const place = (eye, index) => {
      const node = nodesRef.current[index];
      if (node) node.style.transform = `translate3d(${eye.x.toFixed(2)}px, ${eye.y.toFixed(2)}px, 0)`;
      const [x, y] = positionsRef.current[index] ?? [];
      if (x) x.value = eye.x * unitsPerPx;
      if (y) y.value = eye.y * unitsPerPx;
    };

    const tick = (time) => {
      frame = 0;
      const eyes = eyesRef.current;
      const eyeSize = eyeSizeRef.current;
      const dt = Math.min((time - lastTime) / 1000, 0.032);
      lastTime = time;
      const maxX = playground.clientWidth - eyeSize;
      const maxY = playground.clientHeight - eyeSize;
      const before = eyes.map((eye) => eye.x + eye.y);

      eyes.forEach((eye) => {
        if (!eye.dragging) {
          eye.vy += 980 * dt;
          eye.x += eye.vx * dt;
          eye.y += eye.vy * dt;
          eye.vx *= 0.998;
          eye.vy *= 0.998;
        } else {
          // The held eye heads for the pointer, at most half an eye per
          // frame: a fast drag then sweeps through the pile, pushing it,
          // instead of jumping over it or landing on top of another eye.
          const toX = eye.targetX - eye.x;
          const toY = eye.targetY - eye.y;
          const reach = Math.hypot(toX, toY);
          const step = Math.min(reach, eyeSize * 0.5);
          if (reach > 0) {
            eye.x += (toX / reach) * step;
            eye.y += (toY / reach) * step;
          }
        }
        constrainChapterEye(eye, maxX, maxY, eyeSize);
      });
      for (let iteration = 0; iteration < CHAPTER_EYE_SOLVER_PASSES; iteration += 1) {
        resolveChapterEyeCollisions(eyes, eyeSize);
        eyes.forEach((eye) => constrainChapterEye(eye, maxX, maxY, eyeSize));
      }
      // Whatever the held eye still overlaps has nowhere left to go (it is
      // wedged against a wall or the rest of the pile), so the held eye is
      // the one that gives way: it stops against the pile instead of being
      // dragged through it.
      const held = eyes.find((eye) => eye.dragging);
      if (held) {
        for (let pass = 0; pass < 4; pass += 1) {
          blockHeldChapterEye(held, eyes, eyeSize);
          held.x = clampValue(held.x, 0, maxX);
          held.y = clampValue(held.y, 0, maxY);
        }
      }
      eyes.forEach(place);

      const moved = eyes.reduce((most, eye, index) => Math.max(most, Math.abs(eye.x + eye.y - before[index])), 0);
      const dragging = eyes.some((eye) => eye.dragging);
      calmFrames = moved < 0.05 && !dragging ? calmFrames + 1 : 0;
      if (calmFrames < CHAPTER_EYES_SLEEP_AFTER_FRAMES) frame = requestAnimationFrame(tick);
    };

    const wake = () => {
      calmFrames = 0;
      if (!frame) {
        lastTime = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };
    wakeRef.current = wake;

    // Size the canvas and eyes to the page. The artboard is laid out to the
    // canvas (Fit.Layout) at a scale where one eye artboard is eyeSize px.
    const resize = () => {
      const width = playground.clientWidth;
      const height = playground.clientHeight;
      const eyeSize = getChapterEyeSize(playground);
      const scale = eyeSize / CHAPTER_EYE_ARTBOARD_SIZE;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      eyeSizeRef.current = eyeSize;
      unitsPerPx = 1 / scale;
      playground.style.setProperty("--chapter-eye-size", `${eyeSize}px`);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      rive.devicePixelRatioUsed = dpr;
      rive.layout = new Layout({ fit: Fit.Layout, layoutScaleFactor: scale });
      rive.artboardWidth = width / scale;
      rive.artboardHeight = height / scale;
      eyesRef.current.forEach((eye, index) => {
        eye.x = clampValue(eye.x, 0, Math.max(0, width - eyeSize));
        place(eye, index);
      });
      wake();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(playground);

    wake();
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      wakeRef.current = () => {};
    };
  }, [running, ready]);

  // The eyes only run while they can be seen. Rive advances a state machine
  // from inside its render loop, so stopping that loop freezes the state
  // machine too and restarting it carries on from exactly where it was.
  useEffect(() => {
    const rive = riveRef.current;
    if (!rive || !ready) return;
    if (running) rive.startRendering();
    else rive.stopRendering();
  }, [running, ready]);

  const startDrag = (event, index) => {
    const playground = playgroundRef.current;
    const eye = eyesRef.current[index];
    if (!playground || !eye) return;

    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    try {
      target.setPointerCapture?.(event.pointerId);
    } catch {
      // No capture (e.g. the pointer is already gone); the window listeners
      // below still follow the drag.
    }
    target.classList.add("is-dragging");

    // The book is scaled and tilted, so screen pixels are not page pixels.
    const bounds = playground.getBoundingClientRect();
    const scaleX = bounds.width ? playground.clientWidth / bounds.width : 1;
    const scaleY = bounds.height ? playground.clientHeight / bounds.height : 1;
    const toLocal = (clientX, clientY) => ({
      x: (clientX - bounds.left) * scaleX,
      y: (clientY - bounds.top) * scaleY,
    });
    const grab = toLocal(event.clientX, event.clientY);
    const offset = { x: grab.x - eye.x, y: grab.y - eye.y };
    let last = { ...grab, time: performance.now() };

    eye.dragging = true;
    eye.targetX = eye.x;
    eye.targetY = eye.y;
    eye.vx = 0;
    eye.vy = 0;
    wakeRef.current();

    const move = (moveEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      moveEvent.preventDefault();
      const eyeSize = eyeSizeRef.current;
      const point = toLocal(moveEvent.clientX, moveEvent.clientY);
      const now = performance.now();
      const dt = Math.max((now - last.time) / 1000, 0.001);
      eye.targetX = clampValue(point.x - offset.x, 0, playground.clientWidth - eyeSize);
      eye.targetY = clampValue(point.y - offset.y, 0, playground.clientHeight - eyeSize);
      eye.vx = (point.x - last.x) / dt;
      eye.vy = (point.y - last.y) / dt;
      last = { ...point, time: now };
      wakeRef.current();
    };
    const stop = (stopEvent) => {
      if (stopEvent.pointerId !== event.pointerId) return;
      eye.dragging = false;
      eye.vx = clampValue(eye.vx, -1200, 1200);
      eye.vy = clampValue(eye.vy, -1200, 1200);
      target.classList.remove("is-dragging");
      try {
        target.releasePointerCapture?.(event.pointerId);
      } catch {
        // Capture is already gone if the browser cancelled the gesture.
      }
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      wakeRef.current();
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  return (
    <div
      ref={playgroundRef}
      className={active && started ? "chapter-eyes is-active" : "chapter-eyes"}
      aria-hidden="true"
      data-lenis-prevent
    >
      <canvas ref={canvasRef} className="chapter-eyes-canvas" />
      {ready
        ? eyesRef.current.map((_, index) => (
            <div
              key={index}
              className="chapter-eye"
              ref={(node) => {
                nodesRef.current[index] = node;
              }}
              onPointerDown={(event) => startDrag(event, index)}
            />
          ))
        : null}
    </div>
  );
}

function BookChapterTitle() {
  return (
    <div className="book-chapter-title">
      <p className="book-chapter-label">Chapter 1</p>
      <h2 className="book-chapter-heading">Interactive motion showcase</h2>
    </div>
  );
}

function VectorBenderPageUi({ live = true }) {
  const illustrationRows = Array.from({ length: 7 }, (_, index) => index);

  return (
    <div className="vector-bender-page-ui" aria-label="VectorBender static page UI">
      <div className="vector-bender-meta-row vector-bender-meta-row-top">
        <span>Hover over to the illustrations</span>
        <span className="vector-bender-dots" aria-hidden="true" />
        <span>999</span>
      </div>
      <div className="vector-bender-illustration-panel illustration-panel" aria-hidden="true">
        <div className="carousel-track vector-bender-carousel-track">
          {illustrationRows.map((row) => (
            <p className="vector-bender-word-row" key={row} style={{ "--row-index": row }}>
              ILLUSTRATIONS
            </p>
          ))}
        </div>
        <RockMetafyRive active={live} />
      </div>
    </div>
  );
}

// The rock on the illustrations page. The book keeps every page mounted, so
// `active` (its page is the one showing or turning) decides when it draws.
function RockMetafyRive({ active = true }) {
  const wrapperRef = useRef(null);
  useRive(wrapperRef, {
    src: `${import.meta.env.BASE_URL}rock-metafy.riv`,
    artboard: "Rock-2",
    stateMachines: "Interaction",
    className: "vector-bender-rive-canvas",
    active,
    onLoad: (rive) => {
      const controller = createRiveController(rive);
      if (rive.viewModelCount > 0) {
        controller.bindViewModel("ViewModel1");
        controller.setProperty("booleanProperty", window.rockMetafyHoverState ?? false);
      }
      window.rockMetafyRive = controller;
      window.dispatchEvent(new CustomEvent("rock-metafy-rive-ready"));
    },
    onUnload: (rive) => {
      if (window.rockMetafyRive?.rive === rive) delete window.rockMetafyRive;
    },
  });
  return <div ref={wrapperRef} className="vector-bender-rive-wrap" />;
}

function getBookRiveMetadata(rive) {
  const viewModels = Array.from({ length: rive?.viewModelCount || 0 }, (_, index) => {
    const viewModel = rive.viewModelByIndex(index);
    if (!viewModel) return null;
    return {
      name: viewModel.name,
      instanceCount: viewModel.instanceCount,
      instanceNames: viewModel.instanceNames || [],
      properties: Array.isArray(viewModel.properties)
        ? viewModel.properties.map((property) => property.name)
        : [],
    };
  }).filter(Boolean);
  const artboards = Array.isArray(rive?.contents?.artboards)
    ? rive.contents.artboards.map((artboard) => ({
        name: artboard.name,
        animations: Array.isArray(artboard.animations) ? artboard.animations : [],
        stateMachines: Array.isArray(artboard.stateMachines)
          ? artboard.stateMachines.map((machine) => machine.name)
          : [],
      }))
    : [];
  const activeArtboard = rive?.activeArtboard || artboards[0]?.name || "";
  const activeArtboardData =
    artboards.find((artboard) => artboard.name === activeArtboard) || artboards[0];

  return {
    artboards,
    activeArtboard,
    stateMachines: activeArtboardData?.stateMachines || rive?.stateMachineNames || [],
    animations: activeArtboardData?.animations || rive?.animationNames || [],
    viewModels,
  };
}

function BookRiveMetadataProbe({ page, onMetadata }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || page?.contentType !== "rive" || !page?.riveUrl) {
      onMetadata(null);
      return undefined;
    }

    let riveInstance = null;
    let cancelled = false;
    const riveSrc = `${import.meta.env.BASE_URL}${page.riveUrl.replace(/^\//, "")}${
      page.riveVersion ? `?v=${encodeURIComponent(page.riveVersion)}` : ""
    }`;

    riveInstance = new Rive({
      src: riveSrc,
      canvas,
      autoplay: false,
      autoBind: true,
      artboard: page.riveArtboard || undefined,
      stateMachines: page.riveStateMachine || undefined,
      shouldDisableRiveListeners: false,
      onLoad: () => {
        if (!cancelled) onMetadata(getBookRiveMetadata(riveInstance));
      },
      onLoadError: () => {
        if (!cancelled) onMetadata({ error: "Could not read this Rive file" });
      },
    });

    return () => {
      cancelled = true;
      riveInstance?.cleanup();
    };
  }, [onMetadata, page?.contentType, page?.riveArtboard, page?.riveStateMachine, page?.riveUrl, page?.riveVersion]);

  return <canvas ref={canvasRef} className="book-rive-metadata-canvas" aria-hidden="true" />;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return window.btoa(binary);
}

function BookNumberField({ label, value, min, max, step = 1, onChange }) {
  const [draftValue, setDraftValue] = useState(String(value));
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    setDraftValue(String(value));
  }, [value]);

  const commitValue = (nextValue) => {
    const numericValue = readNumber(nextValue, value);
    const clampedValue = clampValue(numericValue, min ?? -Infinity, max ?? Infinity);
    setDraftValue(formatScrubNumber(clampedValue, step));
    onChange(clampedValue);
  };

  const startScrub = (event) => {
    if (event.button !== 0) return;

    const input = event.currentTarget;
    const startValue = readNumber(draftValue, value);
    const startX = event.clientX;
    const startY = event.clientY;
    let scrubbing = false;

    const onPointerMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = startY - moveEvent.clientY;
      const distance = dx + dy;

      if (!scrubbing && Math.abs(distance) < 3) return;
      scrubbing = true;
      moveEvent.preventDefault();
      document.documentElement.classList.add("book-dev-scrubbing");

      const multiplier = moveEvent.shiftKey ? 5 : moveEvent.altKey ? 0.1 : 1;
      const delta = distance * step * 0.25 * multiplier;
      const nextValue = clampValue(startValue + delta, min ?? -Infinity, max ?? Infinity);
      const formatted = formatScrubNumber(nextValue, step);
      setDraftValue(formatted);
      onChange(nextValue);
    };

    const onPointerUp = (upEvent) => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.documentElement.classList.remove("book-dev-scrubbing");
      if (scrubbing) {
        upEvent.preventDefault();
        input.blur();
      }
    };

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
  };

  return (
    <div className="book-dev-row">
      <label>{label}</label>
      <input
        className="book-dev-scrub-input"
        type="text"
        min={min}
        max={max}
        step={step}
        inputMode="decimal"
        value={draftValue}
        onPointerDown={startScrub}
        onChange={(event) => setDraftValue(event.target.value)}
        onBlur={() => {
          if (skipBlurCommitRef.current) {
            skipBlurCommitRef.current = false;
            return;
          }
          commitValue(draftValue);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commitValue(draftValue);
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            skipBlurCommitRef.current = true;
            setDraftValue(String(value));
            event.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

function BookTextField({ label, value, onChange }) {
  return (
    <div className="book-dev-row">
      <label>{label}</label>
      <input type="text" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function BookColorField({ label, value, onChange }) {
  const color = /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff";
  return (
    <div className="book-dev-row book-dev-color-row">
      <label>{label}</label>
      <span className="book-dev-color-control">
        <input type="color" value={color} onChange={(event) => onChange(event.target.value)} />
        <input type="text" value={value} onChange={(event) => onChange(event.target.value)} />
      </span>
    </div>
  );
}

function BookDevPanel({ config, setConfig }) {
  const [hidden, setHidden] = useState(true);
  const [message, setMessage] = useState("");
  const [riveFiles, setRiveFiles] = useState([]);
  const [riveMetadata, setRiveMetadata] = useState(null);
  const [riveHints, setRiveHints] = useState(null);
  const [panelPosition, setPanelPosition] = useState(() => {
    try {
      const saved = window.localStorage.getItem("book-dev-panel-position");
      return saved ? clampPanelPosition(JSON.parse(saved)) : defaultBookPanelPosition();
    } catch {
      return defaultBookPanelPosition();
    }
  });
  const normalized = normalizeBookConfig(config);
  const [selectedPageId, setSelectedPageId] = useState(normalized.pages[0]?.id || "");
  const selectedPage =
    normalized.pages.find((page) => page.id === selectedPageId) ?? normalized.pages[0];

  useEffect(() => {
    if (!normalized.pages.some((page) => page.id === selectedPageId)) {
      setSelectedPageId(normalized.pages[0]?.id || "");
    }
  }, [normalized.pages, selectedPageId]);

  const loadRiveFiles = async () => {
    try {
      const response = await fetch("/__book-dev/list-rive-files");
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not list Rive files");
      setRiveFiles(Array.isArray(result.files) ? result.files : []);
    } catch (error) {
      setMessage(error.message);
    }
  };

  useEffect(() => {
    loadRiveFiles();
  }, []);

  useEffect(() => {
    const onResize = () => {
      setPanelPosition((current) => clampPanelPosition(current));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    window.localStorage.setItem("book-dev-panel-position", JSON.stringify(panelPosition));
  }, [panelPosition]);

  useEffect(() => {
    let cancelled = false;
    const loadRiveHints = async () => {
      if (!selectedPage?.riveUrl) {
        setRiveHints(null);
        return;
      }

      try {
        const response = await fetch(`/__book-dev/rive-hints?file=${encodeURIComponent(selectedPage.riveUrl)}`);
        const result = await response.json();
        if (!cancelled) {
          setRiveHints(response.ok && result.ok ? result : null);
        }
      } catch {
        if (!cancelled) setRiveHints(null);
      }
    };

    loadRiveHints();
    return () => {
      cancelled = true;
    };
  }, [selectedPage?.riveUrl, selectedPage?.riveVersion]);

  const updateConfig = (patch) => {
    setConfig((current) => normalizeBookConfig({ ...current, ...patch }));
  };

  const updateSelectedPage = (patch) => {
    if (!selectedPage) return;
    updateConfig({
      pages: normalized.pages.map((page) =>
        page.id === selectedPage.id ? { ...page, ...patch } : page,
      ),
    });
  };

  useEffect(() => {
    if (
      !selectedPage ||
      selectedPage.contentType !== "rive" ||
      !riveMetadata?.stateMachines?.length
    ) {
      return;
    }

    if (
      selectedPage.riveStateMachine &&
      riveMetadata.stateMachines.includes(selectedPage.riveStateMachine)
    ) {
      return;
    }

    updateSelectedPage({
      riveStateMachine: riveMetadata.stateMachines[0],
      riveVersion: String(Date.now()),
    });
  }, [
    riveMetadata?.stateMachines,
    selectedPage?.contentType,
    selectedPage?.id,
    selectedPage?.riveStateMachine,
  ]);

  useEffect(() => {
    if (
      !selectedPage ||
      selectedPage.contentType !== "rive" ||
      riveMetadata?.artboards?.length ||
      !riveHints?.likelyArtboards?.length
    ) {
      return;
    }

    if (
      selectedPage.riveArtboard &&
      riveHints.likelyArtboards.includes(selectedPage.riveArtboard)
    ) {
      return;
    }

    updateSelectedPage({
      riveArtboard: riveHints.likelyArtboards[0],
      riveVersion: String(Date.now()),
    });
  }, [
    riveHints?.likelyArtboards,
    riveMetadata?.artboards,
    selectedPage?.contentType,
    selectedPage?.id,
    selectedPage?.riveArtboard,
  ]);

  useEffect(() => {
    if (
      !selectedPage ||
      selectedPage.contentType !== "rive" ||
      riveMetadata?.stateMachines?.length ||
      !riveHints?.interactionNames?.length
    ) {
      return;
    }

    const likelyStateMachine = riveHints.interactionNames.find((name) =>
      /^(interaction|main|idle)$/i.test(name),
    );

    if (!likelyStateMachine) return;
    if (selectedPage.riveStateMachine === likelyStateMachine) return;

    updateSelectedPage({
      riveStateMachine: likelyStateMachine,
      riveVersion: String(Date.now()),
    });
  }, [
    riveHints?.interactionNames,
    riveMetadata?.stateMachines,
    selectedPage?.contentType,
    selectedPage?.id,
    selectedPage?.riveStateMachine,
  ]);

  const addPage = () => {
    const nextPage = normalizeBookPage(
      {
        id: `page-${Date.now()}`,
        label: `Page ${normalized.pages.length + 1}`,
        contentType: "image",
        imageUrl: "",
        backgroundPosition: "center center",
        backgroundColor: "#ffffff",
      },
      normalized.pages.length,
    );
    updateConfig({ pages: [...normalized.pages, nextPage] });
    setSelectedPageId(nextPage.id);
  };

  const removeSelectedPage = () => {
    if (!selectedPage || normalized.pages.length <= 2) return;
    const nextPages = normalized.pages.filter((page) => page.id !== selectedPage.id);
    updateConfig({ pages: nextPages });
    setSelectedPageId(nextPages[0]?.id || "");
  };

  const moveSelectedPage = (direction) => {
    if (!selectedPage) return;
    const currentIndex = normalized.pages.findIndex((page) => page.id === selectedPage.id);
    const nextIndex = clampValue(currentIndex + direction, 0, normalized.pages.length - 1);
    if (currentIndex === nextIndex) return;
    const nextPages = [...normalized.pages];
    const [page] = nextPages.splice(currentIndex, 1);
    nextPages.splice(nextIndex, 0, page);
    updateConfig({ pages: nextPages });
  };

  const uploadRiveFile = async (file) => {
    if (!selectedPage || !file) return;
    if (!file.name.toLowerCase().endsWith(".riv")) {
      setMessage("Choose a .riv file");
      return;
    }

    try {
      const base64 = arrayBufferToBase64(await file.arrayBuffer());
      const response = await fetch("/__book-dev/upload-rive", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: file.name, base64 }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not upload Rive file");

      updateSelectedPage({
        contentType: "rive",
        riveUrl: result.riveUrl,
        riveArtboard: "",
        riveStateMachine: "",
        riveVersion: String(Date.now()),
      });
      await loadRiveFiles();
      setMessage(`Added ${file.name}`);
    } catch (error) {
      setMessage(error.message);
    }
  };

  const applyToCode = async () => {
    try {
      const response = await fetch("/__book-dev/apply-config", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ config: normalized }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Could not update book settings");
      }
      setMessage(`Saved ${result.count} book pages`);
    } catch (error) {
      setMessage(`${error.message}. Is Vite dev server running?`);
    }
  };

  const startPanelDrag = (event) => {
    if (event.button !== 0 || event.target.closest("button, input, select, textarea")) return;

    const startX = event.clientX;
    const startY = event.clientY;
    const startPosition = panelPosition;

    const onPointerMove = (moveEvent) => {
      moveEvent.preventDefault();
      setPanelPosition(
        clampPanelPosition({
          x: startPosition.x + moveEvent.clientX - startX,
          y: startPosition.y + moveEvent.clientY - startY,
        }),
      );
    };

    const onPointerUp = () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
    };

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
  };

  if (hidden) {
    return (
      <button className="book-dev-tab" type="button" onClick={() => setHidden(false)}>
        Book
      </button>
    );
  }

  return (
    <aside
      className="book-dev-panel"
      aria-label="Flip book editor"
      style={{ left: `${panelPosition.x}px`, top: `${panelPosition.y}px` }}
      data-lenis-prevent
    >
      <div className="book-dev-header" onPointerDown={startPanelDrag}>
        <div>
          <strong>Book</strong>
          <span>Flip book editor</span>
        </div>
        <button type="button" onClick={() => setHidden(true)}>
          Hide
        </button>
      </div>

      <div className="book-dev-actions">
        <button type="button" onClick={addPage}>Add page</button>
        <button type="button" onClick={removeSelectedPage}>Remove</button>
        <button type="button" onClick={() => moveSelectedPage(-1)}>Move up</button>
        <button type="button" onClick={() => moveSelectedPage(1)}>Move down</button>
        <button type="button" onClick={applyToCode}>Apply to code</button>
      </div>

      <div className="book-dev-group">
        <span>Page</span>
        <div className="book-dev-row">
          <label>Selected</label>
          <select value={selectedPage?.id || ""} onChange={(event) => setSelectedPageId(event.target.value)}>
            {normalized.pages.map((page, index) => (
              <option key={page.id} value={page.id}>
                {index + 1}. {page.label}
              </option>
            ))}
          </select>
        </div>
        {selectedPage ? (
          <>
            <BookTextField label="Label" value={selectedPage.label} onChange={(label) => updateSelectedPage({ label })} />
            <div className="book-dev-row">
              <label>Content</label>
              <select
                value={selectedPage.contentType}
                onChange={(event) => updateSelectedPage({ contentType: event.target.value })}
              >
                {BOOK_CONTENT_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </div>
            <BookTextField label="Image URL" value={selectedPage.imageUrl} onChange={(imageUrl) => updateSelectedPage({ imageUrl })} />
            <BookTextField label="Position" value={selectedPage.backgroundPosition} onChange={(backgroundPosition) => updateSelectedPage({ backgroundPosition })} />
            <BookColorField label="Background" value={selectedPage.backgroundColor} onChange={(backgroundColor) => updateSelectedPage({ backgroundColor })} />
            <div className="book-dev-row">
              <label>Rive file</label>
              <select
                value={selectedPage.riveUrl}
                onChange={(event) =>
                  updateSelectedPage({
                    contentType: "rive",
                    riveUrl: event.target.value,
                    riveArtboard: "",
                    riveStateMachine: "",
                    riveVersion: String(Date.now()),
                  })
                }
              >
                <option value="">Choose file</option>
                {riveFiles.map((file) => (
                  <option key={file} value={file}>{file}</option>
                ))}
              </select>
            </div>
            <div className="book-dev-row">
              <label>Upload Rive</label>
              <input
                type="file"
                accept=".riv"
                onChange={(event) => {
                  uploadRiveFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </div>
            <div className="book-dev-row">
              <label>Reload file</label>
              <button
                type="button"
                onClick={() => updateSelectedPage({ riveVersion: String(Date.now()) })}
              >
                Reload selected
              </button>
            </div>
            <label className="book-dev-check">
              <span>Rive interactive</span>
              <input
                type="checkbox"
                checked={selectedPage.riveInteractive}
                onChange={(event) => updateSelectedPage({ riveInteractive: event.target.checked })}
              />
            </label>
            <div className="book-dev-row">
              <label>Artboard</label>
              <select
                value={selectedPage.riveArtboard}
                onChange={(event) => updateSelectedPage({ riveArtboard: event.target.value, riveStateMachine: "" })}
              >
                <option value="">
                  {riveMetadata?.activeArtboard ? `Default (${riveMetadata.activeArtboard})` : "Default"}
                </option>
                {riveMetadata?.artboards?.map((artboard) => (
                  <option key={artboard.name} value={artboard.name}>{artboard.name}</option>
                ))}
                {!riveMetadata?.artboards?.length
                  ? riveHints?.likelyArtboards?.map((artboard) => (
                      <option key={artboard} value={artboard}>{artboard}</option>
                    ))
                  : null}
              </select>
            </div>
            <div className="book-dev-row">
              <label>State machine</label>
              <select
                value={selectedPage.riveStateMachine}
                onChange={(event) => updateSelectedPage({ riveStateMachine: event.target.value })}
              >
                <option value="">Auto first state machine</option>
                {riveMetadata?.stateMachines?.map((machine) => (
                  <option key={machine} value={machine}>{machine}</option>
                ))}
                {!riveMetadata?.stateMachines?.length
                  ? riveHints?.interactionNames
                      ?.filter((name) => /^(interaction|main|idle)$/i.test(name))
                      .map((machine) => (
                        <option key={machine} value={machine}>{machine}</option>
                      ))
                  : null}
              </select>
            </div>
            <div className="book-dev-row">
              <label>Rive fit</label>
              <select
                value={selectedPage.riveFit}
                onChange={(event) => updateSelectedPage({ riveFit: event.target.value })}
              >
                {BOOK_RIVE_FIT_OPTIONS.map((fit) => (
                  <option key={fit} value={fit}>{fit}</option>
                ))}
              </select>
            </div>
            <div className="book-dev-row">
              <label>Rive align</label>
              <select
                value={selectedPage.riveAlignment}
                onChange={(event) => updateSelectedPage({ riveAlignment: event.target.value })}
              >
                {BOOK_RIVE_ALIGNMENT_OPTIONS.map((alignment) => (
                  <option key={alignment} value={alignment}>{alignment}</option>
                ))}
              </select>
            </div>
            <BookNumberField label="Rive width" value={selectedPage.riveWidth} min={10} max={400} step={1} onChange={(riveWidth) => updateSelectedPage({ riveWidth })} />
            <BookNumberField label="Rive height" value={selectedPage.riveHeight} min={10} max={400} step={1} onChange={(riveHeight) => updateSelectedPage({ riveHeight })} />
            <BookNumberField label="Rive X" value={selectedPage.riveX} min={-200} max={200} step={1} onChange={(riveX) => updateSelectedPage({ riveX })} />
            <BookNumberField label="Rive Y" value={selectedPage.riveY} min={-200} max={200} step={1} onChange={(riveY) => updateSelectedPage({ riveY })} />
            {riveMetadata?.viewModels?.length ? (
              <div className="book-dev-rive-meta">
                <span>View models</span>
                {riveMetadata.viewModels.map((model) => (
                  <div key={model.name || "default"} className="book-dev-rive-model">
                    <strong>{model.name || "Unnamed"}</strong>
                    <small>
                      {model.instanceCount} instance{model.instanceCount === 1 ? "" : "s"}
                      {model.instanceNames?.length ? `: ${model.instanceNames.join(", ")}` : ""}
                    </small>
                    {model.properties?.length ? <code>{model.properties.join(", ")}</code> : null}
                  </div>
                ))}
              </div>
            ) : riveHints?.viewModels?.length ? (
              <div className="book-dev-rive-meta">
                <span>View model hints</span>
                {riveHints.viewModels.map((name) => (
                  <div key={name} className="book-dev-rive-model">
                    <strong>{name}</strong>
                    {riveHints.interactionNames?.length ? (
                      <code>{riveHints.interactionNames.join(", ")}</code>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : selectedPage.contentType === "rive" ? (
              <p className="book-dev-message">No view models found in this Rive file.</p>
            ) : null}
            <BookTextField label="Alt" value={selectedPage.alt} onChange={(alt) => updateSelectedPage({ alt })} />
            {selectedPage.contentType === "rive" ? (
              <BookRiveMetadataProbe page={selectedPage} onMetadata={setRiveMetadata} />
            ) : null}
          </>
        ) : null}
      </div>

      <div className="book-dev-group">
        <span>Book</span>
        <BookNumberField label="Page width" value={normalized.pageWidth} min={140} max={900} onChange={(pageWidth) => updateConfig({ pageWidth })} />
        <BookNumberField label="Page height" value={normalized.pageHeight} min={100} max={1200} onChange={(pageHeight) => updateConfig({ pageHeight })} />
        <BookNumberField label="Scale" value={normalized.bookScale} min={0.25} max={2.5} step={0.01} onChange={(bookScale) => updateConfig({ bookScale })} />
        <BookNumberField label="Perspective" value={normalized.perspective} min={300} max={4000} step={10} onChange={(perspective) => updateConfig({ perspective })} />
        <BookNumberField label="Tilt" value={normalized.tiltX} min={-30} max={30} onChange={(tiltX) => updateConfig({ tiltX })} />
        <BookNumberField label="Speed" value={normalized.flipDuration} min={100} max={3000} step={50} onChange={(flipDuration) => updateConfig({ flipDuration })} />
        <BookNumberField label="Click delay" value={normalized.turnUnlockDelay} min={0} max={3000} step={50} onChange={(turnUnlockDelay) => updateConfig({ turnUnlockDelay })} />
        <BookNumberField label="Hover" value={normalized.hoverLiftAngle} min={0} max={35} onChange={(hoverLiftAngle) => updateConfig({ hoverLiftAngle })} />
        <div className="book-dev-row">
          <label>Easing</label>
          <select value={normalized.easing} onChange={(event) => updateConfig({ easing: event.target.value })}>
            {BOOK_EASING_OPTIONS.map((easing) => (
              <option key={easing} value={easing}>{easing}</option>
            ))}
          </select>
        </div>
        <label className="book-dev-check">
          <span>Lock turns</span>
          <input
            type="checkbox"
            checked={normalized.lockedDuringTurn}
            onChange={(event) => updateConfig({ lockedDuringTurn: event.target.checked })}
          />
        </label>
      </div>

      {message ? <p className="book-dev-message">{message}</p> : null}
    </aside>
  );
}

// The hero's vines. Their look and placement are data: one entry per vine in
// VINE_CONFIGS (src/vine-values.js), plus the two shared colours. To put
// vines in another section, render another <ProceduralVines> there with its
// own list of entries (the from/to selectors in each entry say what the vine
// hangs between).
const HERO_VINE_CONFIGS = VINE_CONFIGS.map((config) => ({ ...DEFAULT_VINE_CONFIG, ...config }));
const HERO_VINE_COLORS = VINE_GLOBAL_COLORS;

function App() {
  const [heroReady, setHeroReady] = useState(false);
  // The loader is gone: the hero's intro plays from here (see PageLoader).
  const [pageReady, setPageReady] = useState(false);
  const [bookConfig, setBookConfig] = useState(() => normalizeBookConfig(BOOK_CONFIG));
  const vinesHidden = useMediaQuery(VINES_HIDDEN_MEDIA);
  const heroScrollRef = useRef(null);
  useScrollProgress(heroScrollRef, "--hero-progress", 0, ".section-1, .hero-backdrop-text");
  // The buttons' colours follow the scroll in 2% steps: every change repaints
  // the whole hero card, and the steps are too small to see.
  useScrollProgress(heroScrollRef, "--hero-progress", 0, ".button", 0.02);

  // The book's Rive files are parsed by PageLoader; this warms up the shared
  // WebGL context once the page sits idle, so scrolling down never stops to
  // parse or compile anything.
  useEffect(() => {
    if (pageReady) preloadRiveFiles([`${import.meta.env.BASE_URL}rock-metafy.riv`, CHAPTER_EYES_SRC]);
  }, [pageReady]);

  return (
    <main className="page">
      <PageLoader heroReady={heroReady} onReady={setPageReady} />
      <LenisSmoothScroll />
      <div className="section-1-scroll" ref={heroScrollRef}>
      <section className={pageReady ? "section-1 is-hero-ready" : "section-1"} aria-label="Portfolio hero">
        <div className="section-1-clip">
        <HeroBackdropText />
        {vinesHidden ? null : <ProceduralVines configs={HERO_VINE_CONFIGS} colors={HERO_VINE_COLORS} ready={pageReady} />}
        <LogoTicker />
        <img
          className="corner-illustration corner-illustration-left"
          src={`${import.meta.env.BASE_URL}frame-left.svg`}
          alt=""
          aria-hidden="true"
        />
        <img
          className="corner-illustration corner-illustration-right"
          src={`${import.meta.env.BASE_URL}frame-right.svg`}
          alt=""
          aria-hidden="true"
        />
        <img
          className="ground-illustration ground-illustration-crystal-left"
          src={`${import.meta.env.BASE_URL}crystal-3.svg`}
          alt=""
          aria-hidden="true"
        />
        <img
          className="ground-illustration ground-illustration-stone"
          src={`${import.meta.env.BASE_URL}stone.svg`}
          alt=""
          aria-hidden="true"
        />
        <img
          className="ground-illustration ground-illustration-crystal-right"
          src={`${import.meta.env.BASE_URL}crystal-4.svg`}
          alt=""
          aria-hidden="true"
        />
        </div>
        <div className="center-content">
          <div className="copy-card">
            <div className="rive-layer" aria-hidden="true">
              <RiveCanvas onReady={setHeroReady} />
            </div>

            <div className="copy-outline">
              <div className="copy-stack">
                <RevealTitle text="Creating vector animations for your websites" />
                <RevealSubtitle text="Hi, it’s Dani. I’ll help you bring your product to another level with interactive motion design for your Mascots, AI bot, UI interactions, and more." />
              </div>
            </div>

            <nav className="actions" aria-label="Social links">
              <a className="button contact" href="mailto:hello@example.com">
                <span className="button-face">Contact me</span>
              </a>
              <a className="button square" href="#" aria-label="X">
                <span className="button-face">
                  <XIcon />
                </span>
              </a>
              <a className="button square" href="#" aria-label="LinkedIn">
                <span className="button-face">
                  <LinkedinIcon />
                </span>
              </a>
            </nav>
          </div>
        </div>
      </section>
      </div>
      <div className="section-2-scroll">
        <section className="scroll-section section-interlude" aria-label="Portfolio interlude section">
          <IdleButterflies />
          <div className="section-2-content">
            <FlipBook config={bookConfig} />
          </div>
        </section>
      </div>
      <section className="scroll-section scroll-section-mint" aria-label="Portfolio section three" />
      {/* Dev panels: only in `npm run dev`, never in the built site. */}
      {import.meta.env.DEV ? (
        <BookDevPanel config={bookConfig} setConfig={setBookConfig} />
      ) : null}
    </main>
  );
}

const rootElement = document.getElementById("root");
const root = window.__portfolioRoot ?? createRoot(rootElement);
window.__portfolioRoot = root;
root.render(<App />);
