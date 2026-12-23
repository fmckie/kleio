// What the pages of Groups share: a group's limits, how it works, its state in a
// list, and what its form is given.

import type { RowState } from "./AgentRow";
import type { Blob, Group } from "./kleioApi";
import { relTime } from "./relTime";
import { plural } from "./useGroupChat";

/** The host allows 1–8 agents in a group. */
export const MAX_MEMBERS = 8;
export const GROUP_NAME_MAX = 40;

/** How the host runs a group chat (see kleio-host groups.ts). */
export const HOW_IT_WORKS = [
  "Send a message and the specialist best placed for it starts; others join in as needed.",
  "@mention specialists to choose who replies, in the order you mention them.",
  "Specialists can @mention each other to hand over.",
  "To start a new conversation, open the menu under the group’s name. The old one stays on your host.",
];

/** The short state at the right of a group's row, and under it on the shelf. */
export function groupRowState(g: Group, now: number = Date.now()): RowState {
  if (g.typing.length > 0) return { text: "Replying…", tone: "live" };
  // Relative, like the Chats list ("2 h ago").
  if (g.lastMessage) return { text: relTime(g.lastMessage.at, now), tone: "plain" };
  return { text: plural(g.members.length, "member"), tone: "plain" };
}

export interface GroupFormProps {
  group?: Group;
  blobs: Blob[];
  /** The other groups' names: a suggested one is none of them. */
  taken?: readonly string[];
  onSaved: (g: Group) => void;
  onCancel: () => void;
  onDeleted: () => void;
}
