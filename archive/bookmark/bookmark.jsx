// main.jsx (removed 2026-12-06)
// In BookFace:
  const showPageSaverFront = contentPageNumber === BOOK_ILLUSTRATIONS_PAGE && side === "front";
  const showPageSaverBack = contentPageNumber === BOOK_ILLUSTRATIONS_PAGE + 1 && side === "back";
  const showPageSaver = showPageSaverFront || showPageSaverBack;
//   className list:  showPageSaver ? "has-page-saver" : "",
//   children:        {showPageSaver ? <PageSaverDecoration side={showPageSaverBack ? "back" : "front"} /> : null}

function PageSaverDecoration({ side = "front" }) {
  return (
    <div className={`book-page-saver book-page-saver-${side}`} aria-hidden="true">
      <img src="/page-saver.svg" loading="lazy" decoding="async" alt="" />
    </div>
  );
}
