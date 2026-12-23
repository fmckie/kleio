// @vitest-environment jsdom
// The iPhone draws the desktop's look. A rule of the redesign is under
// `html:root`, so both get it; only a `:hover` rule keeps the desktop's
// `html:not(.platform-ios)`, because a tap leaves iOS's hover stuck on
// (scripts/share-desktop-css.mjs rescopes what a merge brings in). What the
// phone's width, touch and keyboard force is kleio-phone.css, which has to win
// the cascade against the rules it fits: these work that out from the real
// stylesheets (weight, order, !important) on the real session's markup.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState, ProgressSnapshot } from "../agent";
import { SETUP_SEEN_KEY } from "../app-entry-view";

mockWindows("main");
mockIPC(() => new Promise(() => {}));
const { default: App } = await import("../App");

const DESKTOP = "html:not(.platform-ios)";
const SHARED = "html:root";
const PHONE = "html.platform-ios";
/** An iPhone 16, in points. */
const SCREEN = { width: 393, height: 852 };

const SHEETS = import.meta.glob<string>("../**/*.css", {
  query: "?raw",
  import: "default",
  eager: true,
});
/** The order main.tsx loads them in. Any other sheet belongs to a component,
 *  and may load after these (a lazy page's does), so it is taken last: a phone
 *  rule has to outweigh it, not just follow it. */
const LOADED = [
  "../App.css",
  "../glass.css",
  "./kleio-theme.css",
  "./kleio-pages.css",
  "./kleio-settings.css",
  "./kleio-chrome.css",
  "./kleio-phone.css",
];

type Declaration = { value: string; important: boolean };
type Rule = {
  sheet: string;
  selector: string;
  weight: number;
  order: number;
  declarations: Map<string, Declaration>;
};
type Winner = Declaration & { property: string; selector: string; sheet: string };

/** Index after the string that opens at `i`, or `i` when none does. */
function skipString(text: string, i: number): number {
  const quote = text[i];
  if (quote !== '"' && quote !== "'") return i;
  let end = i + 1;
  while (end < text.length && text[end] !== quote) end += text[end] === "\\" ? 2 : 1;
  return end + 1;
}

/** Index of the bracket that closes the one at `open`. */
function closing(text: string, open: number): number {
  const pairs: Record<string, string> = { "{": "}", "(": ")", "[": "]" };
  const close = pairs[text[open] ?? ""];
  let depth = 0;
  for (let i = open; i < text.length;) {
    const next = skipString(text, i);
    if (next !== i) {
      i = next;
      continue;
    }
    if (text[i] === text[open]) depth += 1;
    else if (text[i] === close && --depth === 0) return i;
    i += 1;
  }
  throw new Error(`unclosed ${text[open]} in: ${text.slice(open, open + 60)}`);
}

