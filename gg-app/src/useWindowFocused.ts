import { useEffect, useState } from "react";
import { isPhone } from "./platform";

/**
 * Whether this window is the one in use. The iPhone has only one, and its page
 * reports no focus until something in it takes the keyboard.
 */
export const windowInUse = (): boolean => isPhone() || document.hasFocus();

/**
 * Whether THIS window holds OS focus. Drives the prominent input border and
 * pauses decorative animations in background windows (see
 * `.app:not(.window-focused)` in App.css).
 *
 * Seeded from `windowInUse()`, not `true`: a window restored at launch
 * that never receives focus gets no blur event, and would otherwise count as
 * focused forever — running its animations for every idle hour.
 */
export function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(windowInUse);
  useEffect(() => {
    const onFocus = (): void => setFocused(true);
    const onBlur = (): void => setFocused(isPhone());
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
  return focused;
}
