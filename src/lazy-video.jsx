import React, { useEffect, useRef } from "react";
import { isPageAsleep, onPageSleepChange } from "./page-sleep";

// A decorative looping video (muted, inline, no controls) that costs nothing
// until it's needed, so a page can have many:
//   * nothing is downloaded until it comes within `loadMargin` of the screen
//     (only the poster image shows before that);
//   * it plays only while on screen and the tab is visible, and pauses
//     otherwise;
//   * when it goes further than `keepMargin` away its source is dropped, which
//     frees the video decoder and its memory; it reloads when it comes back.
// With "prefers reduced motion" it stays on its poster.
// Encode for the web: H.264 MP4 (or WebM/AV1 via `sources`), sized to how big
// it shows on screen, and always give a `poster` (a WebP of the first frame).
//
//   <LazyVideo src="/videos/demo.mp4" poster="/videos/demo.webp" className="..." />
//   <LazyVideo sources={[{ src: "/v/demo.webm", type: "video/webm" },
//                        { src: "/v/demo.mp4", type: "video/mp4" }]} poster="..." />
export function LazyVideo({ src, sources, poster, className, loadMargin = "600px 0px", keepMargin = "1600px 0px", ...props }) {
  const videoRef = useRef(null);
  const list = sources ?? [{ src }];
  const key = list.map((source) => source.src).join("|");

  useEffect(() => {
    const video = videoRef.current;
    if (!video || typeof IntersectionObserver === "undefined") return undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let loaded = false;
    let onScreen = false;

    const sync = () => {
      if (loaded && onScreen && !isPageAsleep() && !reducedMotion) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    };
    const load = () => {
      if (loaded) return;
      loaded = true;
      video.replaceChildren(
        ...list.map(({ src: url, type }) => {
          const source = document.createElement("source");
          source.src = url;
          if (type) source.type = type;
          return source;
        }),
      );
      video.load();
      sync();
    };
    const unload = () => {
      if (!loaded) return;
      loaded = false;
      video.pause();
      video.replaceChildren();
      video.load();
    };

    const nearObserver = new IntersectionObserver(([entry]) => entry?.isIntersecting && load(), {
      rootMargin: loadMargin,
    });
    const keepObserver = new IntersectionObserver(([entry]) => !entry?.isIntersecting && unload(), {
      rootMargin: keepMargin,
    });
    const screenObserver = new IntersectionObserver(([entry]) => {
      onScreen = Boolean(entry?.isIntersecting);
      sync();
    });
    [nearObserver, keepObserver, screenObserver].forEach((observer) => observer.observe(video));
    const offSleep = onPageSleepChange(sync);
    return () => {
      [nearObserver, keepObserver, screenObserver].forEach((observer) => observer.disconnect());
      offSleep();
      unload();
    };
    // `key` stands for the list of sources.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, loadMargin, keepMargin]);

  return (
    <video
      ref={videoRef}
      className={className}
      poster={poster}
      muted
      loop
      playsInline
      preload="none"
      disablePictureInPicture
      aria-hidden="true"
      {...props}
    />
  );
}