/** Split on `separator` outside brackets and strings. */
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (let i = 0; i < text.length;) {
    const char = text[i];
    if (char === '"' || char === "'") i = skipString(text, i);
    else if (char === "(" || char === "[") i = closing(text, i) + 1;
    else {
      if (char === separator) {
        parts.push(text.slice(from, i));
        from = i + 1;
      }
      i += 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** A selector's weight: ids, classes and types as one number. */
function weight(selector: string): number {
  let total = 0;
  for (let i = 0; i < selector.length;) {
    const char = selector[i] ?? "";
    const word = (from: number): string => /^[\w-]*/.exec(selector.slice(from))?.[0] ?? "";
    if (char === "[") {
      total += 100;
      i = closing(selector, i) + 1;
    } else if (char === "#" || char === ".") {
      total += char === "#" ? 10000 : 100;
      i += 1 + word(i + 1).length;
    } else if (char === ":") {
      const element = selector[i + 1] === ":";
      const name = word(i + (element ? 2 : 1));
      i += name.length + (element ? 2 : 1);
      let inside: string | null = null;
      if (selector[i] === "(") {
        const end = closing(selector, i);
        inside = selector.slice(i + 1, end);
        i = end + 1;
      }
      if (element) total += 1;
      else if (name === "is" || name === "not" || name === "has")
        total += Math.max(...splitTop(inside ?? "", ",").map(weight));
      else if (name !== "where") total += 100;
    } else if (/[a-zA-Z]/.test(char)) {
      total += 1;
      i += word(i).length;
    } else i += 1;
  }
  return total;
}

/** Whether a media query holds on the phone: portrait, touch, motion allowed. */
function onPhone(query: string): boolean {
  return splitTop(query, ",").some((alternative) =>
    alternative.split(/\band\b/).every((feature) => {
      const [, name = "", value = ""] = /\(\s*([\w-]+)\s*:\s*([^)]+)\)/.exec(feature) ?? [];
      const size = Number.parseFloat(value);
      if (name === "max-width") return SCREEN.width <= size;
      if (name === "min-width") return SCREEN.width >= size;
      if (name === "max-height") return SCREEN.height <= size;
      if (name === "hover") return value.trim() === "none";
      if (name === "prefers-reduced-motion") return value.trim() === "no-preference";
      return false;
    }),
  );
}

function readRules(sheet: string, css: string, rules: Rule[]): void {
  for (let i = 0; i < css.length;) {
    const open = css.indexOf("{", i);
    if (open < 0) return;
    const close = closing(css, open);
    const prelude = css.slice(i, open).trim();
    const body = css.slice(open + 1, close);
    i = close + 1;
    if (prelude.startsWith("@media")) {
      if (onPhone(prelude.slice(6))) readRules(sheet, body, rules);
    } else if (prelude.startsWith("@supports")) readRules(sheet, body, rules);
    else if (!prelude.startsWith("@")) {
      const declarations = new Map<string, Declaration>();
      for (const line of splitTop(body, ";")) {
        const colon = line.indexOf(":");
        const value = line.slice(colon + 1).trim();
        declarations.set(line.slice(0, colon).trim(), {
          value: value.replace(/\s*!important$/, "").replace(/\s+/g, " "),
          important: value.endsWith("!important"),
        });
      }
      for (const selector of splitTop(prelude, ","))
        rules.push({
          sheet,
          selector: selector.replace(/\s+/g, " "),
          weight: weight(selector),
          order: rules.length,
          declarations,
        });
    }
  }
}

const RULES: Rule[] = [];
const text = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");
for (const sheet of LOADED) readRules(sheet, text(SHEETS[sheet] ?? ""), RULES);
for (const [sheet, css] of Object.entries(SHEETS))
  if (!LOADED.includes(sheet)) readRules(sheet, text(css), RULES);

/** What the phone's cascade gives `el` for the first of `properties` (a
 *  longhand and the shorthands that set it) that any rule sets. */
function phoneStyle(el: Element, ...properties: string[]): Winner | null {
  let best: Winner | null = null;
  let bestRank = [-1, -1, -1];
  for (const rule of RULES) {
    // A pseudo-element's rule styles no element.
    if (rule.selector.includes("::")) continue;
    for (const property of properties) {
      const declared = rule.declarations.get(property);
      if (!declared || !matches(el, rule.selector)) continue;
      const rank = [declared.important ? 1 : 0, rule.weight, rule.order];
      const differs = rank.findIndex((n, i) => n !== bestRank[i]);
      if ((rank[differs] ?? 0) < (bestRank[differs] ?? 0)) continue;
      best = { ...declared, property, selector: rule.selector, sheet: rule.sheet };
      bestRank = rank;
    }
  }
  return best;
}

/** A selector jsdom cannot read (a vendor pseudo-class) matches nothing. */
function matches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

describe("the desktop's rules, shared with the iPhone", () => {
  const selectors = RULES.map((rule) => `${rule.sheet}: ${rule.selector}`);

  it("reads every stylesheet", () => {
    expect(Object.keys(SHEETS)).toEqual(expect.arrayContaining(LOADED));
    expect(RULES.length).toBeGreaterThan(3000);
  });

  it("gives the shared scope and the phone's the weight of the desktop's, so nothing moved", () => {
    expect([weight(SHARED), weight(PHONE)]).toEqual([weight(DESKTOP), weight(DESKTOP)]);
  });

  it("keeps a rule desktop only for one reason, a hover", () => {
    expect(selectors.filter((s) => s.includes(DESKTOP) && !s.includes(":hover"))).toEqual([]);
  });

  it("shares no hover, which a tap would leave on", () => {
    expect(selectors.filter((s) => s.includes(SHARED) && s.includes(":hover"))).toEqual([]);
  });
});

// kleio-cast.css loads with its page, after the phone's sheet, so a tie goes to
// the Cast: the cascade above takes it last, and the phone's rule must still win.
describe("on the iPhone, the Cast", () => {
  beforeEach(() => {
    document.documentElement.classList.add("platform-ios");
    document.body.innerHTML = `
      <div class="cast-page" data-tier="crowd">
        <div class="cast"><div class="cast-row"></div></div>
        <section class="cast-profile is-group"><div class="cast-p-col"></div></section>
      </div>
      <div class="cast-form cast-gform">
        <div class="cast-creator">
          <div class="cast-creator-grid"><div class="cast-who"></div></div>
        </div>
      </div>
      <div class="cast-room"><div class="cast-thread"></div><div class="cast-composer"></div></div>`;
  });
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.classList.remove("platform-ios");
  });

  const fitted = (selector: string, property: string): Winner | null => {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`no ${selector}`);
    return phoneStyle(el, property);
  };

  it("is one column: the profile, in any tier, and the form", () => {
    for (const selector of [".cast-profile", ".cast-creator-grid"])
      expect(fitted(selector, "grid-template-columns"), selector).toMatchObject({
        value: "minmax(0, 1fr)",
        sheet: "./kleio-phone.css",
      });
    expect(fitted(".cast-p-col", "padding-left")).toMatchObject({ value: "0" });
    expect(fitted(".cast-who", "position")).toMatchObject({ value: "static" });
  });

  it("sizes every place to its picture, in every tier, and the row to what rises over it", () => {
    for (const tier of ["solo", "one", "two", "crowd"]) {
      document.querySelector(".cast-page")?.setAttribute("data-tier", tier);
      expect(fitted(".cast-page", "--size"), tier).toMatchObject({ value: "56px" });
      expect(fitted(".cast-page", "--slot"), tier).toMatchObject({ value: "76px" });
      expect(fitted(".cast-page", "--row-h")?.value, tier).toBe(
        "calc(var(--size) + var(--floor) + 36px)",
      );
    }
    expect(fitted(".cast-page", "--inset")).toMatchObject({ value: "16px" });
    expect(fitted(".cast-row", "width")).toMatchObject({ value: "max-content" });
  });

  it("scrolls the shelf sideways only, each place settling at the edge, nothing bouncing", () => {
    document.body.innerHTML = `
      <div class="cast-page" data-tier="crowd">
        <div class="cast" data-scroll><div class="cast-row"><button class="cast-actor"></button></div></div>
        <p class="cast-more">4 more below · scroll</p>
      </div>`;
    expect(fitted(".cast", "overflow-x")).toMatchObject({ value: "auto" });
    expect(fitted(".cast", "overflow-y")).toMatchObject({ value: "hidden" });
    expect(fitted(".cast", "max-height")).toMatchObject({ value: "none" });
    expect(fitted(".cast", "scroll-snap-type")).toMatchObject({ value: "x mandatory" });
    expect(fitted(".cast", "scroll-padding-inline")).toMatchObject({ value: "var(--inset)" });
    expect(fitted(".cast", "overscroll-behavior-x")).toMatchObject({ value: "none" });
    // A swipe up or down still moves the page around it.
    expect(fitted(".cast", "overscroll-behavior-y")).toMatchObject({ value: "auto" });
    expect(fitted(".cast", "mask-image")).toMatchObject({ value: "none" });
    expect(fitted(".cast-actor", "scroll-snap-align")).toMatchObject({ value: "start" });
    expect(fitted(".cast-actor", "height")?.value).toBe("calc(var(--size) + var(--floor) + 12px)");
    expect(fitted(".cast-more", "display")).toMatchObject({ value: "none" });
  });

  it("wraps a long word or link in the spotlight, so the page stays the screen's width", () => {
    document.body.innerHTML = `
      <div class="cast-page" data-tier="one"><section class="cast-profile"><div class="cast-p-id">
        <p class="cast-p-job">https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789</p>
      </div></section></div>`;
    expect(fitted(".cast-profile", "overflow-wrap")).toMatchObject({ value: "anywhere" });
  });

  it("leads the spotlight with who it is and its buttons, Details at their end", () => {
    document.body.innerHTML = `
      <div class="cast-page" data-tier="crowd"><section class="cast-profile">
        <div class="cast-p-id"><div class="cast-p-head"><h2>Email</h2></div>
          <p class="cast-p-state"></p>
          <p class="cast-p-job clamp-text"><span class="clamp-body">Every weekday…</span></p></div>
        <div class="cast-p-actions"><button class="btn btn-primary btn-sm">Open chat</button></div>
        <button class="btn btn-ghost btn-sm cast-p-more" aria-expanded="false">Details</button>
      </section></div>`;
    expect(fitted(".cast-p-id", "display")).toMatchObject({ value: "flex" });
    expect(fitted(".cast-profile", "grid-template-columns")).toMatchObject({
      value: "minmax(0, 1fr) auto",
    });
    expect(fitted(".cast-p-id", "grid-column")).toMatchObject({ value: "1 / -1" });
    expect(fitted(".cast-p-actions", "grid-column")).toMatchObject({ value: "1" });
    expect(fitted(".cast-p-more", "grid-column")).toMatchObject({ value: "2" });
    expect(fitted(".cast-p-more", "min-height")).toMatchObject({ value: "44px" });
    expect(fitted(".cast-p-actions", "border-top")).toMatchObject({ value: "0" });
    // The job is one line until tapped.
    expect(fitted(".cast-p-job", "display")).toMatchObject({ value: "block" });
    expect(fitted(".cast-p-job > .clamp-body", "-webkit-line-clamp")).toMatchObject({
      value: "1",
    });
  });

  it("keeps a header with a menu to one row, its pills their numbers", () => {
    document.body.innerHTML = `
      <div class="picker kleio-screen has-dock">
        <div class="kleio-page">
          <div class="picker-head kleio-head has-menu">
            <button class="btn btn-ghost btn-icon">Back</button>
            <h1 class="picker-title">Specialists</h1>
            <span class="cast-pills"><span class="cast-pill">3<span class="cast-pill-word"> working</span></span></span>
            <input class="picker-search" />
            <span class="picker-head-actions"><span class="kleio-menu-wrap">
              <button class="btn btn-ghost btn-icon kleio-menu-btn"></button>
              <div class="kleio-menu" role="menu"><button role="menuitem">Connect apps</button></div>
            </span></span>
          </div>
          <div class="cast-page"></div>
        </div>
        <div class="settings-tab-dock"><div class="settings-tabs"><button class="settings-tab"></button></div></div>
      </div>`;
    expect(fitted(".kleio-head > .picker-title", "flex")).toMatchObject({ value: "1 1 0" });
    expect(fitted(".kleio-head > .cast-pills", "flex")).toMatchObject({ value: "none" });
    expect(fitted(".cast-pill-word", "position")).toMatchObject({ value: "absolute" });
    expect(fitted(".kleio-head > .picker-search", "flex")).toMatchObject({ value: "1 1 100%" });
    expect(fitted(".kleio-menu-btn", "width")).toMatchObject({ value: "44px" });
    expect(fitted(".kleio-menu-btn", "height")).toMatchObject({ value: "44px" });
    expect(fitted(".kleio-menu > button", "min-height")).toMatchObject({ value: "44px" });
    expect(fitted(".kleio-menu", "position")).toMatchObject({ value: "absolute" });
    // The Specialists and Groups switch is in the flow, and the list's spacer for it goes.
    expect(fitted(".kleio-screen > .settings-tab-dock", "position")).toMatchObject({
      value: "static",
    });
    expect(fitted(".settings-tab-dock .settings-tab", "height")).toMatchObject({ value: "44px" });
    const spacer = RULES.filter(
      (rule) =>
        rule.selector.endsWith(".kleio-screen.has-dock .cast-page::after") &&
        rule.declarations.has("content"),
    );
    const phone = spacer.find((rule) => rule.sheet === "./kleio-phone.css");
    expect(phone?.declarations.get("content")?.value).toBe("none");
    for (const other of spacer) expect(phone!.weight).toBeGreaterThanOrEqual(other.weight);
  });

  it("draws a room's members as one row of faces, and its chips as one row", () => {
    document.body.innerHTML = `
      <div class="cast-room">
        <div class="cast-room-stage is-crowd"><div class="cast-shelf"></div>
          <div class="cast-room-members">
            <button class="cast-actor cast-member is-live"><span class="cast-figure"></span>
              <span class="cast-name">Quill</span><span class="cast-state">Replying…</span></button>
          </div>
        </div>
        <div class="cast-composer"><div class="cast-mentions"><button>@Quill</button></div></div>
      </div>`;
    expect(fitted(".cast-room-stage", "height")).toMatchObject({ value: "56px" });
    for (const gone of [".cast-shelf", ".cast-name", ".cast-state"])
      expect(fitted(gone, "display"), gone).toMatchObject({ value: "none" });
    expect(fitted(".cast-member", "width")).toMatchObject({ value: "44px" });
    expect(fitted(".cast-member", "height")).toMatchObject({ value: "44px" });
    expect(fitted(".cast-member .cast-figure", "box-shadow")?.value).toContain("--primary-hi");
    expect(fitted(".cast-mentions", "flex-wrap")).toMatchObject({ value: "nowrap" });
    expect(fitted(".cast-mentions", "overflow-x")).toMatchObject({ value: "auto" });
    expect(fitted(".cast-mentions button", "height")).toMatchObject({ value: "44px" });
  });

  it("gives the room's thread and message box the screen's width", () => {
    expect(fitted(".cast-thread", "padding")).toMatchObject({ value: "0 16px" });
    expect(fitted(".cast-composer", "padding")).toMatchObject({ value: "8px 16px 12px" });
  });
});

