// "3 things need you", over Home's plates on the iPhone. A press lists them.

import { ArrowRightIcon } from "@phosphor-icons/react";
import { BlobAvatar } from "../BlobAvatar";
import type { Need } from "./needs";
import { Popover } from "./Popover";

export function HomeNeeds({
  needs,
  onOpen,
}: {
  needs: readonly Need[];
  onOpen: (need: Need) => void;
}): React.ReactElement | null {
  const [first] = needs;
  if (!first) return null;
  const faces = needs.flatMap((need) => (need.look ? [{ key: need.key, look: need.look }] : []));
  return (
    <Popover
      label="Waiting for you"
      trigger={(props) => (
        <button type="button" className="rf-needs" {...props}>
          {faces.length > 0 && (
            <span className="rf-needs-faces" aria-hidden="true">
              {faces.slice(0, 3).map(({ key, look }) => (
                <BlobAvatar key={key} look={look} size={28} />
              ))}
            </span>
          )}
          <span>
            {needs.length === 1 ? `${first.name} needs you` : `${needs.length} things need you`}
          </span>
          <ArrowRightIcon size={16} aria-hidden="true" />
        </button>
      )}
    >
      {(close) => (
        <ul className="rf-needs-list">
          {needs.map((need) => (
            <li key={need.key}>
              <button
                type="button"
                onClick={() => {
                  close();
                  onOpen(need);
                }}
              >
                {need.look && <BlobAvatar look={need.look} size={34} />}
                <span>
                  <strong>{need.name}</strong>
                  <span>{need.why}</span>
                </span>
                <ArrowRightIcon size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}
