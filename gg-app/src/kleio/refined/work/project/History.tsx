// The last few things committed on this branch, on a thin line.

import { useNow, whenWords } from "../../rows";
import type { Changes } from "./git";
import { Sub } from "./view";

export function History({ changes }: { changes: Changes }): React.ReactElement | null {
  const now = useNow();
  if (!changes.commits.length) return null;
  return (
    <>
      <Sub>{changes.branch ? `Lately on ${changes.branch}` : "Lately"}</Sub>
      <ol className="rf-rail">
        {changes.commits.map((commit) => (
          <li key={commit.hash}>
            <span>{commit.subject}</span>
            <span className="rf-when">{whenWords({ at: commit.at, ago: "" }, now, true)}</span>
          </li>
        ))}
      </ol>
    </>
  );
}