const STATE: AgentState = {
  cwd: "/workspaces/chrome",
  tldr: false,
  mode: "code",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  running: false,
  thinkingLevel: "medium",
  supportedThinkingLevels: ["low", "medium", "high"],
};
const PROGRESS: ProgressSnapshot = {
  level: 3,
  rankName: "Apprentice",
  tier: 1,
  tierName: "Bronze",
  tierGlyph: "I",
  effectId: "none",
  xp: 120,
  xpIntoLevel: 20,
  xpForLevel: 100,
  percent: 20,
  streak: { current: 1, best: 1 },
  totals: { prompts: 1, commits: 0, linesShipped: 0, projects: 1 },
  xpBySource: { prompts: 120, commits: 0, streakBonus: 0 },
  memberSince: "2026-01-01",
  ladder: [],
  levelUp: null,
  eventNonce: null,
};
const scrollToDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

/** 44px, or the phone's --rf-tap, which is 44px (refined.css). */
const TAP = /^(44px|var\(--rf-tap\))$/;

/** The real session on an iPhone, once it has answered. */
async function openSession(state: AgentState): Promise<HTMLElement> {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
  localStorage.setItem(SETUP_SEEN_KEY, "1");
  document.documentElement.classList.add("platform-ios");
  mockWindows("main");
  mockIPC((command) => {
    switch (command) {
      case "window_restore_target":
        return { mode: "code", cwd: state.cwd, sessionPath: null };
      case "sidecar_port":
        return 12345;
      case "agent_state":
        return state;
      case "agent_models":
        return { models: [{ id: state.model, provider: state.provider }] };
      case "agent_commands":
        return { commands: [] };
      case "agent_tasks":
        return { tasks: [] };
      case "agent_progress":
        return PROGRESS;
      case "agent_history":
        return { history: [] };
      case "plugin:log|log":
        return null;
      default:
        return new Promise(() => {});
    }
  });
  const { container } = render(<App />);
  await screen.findByRole("button", { name: "Back to this project's sessions" });
  await screen.findByRole("button", { name: /^Model and settings: ./ });
  const root = container.querySelector<HTMLElement>(".app.app-session");
  if (!root) throw new Error("no session root");
  return root;
}

