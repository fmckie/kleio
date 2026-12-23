// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiscoveredProject, GoalSummary, RecentSession } from "../../agent";
import type { Blob } from "../kleioApi";
import { loadWelcome } from "../welcome/LazyWelcome";
import { codeNews, goalNews, momentOf, sessionNews, specialistNews, useNews } from "./news";
import { awaySince, markVisit, useStay, VISITS_KEY } from "./visits";

const NOW = new Date(2026, 11, 22, 15, 0);
const MINUTE = 60_000;
const LEFT = NOW.getTime() - 60 * MINUTE;
const ago = (minutes: number): number => NOW.getTime() - minutes * MINUTE;
const iso = (minutes: number): string => new Date(ago(minutes)).toISOString();

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const chat = (preview: string, more: Partial<RecentSession>): RecentSession => ({
  id: preview,
  path: `/chats/${preview}`,
  preview,
  lastActiveDisplay: "",
  messageCount: 2,
  ...more,
});

describe("news", () => {
  it("tells only of replies that came since, and never guesses for an older host", () => {
    const open = vi.fn();
    const fresh = chat("Quotes", { lastActiveMs: ago(50), lastFrom: "assistant" });
    const news = sessionNews(
      "chat",
      [
        fresh,
        chat("Mine", { lastActiveMs: ago(5), lastFrom: "user" }),
        chat("Before", { lastActiveMs: ago(90), lastFrom: "assistant" }),
        chat("Old host", {}),
      ],
      LEFT,
      open,
    );
    expect(news).toMatchObject({
      title: "Your answer is ready",
      body: "One chat has a new reply.",
      more: 0,
      go: "Read it",
    });
    expect(news?.items).toHaveLength(1);
    expect(news?.items[0]).toMatchObject({ title: "Quotes", detail: "Replied at 14:10" });
    news?.items[0]?.open();
    expect(open).toHaveBeenCalledWith(fresh);
    expect(sessionNews("motion", [chat("Old host", {})], LEFT, open)).toBeNull();
  });

  it("shows three and counts the rest", () => {
    const rows = ["a", "b", "c", "d", "e"].map((name) =>
      chat(name, { lastActiveMs: ago(5), lastFrom: "assistant" }),
    );
    const news = sessionNews("chat", rows, LEFT, vi.fn());
    expect(news?.items).toHaveLength(3);
    expect(news?.more).toBe(2);
    expect(news?.body).toBe("Five chats have new replies.");
  });

  it("puts a project's question before other work, and drops one it can't open", () => {
    const projects = ["aurora", "pixel"].map((name): DiscoveredProject => ({
      name,
      path: `/p/${name}`,
      lastActiveDisplay: "",
      sources: [],
    }));
    const news = codeNews(
      projects,
      [
        { name: "aurora", lastActivity: iso(20), sessions: 1 },
        { name: "gone", lastActivity: iso(20), sessions: 1 },
        {
          name: "pixel",
          lastActivity: iso(30),
          sessions: 2,
          now: { state: "needs_you", doing: "Keep the old one?" },
        },
      ],
      LEFT,
      vi.fn(),
    );
    expect(news?.title).toBe("I have a question for you");
    expect(news?.body).toBe("Two projects have new work. One is waiting for your answer.");
    expect(news?.items.map((item) => [item.title, item.detail, item.act])).toEqual([
      ["pixel", "Asks: Keep the old one?", "Answer"],
      ["aurora", "Last worked on at 14:40", "Look"],
    ]);
    expect(news?.go).toBe("Open pixel");
  });

  it("leads with a goal that was cut short, and leaves out ones the person paused", () => {
    const goal = (name: string, status: GoalSummary["status"], minutes: number): GoalSummary =>
      ({ id: name, name, status, lastActiveMs: ago(minutes) }) as GoalSummary;
    const news = goalNews(
      [goal("API", "running", 1), goal("Flaky", "interrupted", 30), goal("Docs", "paused", 5)],
      LEFT,
      vi.fn(),
    );
    expect(news?.title).toBe("A goal needs you");
    expect(news?.items.map((item) => item.detail)).toEqual([
      "Stopped before it finished, at 14:30",
      "Working now",
    ]);
    expect(goalNews([goal("API", "idle", 90)], LEFT, vi.fn())).toBeNull();
  });

  it("says which specialists ran, and why one couldn't finish", () => {
    const blob = (name: string, lastRun: object): Blob => ({ id: name, name, lastRun }) as Blob;
    const news = specialistNews(
      [
        blob("Courier", { outcome: "ok", endedAt: iso(10), summary: "**All 12** flights on time" }),
        blob("Ledger", { outcome: "error", endedAt: iso(20), error: "Gmail signed me out" }),
        blob("Chef", { outcome: "skipped", endedAt: iso(5) }),
        blob("Herald", { outcome: "ok", endedAt: iso(500), summary: "Sent" }),
      ],
      LEFT,
      vi.fn(),
    );
    expect(news?.body).toBe("Two specialists have been at work. One couldn’t finish.");
    expect(news?.items.map((item) => [item.title, item.detail])).toEqual([
      ["Ledger", "Couldn’t finish: Gmail signed me out"],
      ["Courier", "All 12 flights on time"],
    ]);
  });

  it("dates what didn't happen today", () => {
    expect(momentOf(ago(60 * 20), NOW)).toBe("yesterday at 19:00");
    expect(momentOf(ago(60 * 24 * 5), NOW)).toBe("on Thu 17 Dec at 15:00");
  });
});

