// What the update window says after an update (WhatsNewModal.tsx, kleio/welcome/WhatsNew.tsx).
// Newest first. Say what people will notice and nothing else: five short changes at most, each
// on one line of an iPhone (48 characters). Setup rules and warnings belong where they apply, not here. Upstream's
// CHANGELOG in changelog.ts stays as the upstream sync brings it; its versions are not Kleio's.

export interface KleioChange {
  readonly name: string;
  readonly text: string;
}

export interface KleioRelease {
  readonly version: string;
  readonly title: string;
  readonly body: string;
  readonly changes: readonly KleioChange[];
}

export const KLEIO_RELEASES: readonly KleioRelease[] = [
  {
    version: "2.4.1",
    title: "Ask Kleio what it can do",
    body: "Kleio knows its own features and picks what fits you. Pictures open wherever you are.",
    changes: [
      {
        name: "Answers that fit you",
        text: "Ask what Kleio can do. It starts with your work.",
      },
      {
        name: "Suggestions with a button",
        text: "One tap opens it, with your request written.",
      },
      {
        name: "Pictures open on every device",
        text: "Even ones saved outside the session's folder.",
      },
      {
        name: "Tap a picture you attached",
        text: "It opens in Kleio, before or after you send it.",
      },
      {
        name: "Code, Motion and Goals know you",
        text: "They start with a short profile from Brain.",
      },
    ],
  },
  {
    version: "2.4.0",
    title: "A new look for all of Kleio",
    body: "Every screen is redrawn. Everything you could do before is still here.",
    changes: [
      {
        name: "Claude Opus 5.6 and Sonnet 5.6",
        text: "The newest Claude models, in the model picker.",
      },
      {
        name: "Git, inside your session",
        text: "Review changes, switch branch and merge.",
      },
      {
        name: "Specialists from one sentence",
        text: "Say the job. Kleio suggests the rest.",
      },
      {
        name: "Tidier lists",
        text: "Rename and pin your chats and sessions.",
      },
      {
        name: "Half-written messages wait for you",
        text: "Each chat keeps what you were typing.",
      },
    ],
  },
  {
    version: "2.3.0",
    title: "Something big? Set a goal",
    body: "Give Kleio a long-running goal. It asks what it needs, then runs its own team of workers.",
    changes: [
      { name: "Goals", text: "Hand over something big, and a team works on it." },
      { name: "No more security warning", text: "Apple has checked Kleio, so it just opens." },
      { name: "Files open inside Kleio", text: "PDFs, Markdown, text, CSV files and pictures." },
      { name: "Safer pairing", text: "A new device waits until an admin allows it." },
      { name: "Guards on the agent", text: "It stops commands that would destroy your work." },
    ],
  },
];

export const isNewer = (version: string, than: string): boolean =>
  version.localeCompare(than, "en", { numeric: true }) > 0;

/**
 * What is new in `version` to someone who last ran `seen`, the release to lead with first.
 * Nothing when Kleio wrote no notes for `version`.
 */
export function releasesSince(
  seen: string,
  version: string,
  releases: readonly KleioRelease[] = KLEIO_RELEASES,
): readonly KleioRelease[] {
  if (!releases.some((release) => release.version === version)) return [];
  const fresh = releases.filter(
    (release) => isNewer(release.version, seen) && !isNewer(release.version, version),
  );
  // A patch's few fixes never bury the release they follow.
  const lead = fresh.find((release) => release.version.endsWith(".0")) ?? fresh[0];
  return lead ? [lead, ...fresh.filter((release) => release !== lead)] : [];
}