function closeSession(): void {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.classList.remove("platform-ios");
  if (scrollToDescriptor)
    Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollToDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
}

describe("on the iPhone, a Code session", () => {
  let app: HTMLElement;

  beforeEach(async () => {
    app = await openSession(STATE);
  });
  afterEach(closeSession);

  const all = (selector: string): Element[] => [...app.querySelectorAll(selector)];
  const one = (selector: string): Element => {
    const el = app.querySelector(selector);
    if (!el) throw new Error(`no ${selector}`);
    return el;
  };

  it("matches a :has() rule, so no rule is skipped unseen", () => {
    expect(app.matches(".app:has(> .rf-top)")).toBe(true);
  });

  it("sets every field at 16px or more, so iOS never zooms the page", () => {
    const fields = all("input, textarea, select");
    expect(fields.some((field) => field.matches("textarea.rf-input"))).toBe(true);
    for (const field of fields) {
      expect(phoneStyle(field, "font-size", "font")).toMatchObject({
        property: "font-size",
        value: "max(16px, 1em)",
        important: true,
        sheet: "./kleio-phone.css",
      });
    }
  });

  it("draws each control in the header, and in the message bar, 44px for a thumb", () => {
    expect(all(".rf-top button")).toHaveLength(3);
    for (const control of all(".rf-top button"))
      expect(phoneStyle(control, "min-height")?.value, control.className).toMatch(TAP);
    expect(phoneStyle(one(".rf-top-back"), "width")?.value).toBe("44px");
    expect(phoneStyle(one(".rf-top-project"), "min-width")?.value).toBe("44px");
    const bar = all(".rf-bar-row > button");
    expect(bar.map((control) => control.getAttribute("aria-label"))).toEqual([
      "Tools",
      "Dictate",
      "Send",
    ]);
    for (const control of bar)
      for (const side of ["width", "height"])
        expect(phoneStyle(control, side)?.value, control.className).toBe("44px");
    expect(phoneStyle(one(".rf-session-line"), "min-height")?.value).toMatch(TAP);
    expect(phoneStyle(document.documentElement, "--rf-tap")?.value).toBe("44px");
  });

  it("keeps Back, the title and Project in the header, New session and the rank in the title's menu", async () => {
    expect(
      all(".rf-top button").map((el) => el.getAttribute("aria-label") ?? el.className),
    ).toEqual(["Back to this project's sessions", "rf-title", "Project"]);
    fireEvent.click(one(".rf-title"));
    // Named after the session, which has no title of its own yet.
    const menu = within(await screen.findByRole("dialog", { name: "New session" }));
    const fresh = menu.getByRole("button", { name: /^New session/ });
    expect(phoneStyle(fresh, "min-height")?.value).toBe("48px");
    const rank = menu.getByRole("button", { name: /^Apprentice/ });
    expect(phoneStyle(rank, "display")?.value).not.toBe("none");
  });

  it("holds the switches and the guide in Tools, each row 44px or more", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    const tools = await screen.findByRole("dialog", { name: "Tools" });
    for (const name of [
      "Attach",
      "Mention",
      "Make it clearer",
      /^Autopilot/,
      /^TLDR/,
      /^Show me/,
    ]) {
      const control = [...tools.querySelectorAll("button")].find((el) => {
        const said = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
        return typeof name === "string" ? said === name : name.test(said);
      });
      if (!control) throw new Error(`no ${name} in Tools`);
      expect(phoneStyle(control, "min-height")?.value, String(name)).toMatch(
        /^(4[4-9]px|[5-9]\dpx|var\(--rf-tap\))$/,
      );
    }
  });

  it("holds Notes, Tasks and the Checklist in Project", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Project" }));
    const sheet = await screen.findByRole("dialog");
    await waitFor(() => {
      for (const name of ["Notes", "Tasks", "Checklist"]) expect(sheet.textContent).toContain(name);
    });
  });

  it("shows no idle line, and the message box whole", () => {
    expect(all("[data-phase]")).toEqual([]);
    expect(phoneStyle(one(".rf-box"), "border-radius")).toMatchObject({ value: "26px" });
  });

  it("says the model and settings on one line under the box, cut short, with no Helper", () => {
    const line = one(".rf-session-line");
    expect(all(".rf-session-line")).toHaveLength(1);
    expect(line.textContent).toContain("Medium");
    expect(line.textContent).not.toMatch(/Helper|Memory|Context|Thinking/);
    expect(phoneStyle(line, "white-space")).toMatchObject({ value: "nowrap" });
    expect(phoneStyle(line, "overflow")).toMatchObject({ value: "hidden" });
    expect(phoneStyle(line, "text-overflow")).toMatchObject({ value: "ellipsis" });
  });

  it("puts the message box last, so it sits on the home indicator, whose gap the page alone keeps", () => {
    const composer = one(":scope > .rf-composer");
    const after = [...app.children].slice([...app.children].indexOf(composer) + 1);
    expect(after.filter((el) => !el.matches(".sr-only, .rf-sr"))).toEqual([]);
    expect(composer.lastElementChild?.className).toBe("rf-session-line");
    expect(phoneStyle(app, "padding-bottom", "padding")).toMatchObject({
      value: "var(--safe-bottom)",
    });
    expect(phoneStyle(composer, "padding", "padding-bottom")).toMatchObject({ value: "0 12px" });
    document.documentElement.classList.add("bottom-covered");
    try {
      expect(phoneStyle(app, "padding-bottom")).toMatchObject({ value: "6px" });
    } finally {
      document.documentElement.classList.remove("bottom-covered");
    }
  });

  it("has the page's own light, scaled to the screen", () => {
    const light = phoneStyle(app, "background-image", "background");
    expect(light).toMatchObject({ sheet: "./refined/work/page.css" });
    expect(light?.value).toContain("ellipse 90% 46% at 50% 0%");
    expect(light?.value).toContain("var(--rf-deck)");
    expect(light?.value).not.toMatch(/\dpx/);
    // Nothing set inline would beat it.
    expect(app.style.background).toBe("");
  });
});

