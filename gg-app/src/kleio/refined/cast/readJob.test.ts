import { describe, expect, it } from "vitest";
import { scheduledPrompt } from "../../blobFormat";
import { firstRun, readJob, readWhen } from "./readJob";

/** A Wednesday, 10:00 here. */
const NOW = new Date(2026, 11, 23, 10, 0);
const when = (text: string): unknown => readWhen(text, NOW).when;

describe("when a job says to run", () => {
  it.each([
    [
      "Every weekday at 7:30, send the news",
      { kind: "weekly", days: [1, 2, 3, 4, 5], time: "07:30" },
    ],
    ["On weekdays read my mail", { kind: "weekly", days: [1, 2, 3, 4, 5], time: "08:00" }],
    ["Every weekend at noon, plan a walk", { kind: "weekly", days: [0, 6], time: "12:00" }],
    ["Every Sunday at 5pm, plan dinners", { kind: "weekly", days: [0], time: "17:00" }],
    ["Every Monday and Thursday evening, tidy up", { kind: "weekly", days: [1, 4], time: "18:00" }],
    ["On Tuesdays, check the bins", { kind: "weekly", days: [2], time: "08:00" }],
    ["A weekly review", { kind: "weekly", days: [1], time: "08:00" }],
    ["Every morning, tell me the weather", { kind: "daily", time: "08:00" }],
    ["Every evening at 7, sum up the day", { kind: "daily", time: "19:00" }],
    ["Daily at 12am, back up", { kind: "daily", time: "00:00" }],
    ["Every 2 hours, look at the site", { kind: "interval", everyMinutes: 120 }],
    ["Every half an hour, look at the site", { kind: "interval", everyMinutes: 30 }],
    ["Check the queue hourly", { kind: "interval", everyMinutes: 60 }],
  ])("reads %s", (text, expected) => {
    expect(when(text)).toEqual(expected);
  });

  it("reads a one-off in this device's time", () => {
    expect(when("Tomorrow at 9, remind me to call")).toEqual({
      kind: "once",
      at: new Date(2026, 11, 24, 9, 0).toISOString(),
    });
    expect(when("Tonight, draft the note")).toEqual({
      kind: "once",
      at: new Date(2026, 11, 23, 21, 0).toISOString(),
    });
  });

  it("says nothing when the job names no time", () => {
    for (const text of ["", "When I ask, research a topic", "Meet me at 5% of the price"])
      expect(readWhen(text, NOW)).toMatchObject({ when: null, unsure: false, limit: null });
  });

  it("never offers what a schedule can't hold", () => {
    expect(readWhen("On the first of every month, do the bills", NOW)).toMatchObject({
      when: null,
      limit: "monthly",
    });
    expect(readWhen("Every 5 minutes, ping the server", NOW)).toMatchObject({
      when: { kind: "interval", everyMinutes: 15 },
      limit: "too-often",
    });
  });

  it("leaves wording it can't settle to the host", () => {
    for (const text of [
      "Every 3 days, water the plants",
      "In 2 hours, call me",
      "At 9:30, call me",
    ])
      expect(readWhen(text, NOW)).toMatchObject({ when: null, unsure: true });
    expect(readWhen("Every morning send news and every Friday a summary", NOW).unsure).toBe(true);
  });

  it("suggests a timing for keeping watch, and says it is a guess", () => {
    expect(readWhen("Watch the price of the lamp", NOW)).toMatchObject({
      when: { kind: "interval", everyMinutes: 120 },
      guessed: true,
    });
  });
});

describe("the rest of what a job says", () => {
  it("suggests a name and a look from what the job is about", () => {
    const text = "Every weekday at 8am, read my Gmail and tell me what needs a reply";
    const read = readJob(text, { now: NOW, taken: ["envoy"] });
    expect(read).toMatchObject({
      name: "Envoy 2",
      look: { shape: "ghost", face: "calm", color: "sky" },
      apps: [{ slug: "gmail", name: "Gmail" }],
      onlyWhenItMatters: false,
    });
    expect(read.said.map(([a, b]) => text.slice(a, b))).toEqual([
      "Every weekday",
      "at 8am",
      "Gmail",
    ]);
  });

  it("hears when to keep quiet, but not in “only when I ask”", () => {
    expect(readJob("Tell me only if it drops").onlyWhenItMatters).toBe(true);
    expect(readJob("Only when I ask, look it up").onlyWhenItMatters).toBe(false);
  });

  it("suggests nothing for a job about nothing it knows", () => {
    expect(readJob("Hum quietly")).toMatchObject({ name: null, look: null, apps: [] });
  });
});

it("finds the first run", () => {
  expect(firstRun({ kind: "daily", time: "09:00" }, NOW)).toEqual(new Date(2026, 11, 24, 9, 0));
  expect(firstRun({ kind: "weekly", days: [3], time: "09:00" }, NOW)).toEqual(
    new Date(2026, 11, 30, 9, 0),
  );
  expect(firstRun({ kind: "interval", everyMinutes: 15 }, NOW)).toEqual(
    new Date(2026, 11, 23, 10, 15),
  );
});

it("shows a scheduled prompt without the host's rule for keeping quiet", () => {
  const rule =
    'If nothing here needs my attention, make the first line of your reply exactly "Nothing to report", then say why in one sentence.';
  expect(scheduledPrompt(`⏰ Scheduled task "Mail":\nRead my mail.\n\n${rule}`)).toEqual({
    label: "Mail",
    prompt: "Read my mail.",
  });
  expect(scheduledPrompt('⏰ Scheduled task "Mail":\nRead my mail.')?.prompt).toBe("Read my mail.");
});
