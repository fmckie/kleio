import { useState, useCallback } from "react";

/** Whether the steps under "what it is doing" are folded away: they are, until
 *  they have been opened on this device. */
export function useChromeToggles() {
  const [toolsHidden, setToolsHidden] = useState(() => {
    try {
      return localStorage.getItem("gg-tools-hidden") !== "0";
    } catch {
      return true;
    }
  });
  const setToolsHiddenPersisted = useCallback((hidden: boolean) => {
    try {
      localStorage.setItem("gg-tools-hidden", hidden ? "1" : "0");
    } catch {
      /* ignore */
    }
    setToolsHidden(hidden);
  }, []);
  const toggleTools = useCallback(
    () => setToolsHiddenPersisted(!toolsHidden),
    [toolsHidden, setToolsHiddenPersisted],
  );
  return { toolsHidden, setToolsHiddenPersisted, toggleTools };
}