describe("on the iPhone, a Code session at work", () => {
  beforeEach(() => openSession({ ...STATE, running: true, runState: "running" }));
  afterEach(closeSession);

  it("shows one Stop: the box's red one, or the working line's while a draft waits", async () => {
    const box = await screen.findByTitle("Stop the run");
    expect(box.getAttribute("data-action")).toBe("stop");
    expect(screen.getAllByRole("button", { name: /^Stop/ })).toEqual([box]);
    fireEvent.change(screen.getByRole("textbox", { name: "Message Kleio" }), {
      target: { value: "And the tests" },
    });
    expect(box.getAttribute("data-action")).toBe("send");
    const stops = screen.getAllByRole("button", { name: /^Stop/ });
    expect(stops).toHaveLength(1);
    expect(stops[0]?.matches(".rf-line-stop")).toBe(true);
    expect(phoneStyle(stops[0]!, "display")?.value).not.toBe("none");
  });
});

// Home's ways in are the desktop's plates on the iPhone too (KleioHome.tsx).
// Three to a row don't fit a 393px screen: the phone sets them two to a row,
// at the desktop's own scale.
describe("on the iPhone, Kleio's Home", () => {
  beforeEach(() => {
    document.documentElement.classList.add("platform-ios");
    const plates = ["Chat", "Code", "Motion", "Goals", "Specialists"]
      .map((label) => `<button class="kleio-plate">${label}</button>`)
      .join("");
    document.body.innerHTML = `
      <div class="home kleio-home">
        <div class="rf-home-low"><div class="home-actions">${plates}<button class="kleio-plate home-voice">Voice agent</button></div></div>
        <div class="rf-status-row"><button class="rf-status is-up">mac-mini-1</button></div>
        <button class="rf-icon-btn rf-home-gear" aria-label="Settings"></button>
      </div>`;
  });
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.classList.remove("platform-ios");
  });

  it("sets the desktop's plates two to a row, at the desktop's scale", () => {
    const row = document.querySelector(".home-actions");
    if (!row) throw new Error("no .home-actions");
    expect(phoneStyle(row, "display")).toMatchObject({ value: "grid" });
    expect(phoneStyle(row, "--plate-scale")).toMatchObject({
      value: "calc(4 / 3)",
      sheet: "./refined/home.css",
    });
    expect(phoneStyle(row, "grid-template-columns")?.value).toBe("repeat(2, auto)");
    expect(row.querySelectorAll(".kleio-plate")).toHaveLength(6);
  });

  it("draws Settings' gear 44px square and the host's pill 44px tall, for a thumb", () => {
    const gear = document.querySelector(".rf-home-gear");
    const pill = document.querySelector(".rf-status");
    if (!gear || !pill) throw new Error("no gear or pill");
    expect(phoneStyle(gear, "width")?.value).toBe("var(--rf-tap)");
    expect(phoneStyle(gear, "height")?.value).toBe("var(--rf-tap)");
    expect(phoneStyle(document.documentElement, "--rf-tap")?.value).toBe("44px");
    // The phone's own rule for every button says the same.
    expect(phoneStyle(pill, "min-height")?.value).toMatch(/^(44px|var\(--rf-tap\))$/);
  });

  it("leaves a plate its full height: no rule left from the pills squeezes it", () => {
    const voice = document.querySelector(".home-voice");
    if (!voice) throw new Error("no .home-voice");
    expect(phoneStyle(voice, "height")?.value).toBe("calc(46px * var(--s))");
  });
});

