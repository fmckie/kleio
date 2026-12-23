// The iPhone's foot of the Specialists and Groups pages: finding and starting by the
// thumb, and Kleio's six places.

import { isPhone } from "../../../platform";
import { Places } from "../Places";
import { prefersStill } from "../rise";
import { useCrew } from "./crew";
import "../rooms.css";

export function TeamFoot({
  list,
  children,
}: {
  /** What scrolls: pressing where you already are takes you to its top. */
  list: React.RefObject<HTMLElement | null>;
  children?: React.ReactNode;
}): React.ReactElement | null {
  const world = useCrew();
  if (!isPhone()) return null;
  return (
    <>
      {children && <div className="rf-dock">{children}</div>}
      {world && (
        <Places
          here="specialists"
          onGo={world.nav.go}
          onTop={() =>
            list.current?.scrollTo({ top: 0, behavior: prefersStill() ? "auto" : "smooth" })
          }
        />
      )}
    </>
  );
}
