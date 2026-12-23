// Where to say that a file didn't open. On the iPhone the list of files is in a sheet over
// the chat, so what went wrong is said in the sheet; on the Mac both are in view.

import { useEffect, useRef, useState } from "react";
import { isPhone } from "../../../platform";

export function useTabError(onError: (words: string) => void): {
  /** What to show above the list, if anything. */
  readonly failed: string | null;
  readonly clear: () => void;
  readonly say: (words: string) => void;
} {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return {
    failed,
    clear: () => setFailed(null),
    // The sheet can be put away before the answer comes: then the chat says it.
    say: (words) => (isPhone() && shown.current ? setFailed(words) : onError(words)),
  };
}