describe("on the iPhone, a goal's bar", () => {
  beforeEach(() => document.documentElement.classList.add("platform-ios"));
  afterEach(() => {
    cleanup();
    document.documentElement.classList.remove("platform-ios");
  });

  it("is one row: the views and ⋯ drawn 36px and pressed on 44, its menu's entries 44", async () => {
    const { GoalPanel } = await import("../placeholder/GoalPanel");
    render(
      <div className="app app-session">
        <GoalPanel
          goal={{ id: "g", name: "API latency", needsKickoff: false, phase: "active" }}
          view="workers"
          onViewChange={() => {}}
          running
          models={[]}
          onSelectWorkerModel={() => {}}
          onPauseChange={() => {}}
        />
      </div>,
    );
    const bar = screen.getByRole("group", { name: "Goal" });
    expect(phoneStyle(bar, "grid-template-columns")).toMatchObject({
      value: "minmax(0, 1fr) auto auto",
    });
    expect(phoneStyle(bar, "padding")).toMatchObject({ value: "6px 12px 6px 16px" });
    const name = bar.querySelector(".rf-goal-name");
    expect(name && phoneStyle(name, "white-space")).toMatchObject({ value: "nowrap" });
    const more = screen.getByRole("button", { name: "Goal actions" });
    for (const control of [...bar.querySelectorAll(".rf-goal-views button"), more])
      expect(phoneStyle(control, "height"), control.textContent ?? "").toMatchObject({
        value: "36px",
        sheet: "./refined/work/goal.css",
      });
    const reach = (selector: string): string | undefined =>
      RULES.find((rule) => rule.selector === selector)?.declarations.get("inset")?.value;
    expect(reach("html.platform-ios .rf-goal .rf-goal-views button::after")).toBe("-4px 0");
    expect(reach("html.platform-ios .rf-goal .rf-goal-bar .kleio-menu-btn::after")).toBe("-5px");
    // Its menu opens over the courtyard after it.
    const panel = bar.parentElement!;
    expect(phoneStyle(panel, "z-index")).toMatchObject({ value: "5" });

    fireEvent.click(more);
    for (const name of ["Pause the goal", "Goal settings"])
      expect(phoneStyle(screen.getByRole("button", { name }), "min-height"), name).toMatchObject({
        value: "44px",
      });
    const model = screen.getByRole("combobox");
    expect(model.closest(".kleio-menu .rf-goal-model")).not.toBeNull();
    expect(phoneStyle(model, "height")).toMatchObject({ value: "44px" });
    expect(phoneStyle(model, "width")).toMatchObject({ value: "100%" });
    expect(phoneStyle(model, "font-size")).toMatchObject({ value: "max(16px, 1em)" });

    fireEvent.click(screen.getByRole("button", { name: "Goal settings" }));
    const close = await screen.findByRole("button", { name: "Close" });
    expect(close.closest(".goal-form-modal")).not.toBeNull();
    expect(phoneStyle(close, "height")).toMatchObject({ value: "44px" });
    expect(phoneStyle(close, "width")).toMatchObject({ value: "44px" });
  });

  it("drops the Workers' status row, and draws the gods' lane smaller, in the conversation", () => {
    document.body.innerHTML = `
      <div class="app app-session">
        <div class="goal-panel rf-goal"><div class="rf-goal-status"></div></div>
        <div class="transcript-frame"><div class="transcript"><div class="oly-lane"></div></div></div>
      </div>`;
    const status = document.querySelector(".rf-goal-status");
    const lane = document.querySelector(".oly-lane");
    if (!status || !lane) throw new Error("no goal markup");
    expect(phoneStyle(status, "display")).toMatchObject({ value: "none" });
    expect(phoneStyle(lane, "display")).toBeNull();
    expect(phoneStyle(lane, "zoom")).toMatchObject({ value: "0.72" });
  });

  it("scrolls the finish card with the Workers, at a thumb's 44px", () => {
    document.body.innerHTML = `
      <div class="app app-session"><section class="goal-workers rf-workers"><div class="rf-workers-scroll">
        <section class="rf-goal-finish" data-outcome="done"><div>
          <span class="rf-goal-finish-acts"><button class="rf-text">Close</button></span>
        </div></section>
      </div></section></div>`;
    const card = document.querySelector(".rf-goal-finish");
    const close = document.querySelector(".rf-goal-finish-acts > button");
    if (!card || !close) throw new Error("no finish card");
    expect(phoneStyle(card, "margin-bottom")).toMatchObject({ value: "16px" });
    // The phone's --rf-tap is 44px (refined.css), its own rule for every button 44px too.
    expect(phoneStyle(close, "min-height")?.value).toMatch(/^(44px|var\(--rf-tap\))$/);
    expect(phoneStyle(document.documentElement, "--rf-tap")?.value).toBe("44px");
  });
});

