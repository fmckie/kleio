// What Kleio remembers, in the side: the Brain window's own parts in the side's look.

import { BrainPanel, type BrainParts } from "../../../../MemoryModal";
import { ViewTitle } from "./view";
import "./kept-views.css";

function howMany({ tab, count }: BrainParts): string | null {
  if (count === null) return null;
  if (tab === "memories") return `${count} ${count === 1 ? "memory" : "memories"}`;
  return `${count} ${count === 1 ? "instruction" : "instructions"}`;
}

export function MemoryView(): React.ReactElement {
  return (
    <BrainPanel look="side">
      {(parts) => (
        <>
          <ViewTitle title="What I remember" under={howMany(parts)} />
          {parts.tabs}
          {parts.body}
        </>
      )}
    </BrainPanel>
  );
}
