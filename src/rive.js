// Everything the page's Rive animations share: the runtime, a frame gate,
// a file cache and useRive, the hook every Rive canvas should go through.
import { useEffect, useRef } from "react";
import { Alignment, Fit, Layout, Rive, RiveFile, RuntimeLoader } from "@rive-app/webgl2";
import riveWasmUrl from "@rive-app/webgl2/rive.wasm?url";
import { isLiteMode, onLiteModeChange } from "./performance-mode";
import { isPageAsleep, onPageSleepChange } from "./page-sleep";

// Serve the Rive runtime from this site instead of the unpkg.com default.
RuntimeLoader.setWasmUrl(riveWasmUrl);
// Start downloading and compiling the engine right away, in parallel with the
// first render, instead of waiting until the hero canvas mounts.
RuntimeLoader.awaitInstance().then(installRiveFrameGate).catch(() => {});

// Rive frame gate: Rive never draws faster than RIVE_MAX_FPS (a 120Hz
// screen would otherwise draw the tree twice as often for no visible gain),
// and every Rive canvas draws at RIVE_CAPPED_FPS instead
//   * while the page scrolls (until RIVE_SCROLL_SETTLE_MS after the last
//     scroll event), so the browser can use that CPU to keep scrolling smooth;
//   * on devices where Rive's own work per frame averages more than
//     RIVE_SLOW_FRAME_MS (a slow phone), where a steady 30fps looks better
//     than a 60fps target that keeps dropping frames. It goes back to full rate
//     once that average falls under RIVE_FAST_FRAME_MS.
// Rive times its animations from real timestamps, so they keep their speed
// and only draw fewer frames.
// All Rive instances share the runtime's requestAnimationFrame, so one wrapper
// gates them together (and their offscreen blits stay in the same frame).
const RIVE_MAX_FPS = 60;
// Lower caps asked for by a canvas while it's on screen (setRiveFrameCap):
// the gate draws at the lowest one. All canvases share the gate, so a cap
// holds for every Rive at once; the hero tree's (30fps) only matters while
// the hero is on screen, where the book's animations aren't.
const riveFrameCaps = new Map();
export function setRiveFrameCap(key, fps) {
  if (fps) riveFrameCaps.set(key, fps);
  else riveFrameCaps.delete(key);
}
function riveMaxFps() {
  let fps = RIVE_MAX_FPS;
  riveFrameCaps.forEach((cap) => {
    fps = Math.min(fps, cap);
  });
  return fps;
}
const RIVE_CAPPED_FPS = 30;
const RIVE_SCROLL_SETTLE_MS = 200;
const RIVE_SLOW_FRAME_MS = 8;
const RIVE_FAST_FRAME_MS = 5;
let riveScrollingUntil = 0;
// Set by the frame gate below; canvases also render at a lower resolution
// while it is true (see getCanvasRenderRatio).
let riveSlowDevice = false;
// Latched the first time the device looks slow, and never cleared: lower
// resolution makes Rive faster, so following riveSlowDevice would flip the
// resolution back and forth. Canvases hear about it via RIVE_QUALITY_EVENT.
let riveLowResolution = isLiteMode();
export const RIVE_QUALITY_EVENT = "rive-quality-change";
// Lite mode (src/performance-mode.js): Rive draws at RIVE_CAPPED_FPS and at
// the slow-device resolution for as long as it's on.
let riveLowPower = isLiteMode();
onLiteModeChange((on) => {
  riveLowPower = on;
  // Resolution only ever drops (see riveLowResolution).
  if (on && !riveLowResolution) {
    riveLowResolution = true;
    window.dispatchEvent(new Event(RIVE_QUALITY_EVENT));
  }
});