describe("on the iPhone, Settings", () => {
  beforeEach(() => {
    document.documentElement.classList.add("platform-ios");
    const tabs = Array.from(
      { length: 9 },
      (_, i) => `<button class="settings-tab${i === 0 ? " is-active" : ""}" role="tab"></button>`,
    ).join("");
    document.body.innerHTML = `
      <div class="app">
        <div class="picker settings-screen">
          <div class="picker-head"><button class="btn btn-ghost btn-icon" aria-label="Back"></button></div>
          <div class="settings-scroll"><div class="settings-page">
            <div class="gn-page"></div><div class="ov-page"></div>
          </div></div>
          <div class="settings-tab-dock"><div class="settings-tabs" role="tablist">${tabs}</div></div>
        </div>
      </div>`;
  });
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.classList.remove("platform-ios");
  });

  const style = (selector: string, property: string): Winner | null => {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`no ${selector}`);
    return phoneStyle(el, property);
  };

  it("makes the header Back's height, Back pressed on 44px", () => {
    expect(style(".settings-screen > .picker-head", "padding-block")).toMatchObject({
      value: "0",
    });
    expect(style(".picker-head > .btn-icon", "height")).toMatchObject({ value: "44px" });
    expect(style(".picker-head > .btn-icon", "width")).toMatchObject({ value: "44px" });
  });

  it("gives each of the nine tabs 44px square, in a tray that scrolls sideways", () => {
    expect(style(".settings-tab-dock", "padding")).toMatchObject({ value: "0 4px" });
    expect(style(".settings-tabs", "overflow-x")).toMatchObject({ value: "auto" });
    const tabs = [...document.querySelectorAll(".settings-tab")];
    expect(tabs).toHaveLength(9);
    for (const tab of tabs) {
      expect(phoneStyle(tab, "width")).toMatchObject({ value: "44px" });
      expect(phoneStyle(tab, "height")).toMatchObject({ value: "44px" });
      expect(phoneStyle(tab, "flex")).toMatchObject({ value: "0 0 44px" });
    }
  });

  it("starts a page's words 24px under the header, not 48 or 54", () => {
    expect(style(".settings-page", "padding-top")).toMatchObject({ value: "8px" });
    expect(style(".gn-page", "padding-top")).toMatchObject({ value: "0" });
    expect(style(".ov-page", "padding-top")).toMatchObject({ value: "16px" });
  });
});

