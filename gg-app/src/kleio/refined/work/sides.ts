// When a page's two sides sit beside it.

/** The page has to be this wide before a side can sit beside it. */
export const LEFT_FITS = 880;
export const RIGHT_FITS = 1160;

/** Someone is writing in the side, so a passing pointer leaves it open. */
export const writing = (): boolean =>
  Boolean(
    document.activeElement?.closest(".rf-side") &&
    document.activeElement.matches("input, textarea, [contenteditable]"),
  );
