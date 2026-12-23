// The Chat, Code, Motion and Goals lists are also shown beside the work. Inside here
// they draw themselves small (SideRoom.tsx) and leave out their greetings.

import { createContext, useContext } from "react";
import type { WelcomeSection } from "../../../welcomeSeen";

export interface Aside {
  /** Where the section's "new" button goes: it stays put while the sections change. */
  readonly slot: HTMLElement | null;
  /** Goes up when what is listed may have changed: a finished run, another session. */
  readonly stamp: number;
  /** The section of the work beside it, and what that is called until it is saved. */
  readonly here: WelcomeSection;
  readonly title: string;
  /** How the open session is doing. */
  readonly live: "working" | "you" | null;
  readonly seeAll: (section: WelcomeSection) => void;
}

export const AsideContext = createContext<Aside | null>(null);
export const useAside = (): Aside | null => useContext(AsideContext);
