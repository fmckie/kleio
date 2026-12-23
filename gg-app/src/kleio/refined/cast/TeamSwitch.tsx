// Specialists or Groups: the switch at the top of both lists.

import { isPhone } from "../../../platform";
import { Segmented } from "../Segmented";
import "./team.css";

type Side = "specialists" | "groups";

export function TeamSwitch({
  value,
  onSwitch,
  noGroups = false,
}: {
  value: Side;
  onSwitch: () => void;
  /** Nobody to put in a group yet. */
  noGroups?: boolean;
}): React.ReactElement {
  return (
    <Segmented<Side>
      className="rf-team-switch"
      label="Show"
      look={isPhone() ? "line" : "pill"}
      value={value}
      options={[
        { value: "specialists", label: "Specialists" },
        {
          value: "groups",
          label: "Groups",
          ...(noGroups ? { disabled: true, name: "Groups. Create a specialist first" } : {}),
        },
      ]}
      onChange={onSwitch}
    />
  );
}
