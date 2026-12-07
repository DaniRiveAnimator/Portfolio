// main.jsx (removed 2026-12-06), inside FlipBook. See README.md.
const BOOK_PROGRESS_TICKS = 41;

// in the scroll read(): indicator.dataset.mode = 'step' | 'scroll';
// indicator.style.setProperty('--book-progress', progress.toFixed(4));

  // Without a scroll stretch (phones) the indicator follows the pages.
  useEffect(() => {
    const indicator = progressRef.current;
    if (!indicator || indicator.dataset.mode !== "step") return;
    const progress = clampValue((currentSpreadIndex - BOOK_CHAPTER_SPREAD) / contentSteps, 0, 1);
    indicator.style.setProperty("--book-progress", progress.toFixed(4));
  }, [currentSpreadIndex, contentSteps]);

      {/* Where you are in the book: a row of ticks under it; the ones near
          the current position rise and turn orange (see .book-progress). */}
      <div
        ref={progressRef}
        className={introComplete ? "book-progress is-visible" : "book-progress"}
        data-mode="scroll"
        aria-hidden="true"
      >
        {Array.from({ length: BOOK_PROGRESS_TICKS }, (_, index) => (
          <span key={index} style={{ "--tick": (index / (BOOK_PROGRESS_TICKS - 1)).toFixed(4) }} />
        ))}
      </div>
