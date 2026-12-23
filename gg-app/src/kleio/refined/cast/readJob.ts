// What a job's own words say about it: when to run, whether to keep quiet, which
// apps it wants, and a name and a look that suit it. A guess made while you type;
// apps it wants, and a name It only offers timings a schedule can hold.

import type { BlobLook } from "../../blobLook";
import type { ScheduleInput } from "../../kleioApi";

export type HeardWhen = Pick<ScheduleInput, "kind" | "everyMinutes" | "time" | "days" | "at">;
/** A stretch of the job's text, start to end. */
export type Said = readonly [start: number, end: number];

export interface JobTiming {
  when: HeardWhen | null;
  /** The words ask to keep watch but name no time, so the timing is ours. */
  guessed: boolean;
  /** Timing words this can't settle: the host reads them when the job is saved. */
  unsure: boolean;
  /** Something asked for that no schedule can hold. */
  limit: "monthly" | "too-often" | null;
  said: Said[];
}

export interface JobReading extends JobTiming {
  onlyWhenItMatters: boolean;
  apps: { slug: string; name: string }[];
  /** Null when the job is about nothing known. */
  name: string | null;
  look: BlobLook | null;
}

const MIN_MINUTES = 15;
const DAY_MINUTES = 1440;
const WATCH_MINUTES = 120;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const COUNTS: Record<string, number> = {
  ...{ other: 2, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10, twelve: 12 },
  ...{ fifteen: 15, twenty: 20, thirty: 30, "half an": 0.5 },
};

const DAY_WORD = "(?:sun|mon|tues|wednes|thurs|fri|satur)day";
const PART = "(?:morning|lunchtime|afternoon|evening|night)";
const EVERY = "(?:every|each)";
const OFTEN = new RegExp(
  `\\b${EVERY} (?:(\\d+|two|three|four|five|six|eight|ten|twelve|fifteen|twenty|thirty|other|half an) )?(min(?:ute)?s?|hours?)\\b|\\bhourly\\b`,
  "i",
);
const MONTHLY =
  /\b(?:(?:on )?the )?(?:first|last|\d{1,2}(?:st|nd|rd|th))(?: \w+)? of (?:the|each|every) month\b|\b(?:every|each) month\b|\bmonthly\b/i;
const WEEKDAYS = new RegExp(
  `\\b${EVERY} (?:weekday|working day)(?: ${PART})?\\b|\\b(?:on )?weekdays\\b`,
  "i",
);
const WEEKENDS = new RegExp(`\\b${EVERY} weekend\\b|\\b(?:at|on) (?:the )?weekends?\\b`, "i");
const NAMED_DAYS = new RegExp(
  `\\b${EVERY} ${DAY_WORD}(?:(?:, | and |, and )(?:${EVERY} )?${DAY_WORD})*(?: ${PART})?\\b|\\b(?:on )?${DAY_WORD}s(?:(?:, | and |, and )${DAY_WORD}s)*(?: ${PART})?\\b`,
  "i",
);
const WEEKLY = /\b(?:every|each) week\b|\bonce a week\b|\bweekly\b/i;
const DAILY = new RegExp(`\\b${EVERY} (?:day|${PART})\\b|\\bdaily\\b|\\bnightly\\b`, "i");
const ONCE = new RegExp(`\\btomorrow(?: ${PART})?\\b|\\btonight\\b|\\blater today\\b`, "i");
const WATCH = /\b(?:watch|monitor|keep an eye on)\b/i;
const CLOCK =
  /\b(?:at|by|around) (?:(\d{1,2})(?:[:.](\d{2}))?(?!\d|[:.]\d|%)\s?(am|pm)?|(noon|midday|midnight))\b/i;
/** Timing in words this doesn't read. */
const TIMELY = new RegExp(
  `\\b${EVERY} (?:\\w+ ){0,2}(?:min(?:ute)?s?|hours?|days?|weeks?|months?|years?|${DAY_WORD})\\b|\\b(?:twice|three times|\\d+ times) a (?:day|week)\\b|\\b(?:in|for) (?:\\d+|an?|two|three) (?:min(?:ute)?s?|hours?|days?|weeks?)\\b|\\b(?:next|this|on) ${DAY_WORD}\\b|\\b(?:fortnightly|quarterly|yearly|annually)\\b`,
  "i",
);

const two = (n: number): string => String(n).padStart(2, "0");

function partHour(text: string): string {
  if (/\blunchtime\b/i.test(text)) return "12:00";
  if (/\bafternoon\b/i.test(text)) return "14:00";
  if (/\bevening\b/i.test(text)) return "18:00";
  if (/\b(?:night|nightly|tonight)\b/i.test(text)) return "21:00";
  return "08:00";
}

