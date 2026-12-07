import React, { useEffect, useState } from "react";
import { loadRiveFile } from "./rive";
import { butterflyWingsHtml } from "./butterflies";
import { isSlowNetwork } from "./performance-mode";

// A cover over the page while everything heavy loads, so the page starts
// smoothly instead of stopping mid-scroll to download, parse or decode:
//   * the fonts;
//   * every Rive file, downloaded and parsed (the hero's own canvas reports
//     ready through `heroReady`);
//   * the images, downloaded and decoded.
// It never waits longer than LOADER_MAX_WAIT: past that the page shows as it
// is and the rest finishes in the background. It keeps the page from
// scrolling while it's up, then fades out (LOADER_FADE ms) and unmounts.
const LOADER_MAX_WAIT = 6000;
const LOADER_MAX_WAIT_SLOW_NETWORK = 3000;
const LOADER_FADE = 450;
const BASE = import.meta.env.BASE_URL;
const RIVE_FILES = [`${BASE}rock-metafy.riv`, `${BASE}eyes.riv`];
const IMAGES = [
  "hero-backdrop.webp",
  "book-chapter-frame.webp",
  "frame-left.svg",
  "frame-right.svg",
  "crystal-3.svg",
  "crystal-4.svg",
  "stone.svg",
  "gold-1.svg",
  "gold-2.svg",
].map((name) => `${BASE}${name}`);

function decodeImage(src) {
  const image = new Image();
  image.src = src;
  return image.decode().catch(() => {});
}

// Loads everything; returns [assetsReady, share loaded (0-1)].
function usePageAssets() {
  const [progress, setProgress] = useState({ done: 0, total: 1, ready: false });
  useEffect(() => {
    let cancelled = false;
    const jobs = [
      document.fonts?.ready ?? Promise.resolve(),
      ...RIVE_FILES.map((src) => loadRiveFile(src).catch(() => {})),
      ...IMAGES.map(decodeImage),
    ];
    let done = 0;
    setProgress({ done: 0, total: jobs.length, ready: false });
    const finish = () => {
      if (!cancelled) setProgress((current) => ({ ...current, ready: true }));
    };
    jobs.forEach((job) =>
      job.then(() => {
        done += 1;
        if (!cancelled) setProgress((current) => ({ ...current, done }));
      }),
    );
    Promise.all(jobs).then(finish);
    return () => {
      cancelled = true;
    };
  }, []);
  return [progress.ready, progress.done / progress.total];
}

// While the loader is up: no wheel, touch or key scrolling. Capture on
// window runs before Lenis' own listeners, so it never sees them.
function useScrollLock(locked) {
  useEffect(() => {
    if (!locked) return undefined;
    const block = (event) => {
      if (event.type === "keydown" && !["ArrowDown", "ArrowUp", "PageDown", "PageUp", " ", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const options = { capture: true, passive: false };
    const types = ["wheel", "touchmove", "keydown"];
    types.forEach((type) => window.addEventListener(type, block, options));
    document.documentElement.classList.add("is-page-loading");
    return () => {
      types.forEach((type) => window.removeEventListener(type, block, options));
      document.documentElement.classList.remove("is-page-loading");
    };
  }, [locked]);
}

// `heroReady`: the hero's Rive canvas has drawn. Calls onReady once both it
// and the assets are in (or the wait ran out).
export function PageLoader({ heroReady, onReady }) {
  const [assetsReady, progress] = usePageAssets();
  const [timedOut, setTimedOut] = useState(false);
  const [gone, setGone] = useState(false);
  const ready = (assetsReady && heroReady) || timedOut;

  useEffect(() => {
    // On a slow connection, waiting for everything would keep the page
    // covered too long: show it sooner and let the rest load behind it.
    const wait = isSlowNetwork() ? LOADER_MAX_WAIT_SLOW_NETWORK : LOADER_MAX_WAIT;
    const timeout = window.setTimeout(() => setTimedOut(true), wait);
    return () => window.clearTimeout(timeout);
  }, []);

  useEffect(() => {
    if (!ready) return undefined;
    onReady(true);
    const timeout = window.setTimeout(() => setGone(true), LOADER_FADE);
    return () => window.clearTimeout(timeout);
  }, [ready, onReady]);

  useScrollLock(!ready);

  if (gone) return null;
  // The hero counts as one more job than the assets.
  const shown = Math.min(1, (progress * 0.85 + (heroReady ? 0.15 : 0)));
  return (
    <div
      className={ready ? "page-loader is-done" : "page-loader"}
      style={{ "--loader-progress": shown, "--loader-fade": `${LOADER_FADE}ms` }}
      role="progressbar"
      aria-label="Loading"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(shown * 100)}
    >
      <div className="page-loader-mark">
        <div className="butterfly page-loader-butterfly">
          <div className="butterfly-body" dangerouslySetInnerHTML={{ __html: butterflyWingsHtml() }} />
        </div>
        <div className="page-loader-bar" />
      </div>
    </div>
  );
}
