import { useEffect } from "react";

const INTERACTIVE_BOOK_MEDIA =
  "(hover: hover) and (pointer: fine) and (min-width: 601px) and (prefers-reduced-motion: no-preference)";
const REST = { tiltX: 0, tiltY: 0, x: 0.5, y: 0.5, light: 0 };
const KEYS = Object.keys(REST);

// Pointer-responsive depth and light. Measurements are cached independently
// of the tilted surface; only transforms/opacity change during the spring.
export function useBookInteraction(compositionRef) {
  useEffect(() => {
    const book = compositionRef.current;
    const shell = book?.closest(".book-shell");
    if (!book || !shell) return undefined;
    const preference = window.matchMedia(INTERACTIVE_BOOK_MEDIA);
    const current = { ...REST };
    const target = { ...REST };
    const velocity = Object.fromEntries(KEYS.map((key) => [key, 0]));
    let frame = 0;
    let previousTime = 0;
    let bounds;
    let boundsDirty = true;
    let pointer;
    let pointerDirty = false;
    let hovered = false;
    let draggingEye = false;
    let inView = true;

    const draw = () => {
      book.style.setProperty("--book-pointer-rotate-x", `${current.tiltX.toFixed(3)}deg`);
      book.style.setProperty("--book-pointer-rotate-y", `${current.tiltY.toFixed(3)}deg`);
    };

    const reset = (immediate = false) => {
      hovered = false;
      Object.assign(target, REST);
      if (!immediate) return;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      previousTime = 0;
      Object.assign(current, REST);
      KEYS.forEach((key) => { velocity[key] = 0; });
      delete book.dataset.bookInteracting;
      draw();
    };

    const measure = () => {
      const rect = shell.getBoundingClientRect();
      const scale = Number.parseFloat(getComputedStyle(shell).getPropertyValue("--book-scale")) || 1;
      const width = book.offsetWidth * scale;
      const height = book.offsetHeight * scale;
      bounds = { left: rect.left + (rect.width - width) / 2, top: rect.top + (rect.height - height) / 2, width, height };
      boundsDirty = false;
    };

    const updateTarget = () => {
      pointerDirty = false;
      if (!pointer) return;
      if (boundsDirty) measure();
      const x = (pointer.x - bounds.left) / bounds.width;
      const y = (pointer.y - bounds.top) / bounds.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) {
        reset();
        return;
      }
      hovered = true;
      target.x = x;
      target.y = y;
      target.tiltX = (0.5 - y) * 10;
      target.tiltY = (x - 0.5) * 15;
      target.light = 1;
    };

    const tick = (time) => {
      frame = 0;
      if (!preference.matches || document.hidden || !inView || draggingEye) return;
      // All geometry reads happen before the style writes below.
      if (pointerDirty) updateTarget();
      const dt = previousTime ? Math.min((time - previousTime) / 1000, 0.032) : 1 / 60;
      previousTime = time;
      let settled = true;
      KEYS.forEach((key) => {
        velocity[key] += ((target[key] - current[key]) * 180 - velocity[key] * 26) * dt;
        current[key] += velocity[key] * dt;
        if (Math.abs(target[key] - current[key]) > 0.0008 || Math.abs(velocity[key]) > 0.008) settled = false;
      });
      if (settled) {
        Object.assign(current, target);
        KEYS.forEach((key) => { velocity[key] = 0; });
      }
      draw();
      if (!settled) frame = requestAnimationFrame(tick);
      else {
        previousTime = 0;
        if (!hovered) delete book.dataset.bookInteracting;
      }
    };

    const wake = () => {
      if (frame || !preference.matches || document.hidden || !inView || draggingEye) return;
      book.dataset.bookInteracting = "true";
      frame = requestAnimationFrame(tick);
    };
    const move = (event) => {
      if (event.pointerType !== "mouse" || event.buttons || draggingEye || !preference.matches) return;
      pointer = { x: event.clientX, y: event.clientY };
      pointerDirty = true;
      wake();
    };
    const leave = () => {
      if (draggingEye) return;
      pointer = null;
      pointerDirty = false;
      reset();
      wake();
    };
    const invalidateBounds = () => {
      boundsDirty = true;
      if (hovered && !draggingEye) {
        pointerDirty = true;
        wake();
      }
    };
    const startDrag = (event) => {
      if (!event.target.closest(".chapter-eye")) return;
      // The eye drag uses a snapshot of the page coordinates. Keep that
      // plane fixed until release so the eye stays under the pointer.
      draggingEye = true;
      pointerDirty = false;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      previousTime = 0;
      Object.assign(target, current);
      KEYS.forEach((key) => { velocity[key] = 0; });
    };
    const endDrag = (event) => {
      if (!draggingEye) return;
      draggingEye = false;
      pointer = { x: event.clientX, y: event.clientY };
      pointerDirty = true;
      wake();
    };
    const updateEnvironment = () => {
      if (!preference.matches || document.hidden) {
        pointer = null;
        pointerDirty = false;
        reset(true);
      }
    };

    const resizeObserver = new ResizeObserver(invalidateBounds);
    resizeObserver.observe(shell);
    resizeObserver.observe(book);
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      inView = Boolean(entry?.isIntersecting);
      if (!inView) {
        pointer = null;
        pointerDirty = false;
        reset(true);
      }
    });
    visibilityObserver.observe(shell);
    shell.addEventListener("pointermove", move, { passive: true });
    shell.addEventListener("pointerleave", leave);
    shell.addEventListener("pointerdown", startDrag);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    window.addEventListener("scroll", invalidateBounds, { passive: true });
    window.addEventListener("resize", invalidateBounds);
    window.addEventListener("blur", leave);
    document.addEventListener("visibilitychange", updateEnvironment);
    preference.addEventListener("change", updateEnvironment);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      shell.removeEventListener("pointermove", move);
      shell.removeEventListener("pointerleave", leave);
      shell.removeEventListener("pointerdown", startDrag);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
      window.removeEventListener("scroll", invalidateBounds);
      window.removeEventListener("resize", invalidateBounds);
      window.removeEventListener("blur", leave);
      document.removeEventListener("visibilitychange", updateEnvironment);
      preference.removeEventListener("change", updateEnvironment);
      book.style.removeProperty("--book-pointer-rotate-x");
      book.style.removeProperty("--book-pointer-rotate-y");
      delete book.dataset.bookInteracting;
    };
  }, [compositionRef]);
}
