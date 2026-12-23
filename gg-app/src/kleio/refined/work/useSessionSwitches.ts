// The switches a Code session has: Autopilot, and TLDR where the host offers it.

import { useState, type Dispatch, type SetStateAction } from "react";
import { setAutopilot, setTldr, type AgentState } from "../../../agent";
import { toast } from "../../../toast";
import type { SessionSwitch } from "./bits";

export function useSessionSwitches({
  state,
  setState,
  busy,
  onAutopilot,
}: {
  state: AgentState | null;
  setState: Dispatch<SetStateAction<AgentState | null>>;
  /** Autopilot can only change between runs. */
  busy: boolean;
  onAutopilot: (on: boolean) => void;
}): SessionSwitch[] {
  const [saving, setSaving] = useState(false);
  const autopilot = state?.autopilot ?? false;
  const tldr = state?.tldr;
  const switches: SessionSwitch[] = [
    {
      name: "Autopilot",
      on: autopilot,
      disabled: busy,
      why: "Your Helper checks each piece of work, and Kleio carries on until it is right",
      flip: () => {
        setState((s) => (s ? { ...s, autopilot: !autopilot } : s));
        onAutopilot(!autopilot);
        void setAutopilot(!autopilot).then((now) => {
          if (now !== autopilot) return;
          setState((s) => (s ? { ...s, autopilot } : s));
          onAutopilot(autopilot);
          toast("Couldn't change Autopilot. Try again.", "error");
        });
      },
    },
  ];
  if (typeof tldr === "boolean")
    switches.push({
      name: "TLDR",
      on: tldr,
      disabled: saving,
      why: "Shorter replies in all Code sessions on this host",
      flip: () => {
        setSaving(true);
        void setTldr(!tldr)
          .then((next) => setState((s) => (s?.tldr === undefined ? s : { ...s, tldr: next })))
          .catch(() => toast("Couldn't save TLDR. Try again.", "error"))
          .finally(() => setSaving(false));
      },
    });
  return switches;
}
