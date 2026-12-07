import { isPageAsleep } from "./page-sleep";

// Lite mode: a lighter page for when the device is struggling. It's on
// while either of these holds:
//   * battery: on battery at LITE_BATTERY_LEVEL or less (Battery API,
//     Chromium only). That's when laptops start saving power, and browsers
//     cap the frame rate (Chrome's Energy Saver: 30fps);
//   * frames: the page measurably can't keep up. Every FRAME_CHECK_EVERY ms,
//     while the tab is visible, it times one second of frames; two slow
//     samples in a row turn this on, two fast ones turn it back off. (One
//     second of frames every 8s costs nothing; an always-on loop would.)
// While it's on, <html> has .is-lite and listeners (onLiteModeChange) hear
// about it. What changes is up to each part of the page: Rive draws at 30fps
// and 1x resolution, smooth scrolling is off (native scrolling runs off the
// main thread), fewer butterflies, no blur or blend effects (styles.css).
//
// A slow connection is tracked apart (isSlowNetwork): it only changes how
// things load (the loader gives up sooner), not how the page draws.
const LITE_BATTERY_LEVEL = 0.25;
const FRAME_CHECK_EVERY = 8000;
const FRAME_CHECK_LENGTH = 1000;
// Median frame time (ms) above which a sample counts as slow (under ~40fps),
// and under which it counts as fast again (over ~55fps).
const SLOW_FRAME_MS = 25;
const FAST_FRAME_MS = 18;

const reasons = new Set();
const listeners = new Set();
let lite = false;

export function isLiteMode() {
  return lite;
}

export function isSlowNetwork() {
  return slowNetwork;
}

// Calls `listener(lite)` on every change; returns an unsubscribe.
export function onLiteModeChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setReason(reason, on) {
  if (on) reasons.add(reason);
  else reasons.delete(reason);
  const next = reasons.size > 0;
  if (next === lite) return;
  lite = next;
  document.documentElement.classList.toggle("is-lite", lite);
  listeners.forEach((listener) => listener(lite));
}

// Save-data, or a connection the browser rates 3G or slower (Network
// Information API, Chromium only; elsewhere: never slow).
let slowNetwork = false;
function watchNetwork() {
  const connection = navigator.connection;
  if (!connection) return;
  const check = () => {
    slowNetwork = Boolean(connection.saveData) || /(^|-)(2g|3g)$/.test(connection.effectiveType || "");
  };
  check();
  connection.addEventListener?.("change", check);
}

function watchBattery() {
  navigator
    .getBattery?.()
    .then((battery) => {
      const check = () => setReason("battery", !battery.charging && battery.level <= LITE_BATTERY_LEVEL);
      check();
      battery.addEventListener("chargingchange", check);
      battery.addEventListener("levelchange", check);
    })
    .catch(() => {});
}

function sampleFrames() {
  return new Promise((resolve) => {
    const gaps = [];
    let last = 0;
    let start = 0;
    const frame = (time) => {
      if (!start) start = time;
      else gaps.push(time - last);
      last = time;
      if (time - start < FRAME_CHECK_LENGTH && !document.hidden) requestAnimationFrame(frame);
      else {
        gaps.sort((a, b) => a - b);
        resolve(gaps.length > 5 ? gaps[gaps.length >> 1] : null);
      }
    };
    requestAnimationFrame(frame);
  });
}

function watchFrames() {
  let slowRuns = 0;
  let fastRuns = 0;
  const check = async () => {
    // Asleep, nothing draws: no sample (and no wake-ups beyond this timer).
    if (!isPageAsleep()) {
      const median = await sampleFrames();
      if (median !== null) {
        slowRuns = median > SLOW_FRAME_MS ? slowRuns + 1 : 0;
        fastRuns = median < FAST_FRAME_MS ? fastRuns + 1 : 0;
        if (slowRuns >= 2) setReason("frames", true);
        if (fastRuns >= 2) setReason("frames", false);
      }
    }
    window.setTimeout(check, FRAME_CHECK_EVERY);
  };
  window.setTimeout(check, FRAME_CHECK_EVERY);
}

let started = false;
export function startPerformanceMode() {
  if (started) return;
  started = true;
  // `?lite` in the address forces it on, to see how it looks.
  if (new URLSearchParams(window.location.search).has("lite")) setReason("forced", true);
  watchNetwork();
  watchBattery();
  watchFrames();
}

// Runs at import, so the checks start before the first render.
startPerformanceMode();
