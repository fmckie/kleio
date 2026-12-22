// Small Greek emblems, one to a project, drawn at the weight of the icons beside them.

import { emblemFor, type EmblemName } from "./emblems";
import "./refined.css";

const DRAWN: Readonly<Record<EmblemName, React.ReactNode>> = {
  dawn: (
    <>
      <path d="M3 18h18M7 21.5h10M7.5 18a4.5 4.5 0 0 1 9 0M12 10.5V8M8.25 11.5 7 9.35M15.75 11.5 17 9.35M5.5 14.25 3.3 13M18.5 14.25 20.7 13" />
    </>
  ),
  trident: (
    <>
      <path d="M12 21.5V3.5M10.3 5.5 12 3.3l1.7 2.2M5.5 5v4.5a6.5 6.5 0 0 0 13 0V5M3.9 6.8 5.5 4.7l1.6 2.1M16.9 6.8l1.6-2.1 1.6 2.1M9.5 19h5" />
    </>
  ),
  lyre: (
    <>
      <path d="M8.5 21h7M12 17.5V21M9 17.5h6M9 17.5C4.3 15 4 9.5 7.3 7.7 8.9 6.8 8.5 4.3 6.5 4M15 17.5c4.7-2.5 5-8 1.7-9.8C15.1 6.8 15.5 4.3 17.5 4M7.3 7.7h9.4M10.4 7.7v9.8M13.6 7.7v9.8" />
    </>
  ),
  laurel: (
    <>
      <path
        strokeWidth="1.1"
        d="M12 19c-4.2-.4-6.8-3.6-6.6-7.8.1-2 .8-3.7 1.9-5M12 19c4.2-.4 6.8-3.6 6.6-7.8-.1-2-.8-3.7-1.9-5"
      />
      <ellipse
        cx="8.0"
        cy="19.1"
        rx="1.15"
        ry="2.5"
        transform="rotate(162 8.0 19.1)"
        fill="currentColor"
        stroke="none"
      />
      <ellipse
        cx="4.7"
        cy="16.1"
        rx="1.15"
        ry="2.5"
        transform="rotate(190 4.7 16.1)"
        fill="currentColor"
        stroke="none"
      />
      <ellipse
        cx="3.4"
        cy="11.8"
        rx="1.15"
        ry="2.5"
        transform="rotate(218 3.4 11.8)"
        fill="currentColor"
        stroke="none"
      />
      <ellipse
        cx="4.4"
        cy="7.5"
        rx="1.15"
        ry="2.5"
        transform="rotate(242 4.4 7.5)"
        fill="currentColor"
        stroke="none"
      />
      <ellipse
        cx="6.9"
        cy="4.5"
        rx="1.15"
        ry="2.5"
        transform="rotate(242 6.9 4.5)"
        fill="currentColor"
        stroke="none"
      />
      <ellipse
        cx="16.0"
        cy="19.1"
        rx="1.15"
        ry="2.5"
        transform="rotate(-162 16.0 19.1)"
        fill="currentColor"
        stroke="none"
      />
      <ellipse
        cx="19.3"
        cy="16.1"
        rx="1.15"
        ry="2.5"
        transform="rotate(-190 19.3 16.1)"
        fill="currentColor"
        stroke="none"
      />
      <ellipse
        cx="20.6"
        cy="11.8"
        rx="1.15"
        ry="2.5"
        transform="rotate(-218 20.6 11.8)"
        fill="currentColor"
        stroke="none"
      />
      <ellipse
        cx="19.6"
        cy="7.5"
        rx="1.15"
        ry="2.5"
        transform="rotate(-242 19.6 7.5)"
        fill="currentColor"
        stroke="none"
      />
      <ellipse
        cx="17.1"
        cy="4.5"
        rx="1.15"
        ry="2.5"
        transform="rotate(-242 17.1 4.5)"
        fill="currentColor"
        stroke="none"
      />
    </>
  ),
};

/** The emblem of the project at `path`. The project's name is beside it, so it says nothing itself. */
export function Emblem({ path, size = 22 }: { path: string; size?: number }): React.ReactElement {
  return (
    <svg
      className="rf-emblem"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {DRAWN[emblemFor(path)]}
    </svg>
  );
}