function installRiveFrameGate(runtime) {
  if (!runtime?.requestAnimationFrame || runtime.__frameGate) return;
  runtime.__frameGate = true;
  const request = runtime.requestAnimationFrame.bind(runtime);
  const cancel = runtime.cancelAnimationFrame.bind(runtime);
  // Our ids start far from the runtime's own, so a stray id from before the
  // gate was installed can still be cancelled.
  let nextId = 1e9;
  const pending = new Map();
  let lastFrameTime = -1;
  let lastDrawnTime = -Infinity;
  let drawThisFrame = true;
  const cappedInterval = 1000 / RIVE_CAPPED_FPS;
  // Rive's work in the current frame, and its running average over drawn
  // frames (exponential, about the last 20 frames).
  let frameWork = 0;
  let averageWork = 0;

  // Decided once per frame, so every canvas skips or draws the same frames.
  const shouldDraw = (time) => {
    if (time !== lastFrameTime) {
      if (frameWork > 0) {
        averageWork += (frameWork - averageWork) * 0.05;
        if (!riveSlowDevice && averageWork > RIVE_SLOW_FRAME_MS) {
          riveSlowDevice = true;
          if (!riveLowResolution) {
            riveLowResolution = true;
            window.dispatchEvent(new Event(RIVE_QUALITY_EVENT));
          }
        }
        else if (riveSlowDevice && averageWork < RIVE_FAST_FRAME_MS) riveSlowDevice = false;
        frameWork = 0;
      }
      lastFrameTime = time;
      const throttled = riveSlowDevice || riveLowPower || performance.now() < riveScrollingUntil;
      // 4ms of slack so the frames land on a whole number of display frames
      // (a 60Hz display draws every frame at 60fps, every other at 30fps).
      const interval = throttled ? cappedInterval : 1000 / riveMaxFps();
      drawThisFrame = time - lastDrawnTime >= interval - 4;
      if (drawThisFrame) lastDrawnTime = time;
    }
    return drawThisFrame;
  };

  // While the page sleeps (src/page-sleep.js) no frame is requested at all:
  // each canvas's next frame waits here and is requested on waking.
  const sleeping = new Map();
  onPageSleepChange((asleep) => {
    if (asleep) return;
    const waiting = [...sleeping.values()];
    sleeping.clear();
    waiting.forEach((schedule) => schedule());
  });

  runtime.requestAnimationFrame = (callback) => {
    const id = ++nextId;
    const schedule = () => {
      if (isPageAsleep()) {
        pending.delete(id);
        sleeping.set(id, schedule);
        return;
      }
      pending.set(id, request((time) => {
        if (!shouldDraw(time)) {
          schedule();
          return;
        }
        pending.delete(id);
        const start = performance.now();
        callback(time);
        frameWork += performance.now() - start;
      }));
    };
    schedule();
    return id;
  };
  runtime.cancelAnimationFrame = (id) => {
    if (sleeping.delete(id)) return;
    const inner = pending.get(id);
    if (inner === undefined) {
      cancel(id);
      return;
    }
    pending.delete(id);
    cancel(inner);
  };

  window.addEventListener(
    "scroll",
    () => {
      riveScrollingUntil = performance.now() + RIVE_SCROLL_SETTLE_MS;
    },
    { passive: true },
  );
}

// Device-pixel-ratio caps for Rive canvases: the drawing buffer is CSS size
// times min(devicePixelRatio, cap). Higher = crisper but more GPU work.
export const RIVE_CANVAS_MAX_DPR = 1.5;
// The hero tree is large and the focal point, so it renders at full Retina.
export const RIVE_HERO_MAX_DPR = 2;
// On a slow device (riveLowResolution) every canvas drops to at most this.
const RIVE_SLOW_DEVICE_MAX_DPR = 1;

function getCanvasRenderRatio(maxDpr = RIVE_CANVAS_MAX_DPR) {
  const cap = riveLowResolution ? Math.min(maxDpr, RIVE_SLOW_DEVICE_MAX_DPR) : maxDpr;
  return Math.min(window.devicePixelRatio || 1, cap);
}

// Sizes a Rive canvas's drawing buffer to its CSS size times the device
// pixel ratio (capped). Uses the layout size (clientWidth), not the on-screen
// rect, so canvases inside the scaled, tilted book get their real size, and
// does nothing when the size hasn't changed: resizing clears the GPU buffer.
export function resizeRiveCanvas(rive, canvas, maxDpr = RIVE_CANVAS_MAX_DPR) {
  if (!rive?.loaded) return;
  const dpr = getCanvasRenderRatio(maxDpr);
  const width = Math.round(canvas.clientWidth * dpr);
  const height = Math.round(canvas.clientHeight * dpr);
  if (!width || !height) return;
  if (canvas.width === width && canvas.height === height && rive.devicePixelRatioUsed === dpr) return;
  canvas.width = width;
  canvas.height = height;
  rive.devicePixelRatioUsed = dpr;
  rive.resizeToCanvas();
  rive.drawFrame();
}

