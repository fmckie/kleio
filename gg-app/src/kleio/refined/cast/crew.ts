// What the specialists' pages can reach outside themselves. Null where there is nothing
// else to go to.

import { createContext, useContext } from "react";
import type { ActiveRemote } from "../../useKleioRemote";
import type { RoomNav } from "../Places";

export interface CrewWorld {
  readonly nav: RoomNav;
  /** A chat, project or goal was opened from the left side. */
  readonly onChosen: (cwd: string, draft?: string) => void;
  readonly remote: ActiveRemote | null;
  readonly onHost: () => void;
}

export const CrewContext = createContext<CrewWorld | null>(null);
export const useCrew = (): CrewWorld | null => useContext(CrewContext);