/** "at 7:30pm" as "19:30", or null when it isn't a time of day. */
function clockOf(m: RegExpExecArray, words: string): string | null {
  if (m[4]) return /midnight/i.test(m[4]) ? "00:00" : "12:00";
  let hour = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  if (hour > 23 || minutes > 59) return null;
  const half = m[3]?.toLowerCase();
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "pm" ? 12 : 0);
  } else if (hour > 0 && hour < 12 && /\b(?:afternoon|evening|night|tonight)\b/i.test(words)) {
    hour += 12;
  }
  return `${two(hour)}:${two(minutes)}`;
}

/** When a job says it should run, and which of its words said so. */
export function readWhen(text: string, now: Date = new Date()): JobTiming {
  const said: Said[] = [];
  const none = { when: null, guessed: false, unsure: false, limit: null, said };
  // Each find is blanked out, so what is left can be searched for more timing.
  let rest = text;
  const find = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(rest);
    if (m) {
      said.push([m.index, m.index + m[0].length]);
      rest = rest.slice(0, m.index) + "#".repeat(m[0].length) + rest.slice(m.index + m[0].length);
    }
    return m;
  };

  let m = find(OFTEN);
  if (m) {
    const count = Number(m[1]) || COUNTS[m[1]?.toLowerCase() ?? ""] || 1;
    const asked = count * (/^min/i.test(m[2] ?? "") ? 1 : 60);
    if (asked > DAY_MINUTES) return { ...none, unsure: true };
    return {
      ...none,
      when: { kind: "interval", everyMinutes: Math.max(MIN_MINUTES, asked) },
      unsure: moreTiming(rest),
      limit: asked < MIN_MINUTES ? "too-often" : null,
    };
  }
  if (find(MONTHLY)) return { ...none, limit: "monthly" };

  let days: number[] | null = null;
  let kind: "daily" | "weekly" | "once" = "weekly";
  if ((m = find(WEEKDAYS))) days = [1, 2, 3, 4, 5];
  else if ((m = find(WEEKENDS))) days = [0, 6];
  else if ((m = find(NAMED_DAYS))) {
    const words = m[0].toLowerCase();
    days = DAYS.flatMap((d, i) => (new RegExp(`\\b${d}[a-z]*day`).test(words) ? [i] : []));
  } else if ((m = find(WEEKLY))) days = [1];
  else if ((m = find(DAILY))) kind = "daily";
  else if ((m = find(ONCE))) kind = "once";
  if (!m) {
    if (TIMELY.test(text)) return { ...none, unsure: true };
    // A time alone ("at 9") could be once or every day: the host decides.
    if (CLOCK.test(text) && /\b(?:at|by) \d{1,2}(?:[:.]\d{2}|\s?[ap]m)\b/i.test(text))
      return { ...none, unsure: true };
    if (find(WATCH))
      return {
        ...none,
        when: { kind: "interval", everyMinutes: WATCH_MINUTES },
        guessed: true,
      };
    return none;
  }

  const words = m[0];
  let time = partHour(words);
  const c = CLOCK.exec(rest);
  const clock = c && clockOf(c, words);
  if (clock) {
    find(CLOCK);
    time = clock;
  }
  said.sort((a, b) => a[0] - b[0]);
  const unsure = moreTiming(rest);
  if (kind === "daily") return { ...none, when: { kind, time }, unsure };
  if (kind === "weekly") return { ...none, when: { kind, days: days ?? [1], time }, unsure };
  const at = new Date(now);
  if (/tomorrow/i.test(words)) at.setDate(at.getDate() + 1);
  // "Later today" names no hour of its own.
  if (/later/i.test(words) && !clock) return { ...none, unsure: true };
  const [h = 0, min = 0] = time.split(":").map(Number);
  at.setHours(h, min, 0, 0);
  if (at <= now) return { ...none, unsure: true };
  return { ...none, when: { kind, at: at.toISOString() }, unsure };
}

const moreTiming = (rest: string): boolean =>
  [OFTEN, MONTHLY, WEEKDAYS, WEEKENDS, NAMED_DAYS, WEEKLY, DAILY, ONCE, CLOCK, TIMELY].some((re) =>
    re.test(rest),
  );

/** When a timing would first run, in this device's zone. */
export function firstRun(when: HeardWhen, now: Date = new Date()): Date | null {
  if (when.kind === "once") return when.at ? new Date(when.at) : null;
  if (when.kind === "interval") return new Date(now.getTime() + (when.everyMinutes ?? 60) * 60_000);
  const [h = 0, m = 0] = (when.time ?? "").split(":").map(Number);
  for (let n = 0; n <= 7; n++) {
    const d = new Date(now);
    d.setDate(d.getDate() + n);
    d.setHours(h, m, 0, 0);
    if (d > now && (when.kind === "daily" || when.days?.includes(d.getDay()))) return d;
  }
  return null;
}

