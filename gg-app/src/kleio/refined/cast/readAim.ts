// What a group's purpose says: which of your specialists it calls for, going by
// their own jobs, and what to call them. Only suggestions: what you set wins.

import type { Blob } from "../../kleioApi";
import { free, topicsOf, type Said } from "./readJob";

const NAMES: readonly (readonly [RegExp, string])[] = [
  [/\b(?:trips?|travel|flights?|offsite|holiday)\b/i, "Argonauts"],
  [/\b(?:party|birthday|dinners?|guests?)\b/i, "Symposium"],
  [/\b(?:money|budget|receipts?|bills?|sales|accounts?)\b/i, "Treasury"],
  [/\b(?:servers?|outages?|bugs?|uptime|shop)\b/i, "Sentinels"],
  [/\b(?:launch|write|poems?|posts?|blog|announce|newsletter)\b/i, "Muses"],
  [/\b(?:research|study|papers?|compare|learn)\b/i, "Academy"],
];
const CALLED_UP_TO = 4;
/** Long enough to say something about the work, in lower case. */
const WORD = /[\p{L}’']{5,}/gu;
const PLAIN = new Set(
  "about after again before being could every other should their there these thing things those today together using weekday weekdays where which while would write".split(
    " ",
  ),
);

export interface AimReading {
  /** The ids of those it calls for, the best fit first. */
  who: string[];
  name: string;
  said: Said[];
}

const stem = (word: string): string => word.toLowerCase().replace(/(?:’s|'s|s)$/, "");
const spot = (m: RegExpMatchArray): Said => [m.index ?? 0, (m.index ?? 0) + m[0].length];

function fits(aim: string, blob: Blob): Said[] {
  const topics = topicsOf(blob.job).flatMap((re) => [
    ...aim.matchAll(new RegExp(re.source, `${re.flags}g`)),
  ]);
  const job = new Set((`${blob.name} ${blob.job}`.match(WORD) ?? []).map(stem));
  const shared = [...aim.matchAll(WORD)].filter(
    (m) => !PLAIN.has(m[0].toLowerCase()) && job.has(stem(m[0])),
  );
  return [...new Map([...topics, ...shared].map((m) => [m.index, spot(m)])).values()];
}

export function readAim(aim: string, blobs: readonly Blob[], taken: readonly string[]): AimReading {
  const called = blobs
    .map((blob) => ({ id: blob.id, said: fits(aim, blob) }))
    .filter((c) => c.said.length > 0)
    .sort((a, b) => b.said.length - a.said.length)
    .slice(0, CALLED_UP_TO);
  return {
    who: called.map((c) => c.id),
    name: free(NAMES.find(([re]) => re.test(aim))?.[1] ?? "Council", taken),
    said: called.flatMap((c) => c.said).sort((a, b) => a[0] - b[0]),
  };
}