describe("visits", () => {
  it("counts an absence only after ten minutes, and is news once", async () => {
    markVisit("goals", ago(5));
    expect(awaySince("goals")).toBeNull();
    markVisit("goals", ago(30));
    expect(awaySince("goals")).toBe(ago(30));
    expect(awaySince("chat")).toBeNull();

    // Its window is loaded by the time any section has news.
    await loadWelcome();
    const open = vi.fn();
    const read = vi.fn((since: number) =>
      goalNews(
        [{ id: "g", name: "API", status: "idle", lastActiveMs: since + 6000 } as GoalSummary],
        since,
        open,
      ),
    );
    const { result, rerender } = renderHook(({ on }) => useNews("goals", on ? read : null), {
      initialProps: { on: false },
    });
    expect(result.current[0]).toBeNull();
    rerender({ on: true });
    // The window waits for whatever is moving to arrive.
    await act(async () => {});
    expect(result.current[0]?.go).toBe("Open API");
    act(() => result.current[0]?.items[0]?.open());
    expect(open).toHaveBeenCalledOnce();
    expect(result.current[0]).toBeNull();
    expect(awaySince("goals")).toBeNull();
    expect(read).toHaveBeenCalledOnce();
  });

  it("keeps the time of someone who is there, not of a window nobody is using", () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const kept = (): unknown => JSON.parse(localStorage.getItem(VISITS_KEY) ?? "{}");
    const { rerender, unmount } = renderHook(({ at }) => useStay(at), {
      initialProps: { at: "chat" as "chat" | "code" | null },
    });
    vi.advanceTimersByTime(3 * MINUTE);
    expect(kept()).toEqual({});
    focus.mockReturnValue(true);
    vi.advanceTimersByTime(MINUTE);
    const chatAt = NOW.getTime() + 4 * MINUTE;
    expect(kept()).toEqual({ chat: chatAt });
    rerender({ at: "code" });
    vi.advanceTimersByTime(30_000);
    unmount();
    expect(kept()).toEqual({ chat: chatAt, code: chatAt + 30_000 });
  });

  it("reads damaged times as none", () => {
    for (const raw of ["{", "[]", "null", '{"chat":"soon"}']) {
      localStorage.setItem(VISITS_KEY, raw);
      expect(awaySince("chat")).toBeNull();
    }
  });
});
