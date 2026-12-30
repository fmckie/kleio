import { estimateTokens } from "../core/compaction/token-estimator.js";
import { isError, MAX_BYTES, withoutColour } from "./truncate.js";

/**
 * Content-aware tool-output compression.
 *
 * Today's tool path shrinks oversized output with blunt head/tail line cuts
 * (`truncate.ts`). That throws away whichever half the model didn't get — a
 * stack trace buried in the middle of a 10k-line log, the one failing assertion
 * between thousands of passing ones, the shape of a giant JSON array.
 *
 * `compressOutput` keeps the *signal* instead of a positional slice:
 *  - logs: collapse repeated runs, keep every error/warn line + local context,
 *    keep head and tail, drop only the boring middle.
 *  - JSON: keep array shape + a sample, replace the long tail with a count.
 *  - text: middle-out (head + tail) so the command/context AND the result survive.
 *
 * It is lossy by design but information-preserving: the goal is fewer tokens
 * with the same understanding. Pair with an overflow file for full reversibility.
 */

export interface CompressResult {
  content: string;
  /** Which strategy fired — for telemetry / benchmarking. */
  strategy: "json" | "log" | "text" | "none";
  originalTokens: number;
  compressedTokens: number;
}

export interface CompressOptions {
  /** Don't compress below this token count — small output isn't worth touching. */
  minTokens?: number;
  /** Lines of context to keep on each side of an important log line. */
  contextLines?: number;
  /** Head/tail lines always retained. */
  headLines?: number;
  tailLines?: number;
  /** Max elements kept per JSON array before summarising the rest. */
  jsonArraySample?: number;
}

const DEFAULTS = {
  minTokens: 400,
  contextLines: 2,
  headLines: 8,
  tailLines: 8,
  jsonArraySample: 5,
} satisfies Required<CompressOptions>;

/** Lines that must never be dropped from a log. */
const IMPORTANT =
  /\b(error|fatal|panic|exception|traceback|fail(?:ed|ure)?|warn(?:ing)?|assert|fault|denied|refused|timeout|unhandled|rejected)\b|^\s*at\s+|Error:|Caused by:/i;

/** Failures shown only by a symbol (which `\b` never matches beside), a location or a total. */
const FAILURE_MARK = /^\s*(?:[✗✘✖❌]|×\s|❯ \S+:\d+:\d+)|\b[1-9]\d* (?:failing|failures|errors)\b/;

/** Shaped like a failure, not just a line that mentions one. */
function isFailure(line: string): boolean {
  return FAILURE_MARK.test(withoutColour(line)) || isError(line);
}

function isDiagnostic(line: string): boolean {
  return IMPORTANT.test(withoutColour(line)) || isFailure(line);
}

/** One line of compressed output and how many original lines it stands for. */
interface OutputLine {
  text: string;
  source: number;
  /** An omission marker rather than output. */
  gap?: boolean;
}

function joinLines(lines: readonly OutputLine[]): string {
  return lines.map((line) => line.text).join("\n");
}

function verbatim(text: string): OutputLine[] {
  return text.split("\n").map((line) => ({ text: line, source: 1 }));
}

function tokens(text: string): number {
  return estimateTokens(text);
}

function result(
  content: string,
  strategy: CompressResult["strategy"],
  original: string,
): CompressResult {
  return {
    content,
    strategy,
    originalTokens: tokens(original),
    compressedTokens: tokens(content),
  };
}

/**
 * Compress a tool output string, auto-detecting its content type.
 */
export function compressOutput(raw: string, opts: CompressOptions = {}): CompressResult {
  const { lines, strategy } = compressLines(raw, { ...DEFAULTS, ...opts });
  return result(joinLines(lines), strategy, raw);
}

