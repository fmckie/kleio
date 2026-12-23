import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Keyboard behaviour shared by every modal surface: move focus in on mount,
 * keep Tab / Shift+Tab cycling inside, and return focus to the opener on
 * unmount. Initial focus goes to `[data-modal-initial-focus]`, then the
 * selected tab, then the first focusable control, then the dialog itself.
 *
 * `onEscape` is optional: a surface that demands a decision (plan review) can
 * omit it so Escape never silently picks one of its outcomes.
 */
export function useDialogFocus(
  dialogRef: RefObject<HTMLElement | null>,
  onEscape?: () => void,
): void {
  const onEscapeRef = useRef(onEscape);
  // Capture the opener during the first render, before children commit: an
  // `autoFocus` child takes focus at commit, ahead of any effect, and focus
  // would otherwise return to <body> on close. (Kleio fork fix, kept across
  // upstream syncs.)
  const returnFocusRef = useRef(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    const returnFocus = returnFocusRef.current;
    const dialog = dialogRef.current;
    const initialFocus =
      dialog?.querySelector<HTMLElement>("[data-modal-initial-focus]") ??
      dialog?.querySelector<HTMLElement>("[role='tab'][aria-selected='true']") ??
      dialog?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
      dialog;
    initialFocus?.focus();

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        const handler = onEscapeRef.current;
        if (!handler) return;
        event.preventDefault();
        handler();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const firstRun = dialog.classList.contains("fr-sheet");
      const selector = firstRun ? `${FOCUSABLE_SELECTOR},summary` : FOCUSABLE_SELECTOR;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(selector)).filter(
        (element) =>
          !element.hidden &&
          !element.closest("[inert]") &&
          element.getAttribute("aria-hidden") !== "true" &&
          (!firstRun ||
            !element.matches(":disabled, [hidden] *, details:not([open]) :not(summary)")),
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      // WebKit can skip every button between the two ends of a first-run sheet.
      if (firstRun) {
        event.preventDefault();
        const index = focusable.findIndex((element) => element === document.activeElement);
        const next = index + (event.shiftKey ? -1 : 1);
        (focusable[next] ?? (event.shiftKey ? last : first)).focus();
        return;
      }
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === dialog)
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      returnFocus?.focus();
    };
  }, [dialogRef]);
}