export function setRivePlayback(riveInstance, shouldPlay) {
  if (!riveInstance) return;
  try {
    if (shouldPlay) {
      riveInstance.play?.();
    } else {
      riveInstance.pause?.();
    }
  } catch (error) {
    console.warn("Could not update Rive playback state", error);
  }
}

// Plays the Rive while `element` is on screen (and `isAllowed()` says so).
// The returned cleanup has a `refresh()` to re-check after isAllowed changes.
export function observeRiveVisibility(element, getRiveInstance, isAllowed = () => true) {
  if (!element || typeof IntersectionObserver === "undefined") {
    const noop = () => {};
    noop.refresh = noop;
    return noop;
  }

  let isIntersecting = true;
  const updatePlayback = () => {
    setRivePlayback(getRiveInstance(), isIntersecting && !isPageAsleep() && isAllowed());
  };

  const observer = new IntersectionObserver(
    ([entry]) => {
      isIntersecting = Boolean(entry?.isIntersecting);
      updatePlayback();
    },
    {
      root: null,
      threshold: 0.01,
    },
  );

  observer.observe(element);
  const offSleep = onPageSleepChange(updatePlayback);

  const cleanup = () => {
    observer.disconnect();
    offSleep();
  };
  cleanup.refresh = updatePlayback;
  return cleanup;
}

export function isElementVisibleInViewport(element) {
  if (!element) return true;
  const rect = element.getBoundingClientRect();
  return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
}

// Each .riv is downloaded and parsed once, however many canvases use it or
// however often one is unloaded and loaded again. The cache keeps its own
// reference so the parsed file outlives every instance.
const riveFiles = new Map();
export function loadRiveFile(src) {
  if (!riveFiles.has(src)) {
    const file = new RiveFile({ src });
    const ready = file.init().then(() => {
      file.getInstance();
      return file;
    });
    ready.catch(() => riveFiles.delete(src));
    riveFiles.set(src, ready);
  }
  return riveFiles.get(src);
}

// Parses files ahead of need, one per idle moment, so it never lands in the
// middle of a scroll. Then warms up the shared WebGL context (see useRive):
// creating it and compiling Rive's shaders takes ~30ms+, so it's done once,
// here, with a throwaway 1px instance, instead of when the first animation
// scrolls into view.
let sharedContextWarm = false;
export function preloadRiveFiles(sources) {
  const queue = [...sources];
  const idle = window.requestIdleCallback ?? ((callback) => window.setTimeout(callback, 200));
  const warm = () => {
    if (sharedContextWarm || !sources.length) return;
    sharedContextWarm = true;
    loadRiveFile(sources[0]).then((riveFile) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const probe = new Rive({
        riveFile,
        canvas,
        useOffscreenRenderer: true,
        autoplay: false,
        onLoad: () => {
          probe.drawFrame();
          probe.cleanup();
        },
        onLoadError: () => probe.cleanup(),
      });
    }, () => {});
  };
  const next = () => {
    const src = queue.shift();
    if (!src) {
      idle(warm, { timeout: 3000 });
      return;
    }
    loadRiveFile(src)
      .catch(() => {})
      .finally(() => idle(next, { timeout: 3000 }));
  };
  idle(next, { timeout: 3000 });
}

