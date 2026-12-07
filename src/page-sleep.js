// Page sleep: when the visitor isn't on the page, everything stops, so it
// uses no CPU, GPU or battery. The page is asleep while
//   * the tab is hidden (another tab, minimised window), or
//   * the window has lost focus (another app or window is in front) and the
//     pointer isn't over the page. The pointer check keeps the page awake
//     while someone watches it with focus elsewhere (devtools, a chat app
//     beside it) and moves the mouse over it.
// Going to sleep waits SLEEP_DELAY ms, so a quick look elsewhere doesn't
// freeze anything; waking is immediate.
//
// While asleep: <html> has .is-asleep (styles.css pauses every CSS
// animation), script animations (Web Animations: the butterfly flights,
// transitions) are paused here, and each part of the page with its own loop
// (Rive, vines, videos) listens through onPageSleepChange and stops it.
const SLEEP_DELAY = 1500;

let asleep = false;
let pointerInside = true;
let sleepTimer = 0;
const listeners = new Set();
// Script animations this module paused, to resume on waking.
let pausedAnimations = [];

export function isPageAsleep() {
  return asleep;
}

// Calls `listener(asleep)` on every change; returns an unsubscribe.
export function onPageSleepChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function apply(next) {
  if (next === asleep) return;
  asleep = next;
  document.documentElement.classList.toggle("is-asleep", asleep);
  if (asleep) {
    // CSS animations are paused by .is-asleep (calling pause() on one would
    // stick and override its animation-play-state); pause the rest.
    pausedAnimations = document
      .getAnimations()
      .filter((animation) => animation.playState === "running" && !(animation instanceof CSSAnimation));
    pausedAnimations.forEach((animation) => animation.pause());
  } else {
    pausedAnimations.forEach((animation) => {
      if (animation.playState === "paused") animation.play();
    });
    pausedAnimations = [];
  }
  listeners.forEach((listener) => listener(asleep));
}

function update() {
  const away = document.hidden || (!document.hasFocus() && !pointerInside);
  window.clearTimeout(sleepTimer);
  if (!away) apply(false);
  else if (document.hidden) apply(true);
  else sleepTimer = window.setTimeout(() => apply(true), SLEEP_DELAY);
}

document.addEventListener("visibilitychange", update);
window.addEventListener("focus", update);
window.addEventListener("blur", update);
// relatedTarget is null when the pointer leaves the window itself.
document.addEventListener("pointerout", (event) => {
  if (event.relatedTarget) return;
  pointerInside = false;
  update();
});
document.addEventListener("pointerover", () => {
  if (pointerInside) return;
  pointerInside = true;
  update();
});
// Touch, keys and scrolling are the visitor being here.
["pointerdown", "keydown", "wheel", "touchstart"].forEach((type) =>
  window.addEventListener(
    type,
    () => {
      pointerInside = true;
      update();
    },
    { passive: true, capture: true },
  ),
);
update();
