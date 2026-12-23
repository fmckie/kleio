import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { Message } from "@kleio/ai";
import { withFileLock } from "@kleio/core";
import { atomicWrite } from "../core/session-storage.js";
import { KLEIO_PLACES, type KleioPlace } from "./kleio-guide.js";

/** Offers left untaken before Kleio stops making them. */
export const OFFERS_BEFORE_STOPPING = 3;

/** For each place: that they use it, or how often it was offered and left. */
type Habits = Partial<Record<KleioPlace, "used" | number>>;

export interface HabitSummary {
  uses: KleioPlace[];
  passed: KleioPlace[];
}

/** What a run's replies show: buttons offered, and connected apps acted in. */
export function habitsIn(replies: readonly Message[]): {
  used: KleioPlace[];
  offered: KleioPlace[];
} {
  const offered = new Set<KleioPlace>();
  let apps = false;
  for (const { role, content } of replies) {
    if (role !== "assistant") continue;
    for (const part of typeof content === "string"
      ? [{ type: "text" as const, text: content }]
      : content) {
      if (part.type === "text") {
        for (const [, place] of part.text.matchAll(/\]\(#kleio-([a-z]+)/g)) {
          const known = KLEIO_PLACES.find((one) => one === place);
          if (known) offered.add(known);
        }
      } else if (part.type === "tool_call") {
        // Searching Composio's catalogue isn't using an app.
        apps ||= part.name.startsWith("mcp__composio__") && !part.name.includes("SEARCH");
      }
    }
  }
  return { used: apps ? ["apps"] : [], offered: [...offered] };
}

/** Which parts of Kleio someone has taken up. Names and counts only, never what they did there. */
export class HabitStore {
  constructor(private readonly file: string) {}

  private read(): Habits {
    try {
      const saved = JSON.parse(fsSync.readFileSync(this.file, "utf8")) as Record<string, unknown>;
      const habits: Habits = {};
      for (const place of KLEIO_PLACES) {
        const value = saved[place];
        if (value === "used" || (Number.isInteger(value) && (value as number) > 0))
          habits[place] = value as "used" | number;
      }
      return habits;
    } catch {
      return {};
    }
  }

  async note(used: readonly KleioPlace[], offered: readonly KleioPlace[] = []): Promise<void> {
    const now = this.read();
    if ([...used, ...offered].every((place) => now[place] === "used")) return;
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await withFileLock(this.file, async () => {
      const habits = this.read();
      for (const place of offered) {
        const before = habits[place] ?? 0;
        if (before !== "used") habits[place] = Math.min(before + 1, OFFERS_BEFORE_STOPPING);
      }
      for (const place of used) habits[place] = "used";
      await atomicWrite(this.file, `${JSON.stringify(habits)}\n`);
    });
  }

  async clear(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await withFileLock(this.file, () => fs.rm(this.file, { force: true }));
  }

  summary(): HabitSummary {
    const habits = this.read();
    return {
      uses: KLEIO_PLACES.filter((place) => habits[place] === "used"),
      passed: KLEIO_PLACES.filter((place) => habits[place] === OFFERS_BEFORE_STOPPING),
    };
  }

  renderForPrompt(): string {
    const { uses, passed } = this.summary();
    const lines = [
      ...(uses.length ? [`Already uses: ${uses.join(", ")}.`] : []),
      ...(passed.length
        ? [`Offered and not taken up: ${passed.join(", ")}. Don't offer again unless they ask.`]
        : []),
    ];
    return lines.length ? `# Their Kleio\n${lines.join(" ")}` : "";
  }
}