function compressLines(
  raw: string,
  o: Required<CompressOptions>,
): { lines: OutputLine[]; strategy: CompressResult["strategy"] } {
  if (tokens(raw) < o.minTokens) return { lines: verbatim(raw), strategy: "none" };

  const trimmed = raw.trim();
  if (trimmed.length > 1 && (trimmed[0] === "{" || trimmed[0] === "[")) {
    const json = tryCompressJson(trimmed, o);
    if (json !== null) return { lines: verbatim(json), strategy: "json" };
  }

  const lines = raw.split("\n");
  // Treat as a log when it's many lines OR a head/tail cut would drop a diagnostic.
  const middle = lines.slice(o.headLines, Math.max(o.headLines, lines.length - o.tailLines));
  if (
    middle.some(isDiagnostic) ||
    (middle.length > 10 && (lines.length > 200 || lines.some(isDiagnostic)))
  ) {
    return { lines: compressLog(lines, o), strategy: "log" };
  }

  return { lines: compressText(lines, o), strategy: "text" };
}

/* ----------------------------------------------------------------------- */
/* Log: keep error lines + context, collapse repeats, drop the boring middle */
/* ----------------------------------------------------------------------- */

function compressLog(lines: string[], o: Required<CompressOptions>): OutputLine[] {
  // 1. Collapse consecutive identical / near-identical runs into one entry.
  //    `exact` tracks whether every line in the run was byte-identical, so the
  //    emitted marker can be honest: "(×N)" only when truly identical, otherwise
  //    "(×N similar)" so the model never assumes the shown text (e.g. a single
  //    timestamp) was repeated verbatim across the whole run.
  const collapsed: { text: string; count: number; idx: number; exact: boolean }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const prev = collapsed[collapsed.length - 1];
    if (prev && normalize(prev.text) === normalize(lines[i])) {
      prev.count++;
      if (lines[i] !== prev.text) prev.exact = false;
    } else {
      collapsed.push({ text: lines[i], count: 1, idx: i, exact: true });
    }
  }

  // 2. Mark which collapsed entries to keep: head, tail, important + context.
  const keep = new Set<number>();
  for (let i = 0; i < Math.min(o.headLines, collapsed.length); i++) keep.add(i);
  for (let i = Math.max(0, collapsed.length - o.tailLines); i < collapsed.length; i++) keep.add(i);
  for (let i = 0; i < collapsed.length; i++) {
    if (isDiagnostic(collapsed[i].text)) {
      for (let j = i - o.contextLines; j <= i + o.contextLines; j++) {
        if (j >= 0 && j < collapsed.length) keep.add(j);
      }
    }
  }

  // 3. Emit, replacing dropped gaps with a single omission marker.
  const out: OutputLine[] = [];
  let droppedLines = 0;
  let gapStart = -1;
  const flushGap = () => {
    if (droppedLines > 0) {
      out.push({
        text: `… ${droppedLines} line${droppedLines === 1 ? "" : "s"} omitted …`,
        source: droppedLines,
        gap: true,
      });
      droppedLines = 0;
      gapStart = -1;
    }
  };
  for (let i = 0; i < collapsed.length; i++) {
    if (keep.has(i)) {
      flushGap();
      const e = collapsed[i];
      const repeats = e.count > 1 ? `  (×${e.count}${e.exact ? "" : " similar"})` : "";
      out.push({ text: e.text + repeats, source: e.count });
    } else {
      if (gapStart === -1) gapStart = i;
      droppedLines += collapsed[i].count;
    }
  }
  flushGap();
  return out;
}

/**
 * Strip only *volatile noise* (timestamps, hex addresses, colour) so lines that differ
 * solely by a leading timestamp collapse as repeats. Deliberately does NOT nuke
 * arbitrary integers: when the number IS the content (`line 5998` vs `line 5999`,
 * a port, an id), the lines must stay distinct so the tail isn't flattened into
 * a single "(×N)" and genuinely different output isn't reported as repetition.
 */
function normalize(line: string): string {
  return withoutColour(line)
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, "<ts>")
    .replace(/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, "<ts>")
    .replace(/0x[0-9a-f]+/gi, "<addr>")
    .trim();
}

