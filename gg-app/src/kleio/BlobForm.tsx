// What a specialist's form is made of, wherever it is drawn (refined/cast/JobForm.tsx):
// its limits, the example jobs, where a model runs, and what the form is given.

import type { Blob, BlobSaved, KleioModel } from "./kleioApi";

export const NAME_MAX = 40;
export const JOB_MAX = 8000;
/** Only count characters once the job is long enough for the limit to matter. */
export const JOB_COUNT_FROM = 6000;

/** Starting points for a first job; clicking one fills the Job box. */
export const JOB_EXAMPLES: readonly { label: string; job: string }[] = [
  {
    label: "Morning news",
    job: "Every weekday at 7:30, send me the three most important news stories in two lines each.",
  },
  {
    label: "Weekly meal plan",
    job: "Every Sunday at 5pm, plan three dinners for the week from what's in season, with a shopping list.",
  },
  {
    label: "Research on request",
    job: "When I ask, research a topic properly and reply with a short summary and the sources you used.",
  },
];

/** Where a model runs, short enough for one line. Tinfoil is a confidential-compute
 *  cloud, not the user's own hardware; Ollama runs on the Mac mini itself. */
export function whereItRunsShort(m: KleioModel): string {
  if (!m.private) return "cloud";
  if (/tinfoil/i.test(m.label)) return "private, in Tinfoil’s sealed cloud";
  return "private, runs on your host";
}

export interface BlobFormProps {
  /** Absent = create. */
  blob?: Blob;
  /** The other agents: a new one gets a look unlike theirs. */
  others?: readonly Blob[];
  onSaved: (saved: BlobSaved) => void;
  onCancel: () => void;
}