const APPS: readonly (readonly [RegExp, string, string])[] = [
  [/\bgmail\b/i, "gmail", "Gmail"],
  [/\boutlook\b/i, "outlook", "Outlook"],
  [/\bgoogle calendar\b/i, "googlecalendar", "Google Calendar"],
  [/\bgoogle drive\b/i, "googledrive", "Google Drive"],
  [/\bgoogle docs?\b/i, "googledocs", "Google Docs"],
  [/\bgoogle sheets?\b/i, "googlesheets", "Google Sheets"],
  [/\bslack\b/i, "slack", "Slack"],
  [/\bNotion\b/, "notion", "Notion"],
  [/\bgithub\b/i, "github", "GitHub"],
  [/\bLinear\b/, "linear", "Linear"],
  [/\btodoist\b/i, "todoist", "Todoist"],
  [/\btrello\b/i, "trello", "Trello"],
];

const KIN: readonly (readonly [RegExp, string, BlobLook])[] = [
  [/\b(?:e-?mails?|gmail|inbox|repl(?:y|ies))\b/i, "Envoy", look("ghost", "calm", "sky")],
  [/\b(?:prices?|cheaper|deals?|bargains?)\b/i, "Haggler", look("pill", "curious", "lemon")],
  [/\b(?:customers?|reviews?|feedback|support)\b/i, "Listener", look("puff", "curious", "lilac")],
  [
    /\b(?:learn|practi[sc]e|study|teach|spanish|french|german|italian|greek)\b/i,
    "Tutor",
    look("mochi", "happy", "mint"),
  ],
  [
    /\b(?:invoices?|bills?|expenses?|budget|money|tax)\b/i,
    "Treasurer",
    look("cube", "happy", "mint"),
  ],
  [/\b(?:news|headlines?|papers?|articles?)\b/i, "Crier", look("orb", "curious", "peach")],
  [
    /\b(?:dinners?|meals?|recipes?|cook(?:ing)?|shopping)\b/i,
    "Chef",
    look("mochi", "happy", "peach"),
  ],
  [/\b(?:flights?|trips?|travel|hotels?|trains?)\b/i, "Courier", look("pill", "focused", "sky")],
  [/\b(?:calendar|meetings?|diary|agenda)\b/i, "Herald", look("star", "calm", "lilac")],
  [/\b(?:run|gym|train(?:ing)?|sleep|health|weather)\b/i, "Trainer", look("pill", "happy", "rose")],
  [
    /\b(?:code|bugs?|deploys?|tests?|servers?|site|github|branch(?:es)?)\b/i,
    "Sentry",
    look("cube", "focused", "sky"),
  ],
  [/\b(?:write|draft|posts?|newsletter|blog|captions?)\b/i, "Poet", look("drop", "happy", "lilac")],
  [/\b(?:research|sources?|find out|look into)\b/i, "Scholar", look("orb", "focused", "mint")],
  [WATCH, "Lookout", look("drop", "focused", "lemon")],
];

function look(
  shape: BlobLook["shape"],
  face: BlobLook["face"],
  color: BlobLook["color"],
): BlobLook {
  return { shape, face, color };
}

/** What kinds of work a job is about. */
export const topicsOf = (job: string): RegExp[] =>
  KIN.flatMap(([re]) => (re !== WATCH && re.test(job) ? [re] : []));

/** `name`, or the first of "Envoy 2", "Envoy 3"… nobody has. */
export function free(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  let next = name;
  for (let n = 2; used.has(next.toLowerCase()); n++) next = `${name} ${n}`;
  return next;
}

/** Everything a job says about how it should be done. */
export function readJob(
  text: string,
  { now, taken = [] }: { now?: Date; taken?: readonly string[] } = {},
): JobReading {
  const timing = readWhen(text, now);
  const said = [...timing.said];
  const mark = (re: RegExp): boolean => {
    const m = re.exec(text);
    if (m) said.push([m.index, m.index + m[0].length]);
    return m !== null;
  };
  const apps = APPS.filter(([re]) => mark(re)).map(([, slug, name]) => ({ slug, name }));
  const onlyWhenItMatters = mark(/\b(?:only (?:if|when)(?! i ask)|if anything|unless)\b/i);
  const kin = KIN.find(([re]) => re.test(text));
  return {
    ...timing,
    said: said.sort((a, b) => a[0] - b[0]),
    onlyWhenItMatters,
    apps,
    name: kin ? free(kin[1], taken) : null,
    look: kin ? kin[2] : null,
  };
}