/* ----------------------------------------------------------------------- */
/* JSON: keep shape + a sample of long arrays, summarise the rest            */
/* ----------------------------------------------------------------------- */

function tryCompressJson(text: string, o: Required<CompressOptions>): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const shrunk = shrinkJson(parsed, o);
  return JSON.stringify(shrunk, null, 2);
}

function shrinkJson(value: unknown, o: Required<CompressOptions>): unknown {
  if (Array.isArray(value)) {
    if (value.length <= o.jsonArraySample) return value.map((v) => shrinkJson(v, o));
    const sample = value.slice(0, o.jsonArraySample).map((v) => shrinkJson(v, o));
    sample.push(`… ${value.length - o.jsonArraySample} more of ${value.length} items omitted …`);
    return sample;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = shrinkJson(v, o);
    return out;
  }
  return value;
}

/* ----------------------------------------------------------------------- */
/* Text: middle-out so both the command/context and the result survive       */
/* ----------------------------------------------------------------------- */

function compressText(lines: string[], o: Required<CompressOptions>): OutputLine[] {
  const budget = o.headLines + o.tailLines;
  const all = lines.map((text) => ({ text, source: 1 }));
  if (lines.length <= budget) return all;
  const dropped = lines.length - budget;
  return [
    ...all.slice(0, o.headLines),
    { text: `… ${dropped} lines omitted …`, source: dropped, gap: true },
    ...all.slice(lines.length - o.tailLines),
  ];
}

/* ----------------------------------------------------------------------- */
/* Tool-output integration seam                                              */
/* ----------------------------------------------------------------------- */

/** Longer lines are minified bundles, base64, or data dumps — never readable as-is. */
const LONG_LINE_CHARS = 2_000;

