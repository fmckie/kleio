// A side shows one view at a time. The next one starts at its top and arrives from the
// side its tab is on.

import { useLayoutEffect, useRef } from "react";
import { rise } from "./rise";

export function useStage(
  view: string,
  order: readonly string[],
): React.RefObject<HTMLDivElement | null> {
  const stage = useRef<HTMLDivElement>(null);
  const was = useRef(view);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = view;
    if (before === view || !stage.current) return;
    stage.current.scrollTop = 0;
    const way = Math.sign(order.indexOf(view) - order.indexOf(before)) || 1;
    rise(stage.current.children, { x: way * 16, y: 0, gap: 24, time: 440 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new view arrives; the order is read as it is then
  }, [view]);
  return stage;
}