// useRive(containerRef, options): a Rive animation in `containerRef`, made
// cheap enough to have many on a page.
//   * It is created (its own <canvas>, made here) only when the container
//     comes within `loadMargin` of the screen, and destroyed again, with its
//     GPU memory, when it goes further than `keepMargin` away.
//   * All of them draw through one shared WebGL context (Rive's offscreen
//     renderer), so there's no per-animation context to create, and no
//     browser limit (~16 contexts per page) on how many there can be.
//   * It draws only while on screen, the tab is visible and `active` is true
//     (e.g. its book page is the one showing); otherwise its render loop is
//     stopped and it costs nothing.
//   * The canvas resolution follows its size (ResizeObserver), capped by
//     `maxDpr`, and drops on slow devices.
// options: src, artboard, stateMachines, fit, alignment, className (for the
// canvas), maxDpr, active, listeners (Rive's own pointer listeners), loadMargin,
// keepMargin, onLoad(rive) and onUnload(rive). Returns a ref to the live
// instance (null while unloaded).
export function useRive(containerRef, options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const riveRef = useRef(null);
  const syncRef = useRef(() => {});
  const { src, artboard } = options;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof IntersectionObserver === "undefined") return undefined;
    const {
      stateMachines,
      fit = Fit.Contain,
      alignment = Alignment.Center,
      className,
      maxDpr = RIVE_CANVAS_MAX_DPR,
      listeners = false,
      loadMargin = "600px 0px",
      keepMargin = "1600px 0px",
    } = optionsRef.current;
    let rive = null;
    let canvas = null;
    let resizeObserver = null;
    let near = false;
    let onScreen = false;
    let disposed = false;

    const sync = () => {
      if (!rive?.loaded) return;
      const play = onScreen && !isPageAsleep() && optionsRef.current.active !== false;
      setRivePlayback(rive, play);
      if (play) rive.startRendering();
      else rive.stopRendering();
    };
    syncRef.current = sync;

    const unload = () => {
      resizeObserver?.disconnect();
      resizeObserver = null;
      if (rive) {
        optionsRef.current.onUnload?.(rive);
        rive.cleanup();
        rive = null;
        riveRef.current = null;
      }
      if (canvas) {
        canvas.remove();
        canvas = null;
      }
    };

    const load = async () => {
      if (rive) return;
      let riveFile;
      try {
        riveFile = await loadRiveFile(src);
      } catch (error) {
        console.error(`Failed to load ${src}`, error);
        return;
      }
      if (disposed || rive || !near) return;
      canvas = document.createElement("canvas");
      if (className) canvas.className = className;
      container.appendChild(canvas);
      const instance = new Rive({
        riveFile,
        canvas,
        artboard,
        stateMachines,
        autoplay: true,
        autoBind: true,
        shouldDisableRiveListeners: !listeners,
        // One WebGL context shared by every useRive canvas (each draws there
        // and is copied to its own 2D canvas): no per-animation context or
        // shader compile, and no limit on how many there are.
        useOffscreenRenderer: true,
        layout: new Layout({ fit, alignment }),
        onLoad: () => {
          if (rive !== instance) return;
          resizeRiveCanvas(instance, canvas, maxDpr);
          optionsRef.current.onLoad?.(instance);
          sync();
        },
        onLoadError: (error) => console.error(`Failed to start ${src}`, error),
      });
      rive = instance;
      riveRef.current = instance;
      const target = canvas;
      resizeObserver = new ResizeObserver(() => resizeRiveCanvas(rive, target, maxDpr));
      resizeObserver.observe(target);
    };
    const onQuality = () => {
      if (canvas) resizeRiveCanvas(rive, canvas, maxDpr);
    };

    const nearObserver = new IntersectionObserver(([entry]) => {
      near = Boolean(entry?.isIntersecting);
      if (near) load();
    }, { rootMargin: loadMargin });
    const keepObserver = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) unload();
    }, { rootMargin: keepMargin });
    const screenObserver = new IntersectionObserver(([entry]) => {
      onScreen = Boolean(entry?.isIntersecting);
      sync();
    });
    [nearObserver, keepObserver, screenObserver].forEach((observer) => observer.observe(container));
    const offSleep = onPageSleepChange(sync);
    window.addEventListener(RIVE_QUALITY_EVENT, onQuality);

    return () => {
      window.removeEventListener(RIVE_QUALITY_EVENT, onQuality);
      disposed = true;
      [nearObserver, keepObserver, screenObserver].forEach((observer) => observer.disconnect());
      offSleep();
      syncRef.current = () => {};
      unload();
    };
  }, [containerRef, src, artboard]);

  // `active` changed: start or stop drawing.
  useEffect(() => {
    syncRef.current();
  }, [options.active]);

  return riveRef;
}