function clipLongLine(line: string): string {
  if (line.length <= LONG_LINE_CHARS) return line;
  // Surrogate-safe: never cut an emoji in half.
  const last = line.charCodeAt(LONG_LINE_CHARS - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? LONG_LINE_CHARS - 1 : LONG_LINE_CHARS;
  return `${line.slice(0, end)}… [${line.length - end} more chars on this line]`;
}

/** Closing lines that carry the command's own verdict. */
const SUMMARY_LINES = 8;
/** Lines kept after the first failure, so its stack trace or diff stays with it. */
const FIRST_FAILURE_CONTEXT = 12;
/** Most the summary, or the context of one early failure, may take from the other failures. */
const SECTION_MAX_BYTES = MAX_BYTES / 4;

function capMarker(dropped: number, leading: boolean): string {
  return `… ${dropped} ${leading ? "earlier " : ""}line${dropped === 1 ? "" : "s"} omitted (byte cap) …`;
}

/**
 * Hold compressed output to the byte cap, markers included. Space goes to the
 * first failure, the closing summary, then the other failures (distinct ones
 * before repeats); what is left extends the tail. Order never changes.
 */
function capBytes(lines: readonly OutputLine[]): string {
  const full = joinLines(lines);
  if (Buffer.byteLength(full, "utf-8") <= MAX_BYTES) return full;

  const last = lines.length - 1;
  const total = lines.reduce((sum, line) => sum + line.source, 0);
  // Every marker is budgeted at the widest it can be, so the total can only shrink.
  const markerBytes = Buffer.byteLength(capMarker(total, true), "utf-8") + 1;
  const kept = lines.map(() => false);
  let used = markerBytes - 1;

  const keep = (i: number, limit = MAX_BYTES): boolean => {
    if (kept[i]) return true;
    if (i < 0 || i > last || lines[i]!.gap) return false;
    const gapsAround = Number(i > 0 && !kept[i - 1]) + Number(i < last && !kept[i + 1]);
    const cost = Buffer.byteLength(lines[i]!.text, "utf-8") + 1 + (gapsAround - 1) * markerBytes;
    if (used + cost > limit) return false;
    kept[i] = true;
    used += cost;
    return true;
  };
  const keepRun = (from: number, step: 1 | -1, count: number, limit?: number): void => {
    for (let n = 0; n < count && keep(from + n * step, limit); n++);
  };
  const keepContext = (i: number, after: number, limit?: number): void => {
    keepRun(i - 1, -1, DEFAULTS.contextLines, limit);
    keepRun(i + 1, 1, after, limit);
  };

  const indexes = lines.map((_, i) => i).filter((i) => !lines[i]!.gap);
  const diagnostics = indexes.filter((i) => isDiagnostic(lines[i]!.text));
  const failures = diagnostics.filter((i) => isFailure(lines[i]!.text));
  const seen = new Set<string>();
  const distinct: number[] = [];
  const repeats: number[] = [];
  for (const i of failures) {
    const shape = normalize(lines[i]!.text).replace(/\d+/g, "#");
    (seen.has(shape) ? repeats : distinct).push(i);
    seen.add(shape);
  }

  // The first diagnostic counts too: the original error may not look like a known failure.
  const origins = [failures[0], diagnostics[0]].filter((i) => i !== undefined);
  for (const i of origins) keep(i);
  keepRun(last, -1, SUMMARY_LINES, used + SECTION_MAX_BYTES);
  for (const i of origins) keepContext(i, FIRST_FAILURE_CONTEXT, used + SECTION_MAX_BYTES);
  for (const i of distinct) keep(i);
  // Line and context together, so repeats form one block instead of a marker per line.
  for (const i of [...distinct, ...repeats]) if (keep(i)) keepContext(i, DEFAULTS.contextLines);
  for (const i of diagnostics) keep(i);
  for (const i of indexes.reverse()) if (!keep(i)) break;

  const out: string[] = [];
  for (let i = 0; i <= last;) {
    if (kept[i]) {
      out.push(lines[i++]!.text);
      continue;
    }
    const start = i;
    let dropped = 0;
    while (i <= last && !kept[i]) dropped += lines[i++]!.source;
    const untouched = i - start === 1 && lines[start]!.gap;
    out.push(untouched ? lines[start]!.text : capMarker(dropped, start === 0));
  }
  return out.join("\n");
}

export interface ToolOutputCompression {
  content: string;
  /** Human/agent-facing summary of what was kept, for the truncation notice. */
  notice: string;
  strategy: CompressResult["strategy"];
}

/**
 * Compress output that a tool was ALREADY going to truncate.
 *
 * This is the only sanctioned live integration point. It is invoked solely on
 * the over-limit branch of a tool (bash / task_output) — where today's
 * alternative is a blind tail slice that discards the head and any mid-stream
 * error. It keeps generous head/tail (tool output is tail-oriented) plus every
 * error line and collapses repeats. The caller still writes the full original
 * to an overflow file, so this stays fully reversible.
 */
export function compressToolOutput(raw: string): ToolOutputCompression {
  const { lines, strategy } = compressLines(raw, {
    ...DEFAULTS,
    headLines: 12,
    tailLines: 30,
    minTokens: 0,
  });
  // Compression is line-based, so a few huge lines survive it intact: one
  // `rg` that hit minified bundles kept 42 lines totalling 245 KB — 135k
  // input tokens in a single result, ~50× a normal trial (bench/h2h/arena
  // opt-arena-full, gg-before explore r3). The caller only gets here because
  // the output was over the byte cap, so hold the compressed text to it too:
  // clip pathological lines, then spend the cap on failures before the tail.
  const content = capBytes(lines.map((line) => ({ ...line, text: clipLongLine(line.text) })));
  const saved = tokens(raw) - tokens(content);
  const notice =
    strategy === "none"
      ? ""
      : `Compressed (${strategy}): kept errors + head/tail, collapsed repeats — ~${saved} fewer tokens.`;
  return { content, notice, strategy };
}
