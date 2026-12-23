// Your own notes on this project. Nothing here is sent anywhere.

import { ViewTitle } from "./view";
import "./kept-views.css";

export function NotesView({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}): React.ReactElement {
  return (
    <div className="rf-notes">
      <ViewTitle title="Your notes" />
      <textarea
        className="rf-notes-pad"
        aria-label="Your notes"
        value={value}
        spellCheck={true}
        onChange={(event) => onChange(event.target.value)}
      />
      <p className="rf-view-note">They stay on this device and save as you type.</p>
    </div>
  );
}