describe("on the iPhone, a dialog", () => {
  beforeEach(() => document.documentElement.classList.add("platform-ios"));
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.classList.remove("platform-ios");
  });

  const style = (selector: string, ...properties: string[]): Winner | null => {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`no ${selector}`);
    return phoneStyle(el, ...properties);
  };
  const dialog = (className: string, body: string): void => {
    document.body.innerHTML = `
      <div class="modal-backdrop"><div class="modal ${className}" role="dialog">
        <div class="modal-head"><h2 class="modal-title">Title</h2>
          <button class="modal-close" aria-label="Close">×</button></div>
        ${body}
      </div></div>`;
  };

  it("heads a dialog with one 44px row, its × a 44px square, its buttons 12px under", () => {
    dialog(
      "",
      '<p>Start fresh?</p><div class="modal-actions"><button class="modal-btn">Cancel</button></div>',
    );
    expect(style(".modal", "padding-top")).toMatchObject({ value: "12px" });
    expect(style(".modal-head", "min-height")).toMatchObject({ value: "44px" });
    expect(style(".modal-head", "margin-bottom")).toMatchObject({ value: "0" });
    expect(style(".modal-close", "width")).toMatchObject({ value: "44px" });
    expect(style(".modal-close", "height")).toMatchObject({ value: "44px" });
    expect(style(".modal-actions", "margin-top")).toMatchObject({ value: "12px" });
    expect(style(".modal-actions", "display")?.value).not.toBe("none");
  });

  it("drops a footer whose one button is the ×, and keeps one with more", () => {
    dialog(
      "",
      '<div class="modal-actions"><button class="modal-btn modal-btn-close">Close</button></div>',
    );
    expect(style(".modal-actions", "display")).toMatchObject({ value: "none" });
    dialog(
      "",
      `<div class="modal-actions"><button class="modal-btn">Disconnect</button>
        <button class="modal-btn modal-btn-close">Close</button></div>`,
    );
    expect(style(".modal-actions", "display")?.value).not.toBe("none");
  });

  it("makes plan review's title a 44px row", () => {
    document.body.innerHTML = `
      <div class="app app-session">
        <div class="plan-review"><div class="plan-review-banner"><div class="plan-logo"></div></div></div>
      </div>`;
    expect(style(".plan-review-banner", "padding")).toMatchObject({
      value: "var(--safe-top) 16px 0",
    });
    expect(style(".plan-logo", "padding")).toMatchObject({ value: "12px 0" });
  });

  it("gives the Model sheet's list the room the keyboard leaves, scrolling as one page", () => {
    document.body.innerHTML = `
      <div class="rf-sheet-room"><button class="rf-veil"></button>
        <div class="rf-panel is-sheet is-tall"><div class="rf-panel-in">
          <input /><div class="rf-models"><button class="rf-panel-row">GPT</button></div>
        </div></div></div>`;
    // The room ends above the keyboard (--app-height), and the sheet is a share of it.
    expect(style(".rf-sheet-room", "height")).toMatchObject({ value: "var(--app-height, 100%)" });
    expect(style(".is-sheet", "height")).toMatchObject({ value: "86%" });
    expect(style(".is-sheet", "max-height")).toMatchObject({ value: "86%" });
    expect(style(".is-sheet", "overflow", "overflow-y")?.value).toMatch(/auto$/);
    expect(style(".rf-models", "height")).toMatchObject({ value: "auto" });
    expect(style(".rf-models", "max-height")).toMatchObject({ value: "none" });
    expect(style(".rf-panel-row", "min-height")?.value).toBe("48px");
  });
});

describe("on the iPhone, a description", () => {
  beforeEach(() => document.documentElement.classList.add("platform-ios"));
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.classList.remove("platform-ios");
  });
  const style = (selector: string, property: string): Winner | null => {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`no ${selector}`);
    return phoneStyle(el, property);
  };

  it("is two lines with an ellipsis until tapped, then whole, and wraps long words", () => {
    document.body.innerHTML = `
      <div class="kleio-chat-intro">
        <p class="kleio-chat-intro-job clamp-text" role="button" aria-expanded="false">
          <span class="clamp-body">Every weekday…</span></p></div>
      <div class="kleio-panel"><p class="kleio-job-text clamp-text" data-open="" role="button">
        <span class="clamp-body">Every weekday…</span></p></div>`;
    const shut = ".kleio-chat-intro-job > .clamp-body";
    expect(style(shut, "display")).toMatchObject({ value: "-webkit-box" });
    expect(style(shut, "-webkit-line-clamp")).toMatchObject({ value: "2" });
    expect(style(shut, "overflow")).toMatchObject({ value: "hidden" });
    expect(style(".kleio-job-text > .clamp-body", "display")).toMatchObject({ value: "block" });
    expect(style(".kleio-job-text > .clamp-body", "-webkit-line-clamp")).toBeNull();
    for (const selector of [".kleio-chat-intro", ".kleio-job-text", ".kleio-chat-intro-job"])
      expect(style(selector, "overflow-wrap"), selector).toMatchObject({ value: "anywhere" });
  });

  it("is pressed on 44px however few its lines, without growing", () => {
    document.body.innerHTML = `
      <p class="cast-p-job clamp-text" role="button"><span class="clamp-body">One line</span></p>`;
    expect(style(".clamp-text", "min-height")).toMatchObject({ value: "0" });
    expect(style(".clamp-text", "position")).toMatchObject({ value: "relative" });
    const reach = RULES.find(
      (rule) => rule.selector === 'html.platform-ios .clamp-text[role="button"]::before',
    );
    expect(reach?.declarations.get("inset")?.value).toBe("calc(min(0px, (100% - 44px) / 2)) 0");
  });
});

describe("on the iPhone, a new chat", () => {
  beforeEach(() => document.documentElement.classList.add("platform-ios"));
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.classList.remove("platform-ios");
  });
  const style = (selector: string, property: string): Winner | null => {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`no ${selector}`);
    return phoneStyle(el, property);
  };

  it("fades its rain into the session's colour, faint, and clear behind the words", () => {
    document.body.innerHTML = `
      <div class="app app-session"><div class="wake-screen">
        <canvas class="wake-rain"></canvas>
        <div class="wake-text"><span class="wake-line">What’s on your mind?</span></div>
        <p class="wake-sub">A new conversation in this project.</p>
      </div></div>`;
    // The canvas reads its trail wash from <html>: the session's own rgb(22 18 19).
    expect(phoneStyle(document.documentElement, "--wake-fade")).toMatchObject({
      value: "rgb(22 18 19 / 0.18)",
      sheet: "./kleio-phone.css",
    });
    expect(style(".wake-rain", "opacity")).toMatchObject({ value: "0.28" });
    expect(style(".wake-rain", "mask-image")).toMatchObject({ value: "var(--wake-edges)" });
    expect(style(".wake-rain", "--wake-edges")?.value).toMatch(/at 50% 50%, transparent 40%/);
    expect(style(".wake-text", "color")).toMatchObject({ value: "var(--kleio-ink)" });
    expect(style(".wake-sub", "color")).toMatchObject({ value: "var(--kleio-muted)" });
  });
});
