// Run: pnpm --filter gg-app exec node scripts/check-phone-composer.mjs
// Requires Playwright's Chromium. Starts a Vite dev server on a free port, or
// set GG_PHONE_URL to use one that is already running (`pnpm --filter gg-app dev`).
//
// The iPhone composer and transcript, checked in the real App at an iPhone 16
// viewport (390x844) with an iPhone user agent, so the app tags <html>
// `platform-ios` and loads its phone layout. A fake Tauri IPC layer stands in
// for the shell and records every command the webview invokes. It proves:
//   1. typing @help addresses the draft and keeps the input focused;
//   2. mid-run, the round button sends a @help question as a helper prompt
//      (agent_ken_prompt) instead of stopping, and offers Send for queueable drafts;
//   3. on-screen Return adds a line when idle and queues a draft mid-run;
//   4. with an empty draft, the round button still stops the run (agent_cancel);
//   5. the @help highlight wraps like the textarea, so the caret lands at the
//      end of the visible text (with a control showing the old 15px misses);
//   6. the transcript never scrolls sideways, and the helpers and the work are
//      one centred line each, big enough to press, opening to every row;
//   7. a table wider than the phone keeps every word whole and scrolls
//      sideways in its own card, never the page (with a control showing the
//      old split words);
//   8. a paired host still sending cache expiry never interrupts a draft;
//   9. the bar holds the plus, the words and one round button, each big enough
//      to press, on one line inside the screen, and the plus and the line under
//      it both open Tools, which gives the draft back untouched.
// Screenshots go to gg-app/.gg/phone-composer/ (git-ignored).
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const outDir = path.join(root, ".gg/phone-composer");
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const CWD = "/Users/demo/projects/kleio-website";
const QUESTION = "what happened while I was away? Did the screenshots get retaken";
// A research-style table, wider than the phone: long cells, inline code and a
// bare link. The closing line keeps the table from being the block still typing.
const TABLE_REPLY = [
  "\n\nHere is how the budget picks compare:\n\n",
  "| Headphones | Price | Battery life | Noise cancelling | Best for | Source |\n",
  "| --- | --- | --- | --- | --- | --- |\n",
  "| Soundcore Space One | $99 | 40 hours (55 with ANC off) | Very good, adaptive | ",
  "Commuting and long flights | `reviews/soundcore-space-one.md` |\n",
  "| Sony WH-CH720N | $148 | 35 hours | Good | Everyday use | https://www.rtings.com/headphones |\n",
  "\nMy pick is the Soundcore.",
].join("");

const responses = {
  sidecar_port: 45678,
  agent_state: {
    provider: "anthropic",
    model: "claude-opus-4-5",
    cwd: CWD,
    mode: "code",
    running: false,
    runState: "idle",
    thinkingLevel: "high",
    supportedThinkingLevels: ["low", "medium", "high"],
    planMode: false,
    contextWindow: 200000,
    // An iPhone can reconnect to a host that predates the quiet cache update.
    cacheExpiry: {
      expired: true,
      notable: true,
      reason: "idle",
      confidence: "expired",
      prefixTokens: 159_000,
      minTokens: 40_000,
    },
    gitBranch: "main",
    isGitRepo: true,
    autopilot: false,
    kenProvider: "anthropic",
    kenModel: "claude-opus-4-5",
    kenModelOverride: false,
    tasks: [],
  },
  app_settings_get: { projectsRoot: "/Users/demo/projects", configured: true },
  agent_projects: {
    projects: [{ name: "kleio-website", path: CWD, lastActiveDisplay: "2m ago", sources: [] }],
  },
  agent_sessions: { sessions: [] },
  agent_models: { models: [] },
  agent_commands: { commands: [] },
  agent_tasks: { tasks: [] },
  agent_memories: { memories: [] },
  kleio_remote_status: {
    active: {
      base: "http://100.64.0.1:8787",
      host: "mac-mini-1",
      deviceId: "harness-iphone",
      label: "iPhone",
      admin: false,
    },
    paired: null,
  },
};

/** Runs in the page before the app: the Tauri shell, faked and recorded. */
function fakeTauri({ responses }) {
  localStorage.setItem("kleio-setup-seen", "1");
  // Each section's welcome would cover the screen this clicks through.
  localStorage.setItem("kleio.welcomes", JSON.stringify({ code: "seen" }));
  const callbacks = new Map();
  const eventHandlers = new Map();
  const calls = [];
  let nextId = 1;
  window.__ggCalls = calls;
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { windowLabel: "main", label: "main" },
    },
    plugins: {},
    convertFileSrc: (p) => p,
    transformCallback(cb) {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    unregisterCallback(id) {
      callbacks.delete(id);
    },
    invoke(cmd, args) {
      if (cmd === "plugin:app|version") return Promise.resolve("0.0.0-harness");
      if (cmd === "plugin:event|listen") {
        const name = args?.event;
        const handler = args?.handler;
        if (typeof name === "string" && typeof handler === "number") {
          if (!eventHandlers.has(name)) eventHandlers.set(name, new Set());
          eventHandlers.get(name).add(handler);
        }
        return Promise.resolve(nextId++);
      }
      if (cmd.startsWith("plugin:updater|")) return Promise.reject(new Error("no updates"));
      if (cmd.startsWith("plugin:")) return Promise.resolve(null);
      calls.push({ cmd, args: args ?? null });
      if (cmd === "kleio_api") {
        return Promise.resolve(
          args?.path === "/kleio/health"
            ? { status: 200, body: { ok: true } }
            : { status: 404, body: { error: "not in the harness" } },
        );
      }
      return Promise.resolve(cmd in responses ? responses[cmd] : null);
    },
  };
  // Replays what the shell forwards from the sidecar's event stream.
  window.__ggEmit = (type, data) => {
    for (const id of eventHandlers.get("agent-event") ?? []) {
      callbacks.get(id)?.({ event: "agent-event", id, payload: { type, data: data ?? {} } });
    }
  };
  Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
}

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const address = probe.address();
  assert(address && typeof address !== "string");
  await new Promise((resolve) => probe.close(resolve));
  return address.port;
}

const step = (label) => console.log(`- ${label}`);

async function run(page) {
  const emit = (type, data = {}) => page.evaluate(([t, d]) => window.__ggEmit(t, d), [type, data]);
  const calls = () => page.evaluate(() => window.__ggCalls.map((c) => ({ ...c })));
  const callCount = async (cmd) => (await calls()).filter((c) => c.cmd === cmd).length;
  const prompts = async () =>
    (await calls()).filter((c) => c.cmd === "agent_prompt").map((c) => c.args.text);
  const roundButton = ".rf-bar-row > .rf-send";
  const roundTitle = () => page.getAttribute(roundButton, "title");
  const shot = async (name, options = {}) => {
    const file = path.join(outDir, `${name}.png`);
    await page.screenshot({ path: file, ...options });
    console.log(`  screenshot: ${path.relative(root, file)}`);
  };

  // ── Into a session ────────────────────────────────────────────────────
  const textarea = page.locator(".rf-bar-row textarea.rf-input");
  if (!(await textarea.isVisible().catch(() => false))) {
    // Kleio home → Code → the plus beside the project: a fresh session.
    for (const target of [
      page.getByRole("button", { name: "Code", exact: true }),
      page.getByRole("button", { name: /^New session/ }).first(),
    ]) {
      await target
        .click({ timeout: 3000 })
        .then(() => page.waitForTimeout(600))
        .catch(() => {});
      if (await textarea.isVisible().catch(() => false)) break;
    }
  }
  if (!(await textarea.isVisible().catch(() => false))) {
    await shot("no-composer");
    throw new Error("never reached the composer (see no-composer.png)");
  }
  assert(
    await page.evaluate(() => document.documentElement.classList.contains("platform-ios")),
    "the app should tag <html> platform-ios for an iPhone user agent",
  );

  // ── The bar ───────────────────────────────────────────────────────────
  step("the bar is one line of 44px buttons, and Tools opens from it and the line below");
  const bar = await page.evaluate(() => {
    const row = document.querySelector(".rf-bar-row");
    return {
      page: window.innerWidth,
      right: row.getBoundingClientRect().right,
      buttons: [...row.querySelectorAll("button")].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          name: el.ariaLabel,
          width: r.width,
          height: r.height,
          middle: r.top + r.height / 2,
        };
      }),
      desktop: document.querySelectorAll(".rf-strip, .rf-box-foot").length,
      fontSize: parseFloat(getComputedStyle(row.querySelector("textarea")).fontSize),
      line: document.querySelector(".rf-session-line").textContent,
    };
  });
  console.log(`  ${JSON.stringify(bar)}`);
  assert.equal(bar.buttons[0].name, "Tools");
  assert.equal(bar.buttons.at(-1).name, "Send");
  for (const each of bar.buttons) {
    assert(each.width >= 44 && each.height >= 44, `${each.name} is big enough to press`);
    assert(Math.abs(each.middle - bar.buttons[0].middle) <= 1, `${each.name} is on the one line`);
  }
  assert(bar.right <= bar.page, "the bar stays inside the screen");
  assert.equal(bar.desktop, 0, "the Mac's strip and button row are not here too");
  assert(bar.fontSize >= 16, "iOS zooms the page into smaller type");
  assert.match(bar.line, /High/, "the line under the bar says how hard it thinks");
  await textarea.fill("a draft");
  const toolsSheet = page.getByRole("dialog", { name: "Tools" });
  for (const [index, opener] of [".rf-bar-row > .rf-plus", ".rf-session-line"].entries()) {
    await page.tap(opener);
    await toolsSheet.waitFor({ state: "visible" });
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA"), false);
    if (index === 0) await shot("0-tools");
    await page.keyboard.press("Escape");
    await toolsSheet.waitFor({ state: "detached" });
  }
  assert.equal(await textarea.inputValue(), "a draft", "Tools leaves the draft alone");
  await textarea.fill("");

  step("an older host's cache expiry neither interrupts a draft nor sends /compact");
  const notice = page.getByText(/cache (?:may have )?expired|Compact first|Send anyway/i);
  assert.equal(await notice.count(), 0, "no cache prompt when reconnecting");

  step("with the keyboard up while idle, Return adds a line and sends nothing");
  await textarea.tap();
  await page.keyboard.type("@help is return still a new line?");
  await page.evaluate(() => document.documentElement.classList.add("keyboard-open"));
  await page.keyboard.press("Enter");
  assert.equal(await textarea.inputValue(), "@help is return still a new line?\n");
  assert.equal(await callCount("agent_ken_prompt"), 0, "Return did not send");
  await page.evaluate(() => document.documentElement.classList.remove("keyboard-open"));

  const draft = "Continue where we left off";
  await textarea.fill(draft);
  await emit("cache_expiry", responses.agent_state.cacheExpiry);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(await notice.count(), 0, "no cache prompt after an expiry event");
  assert.equal(await textarea.inputValue(), draft);
  assert.equal(await callCount("agent_prompt"), 0);
  assert.equal(await roundTitle(), "Send");

  // ── A run in flight, like the second screenshot ───────────────────────
  step("seed a run: long reply, four sub-agents, three tool rows");
  await page.tap(roundButton);
  await page.waitForTimeout(250);
  assert.deepEqual(await prompts(), [draft], "Send forwards only the unchanged draft to the coder");
  await emit("run_start");
  await emit("thinking_delta", { text: "…" });
  // The last agent is still working.
  const agents = [
    ["specialists", 37800, 4900, 10500, 8, "closed"],
    ["groups", 43300, 45700, 6900, 10, "closed"],
    ["apps_models", 36700, 4900, 9300, 7, "closed"],
    ["connection_native", 132200, 478600, 10800, 21, "running"],
  ];
  for (const [name, input, cacheRead, output, tools, state] of agents) {
    await emit("subagent_state", {
      agent_id: `sa-${name}`,
      task_name: name,
      state,
      current_activity: state === "running" ? "Read src/kleio/ConnectionPage.tsx" : undefined,
      started_at: 0,
      updated_at: 512000,
      elapsed_ms: 512000,
      turn_count: 6,
      tool_use_count: tools,
      token_usage: { input, output, cacheRead },
    });
  }
  await page.waitForTimeout(400);
  for (const chunk of [
    "I checked the exact navigation wiring in `App.tsx`, the views, how Specialists, ",
    "Groups and Settings render, and the host API types, so the fake data matches what ",
    "the pages really expect. The capture script lives at ",
    "`/var/folders/c4/4h8qvm0s7cj6vfdcc_2368/T/kleio-screens/capture-screenshots.mjs` ",
    "and its notes are at https://github.com/kleio-app/kleio-website/blob/main/docs/",
    "screenshots-inventory-for-the-new-app-and-the-old-one.md\n\n",
    "Now the remaining shapes: the connection page and pairing modal need status, ",
    "devices, offers and Tailscale, plus the entry type the specialist chat renders.",
  ]) {
    await emit("text_delta", { text: chunk });
    await page.waitForTimeout(40);
  }
  for (const [id, name, args, result] of [
    ["t1", "read", { file_path: "scripts/capture-screenshots.mjs" }, "300 lines"],
    ["t2", "read", { file_path: "scripts/capture-screenshots.mjs" }, "345 lines"],
    [
      "t3",
      "bash",
      {
        command:
          'R="/var/folders/c4/4h8qvm0s7cj6vfdcc_2368/T/kleio-screens" && node scripts/capture-screenshots.mjs --out "$R"',
      },
      null,
    ],
  ]) {
    await emit("tool_call_start", { toolCallId: id, name, args });
    await page.waitForTimeout(120);
    if (result !== null) await emit("tool_call_end", { toolCallId: id, result, isError: false });
  }
  await page.waitForTimeout(600);

  // ── Transcript: no sideways scroll; its two lines open to all they hold ─
  step("transcript stays inside its box; the helpers and the work open from one line each");
  const measureLines = () =>
    page.evaluate(() => {
      const transcript = document.querySelector(".transcript");
      const box = transcript.getBoundingClientRect();
      const middle = (el) => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2;
      };
      return {
        scrollWidth: transcript.scrollWidth,
        clientWidth: transcript.clientWidth,
        overflowX: getComputedStyle(transcript).overflowX,
        rowsPastEdge: [
          ...transcript.querySelectorAll(".rf-line, .rf-steps li, .oly-row, .assistant-msg"),
        ]
          .filter((el) => el.getBoundingClientRect().right > box.right + 0.5)
          .map((el) => el.textContent.slice(0, 40)),
        lines: [...transcript.querySelectorAll("button.rf-line")].map((el) => ({
          says: el.querySelector(".rf-line-say").textContent,
          open: el.getAttribute("aria-expanded"),
          height: el.getBoundingClientRect().height,
          // Faces, words, clock and arrow, each against the line's own middle.
          offsets: [...el.children].map(
            (part) => Math.round((middle(part) - middle(el)) * 10) / 10,
          ),
        })),
      };
    });
  const assertInside = (layout) => {
    console.log(
      `  transcript scrollWidth ${layout.scrollWidth} / clientWidth ${layout.clientWidth}, overflow-x ${layout.overflowX}`,
    );
    assert(layout.scrollWidth <= layout.clientWidth, "nothing in the transcript is wider than it");
    assert.deepEqual(layout.rowsPastEdge, [], "no row runs past the transcript's edge");
    assert.equal(layout.overflowX, "hidden");
  };
  const shut = await measureLines();
  assertInside(shut);
  assert.equal(shut.lines.length, 2, "one line for the helpers, one for the work");
  assert.equal(shut.lines[0].says, `${agents.length} helpers, ${agents.length - 1} finished`);
  assert.match(shut.lines[1].says, /^Running /);
  for (const line of shut.lines) {
    console.log(
      `  "${line.says}": ${line.height}px, parts ${line.offsets.join(", ")}px off centre`,
    );
    assert.equal(line.open, "false", `"${line.says}" starts folded`);
    assert(line.height >= 44, `"${line.says}" is big enough to press`);
    for (const off of line.offsets)
      assert(Math.abs(off) <= 1.5, `"${line.says}" sits off its line`);
  }
  assert.equal(await page.locator(".rf-heads img").count(), agents.length);
  assert.equal(await page.locator(".rf-heads img.is-on").count(), 1, "one helper still at work");
  await page.tap(".rf-helpers button.rf-line");
  await page.waitForTimeout(600);
  await page.tap(".rf-working.is-live button.rf-line");
  await page.waitForTimeout(600);
  const opened = await measureLines();
  assertInside(opened);
  assert.deepEqual(
    opened.lines.map((line) => line.open),
    ["true", "true"],
  );
  assert.equal(await page.locator(".oly-row.is-done .oly-check").count(), agents.length - 1);
  assert.equal(await page.locator(".oly-row.is-run .oly-rim").count(), 1);
  assert.equal(await page.locator(".rf-steps li").count(), 3, "every step is listed");
  assert.equal(await page.locator(".rf-steps li.is-running").count(), 1);
  await page.evaluate(() => document.querySelector(".oly-rows").scrollIntoView());
  await page.waitForTimeout(150);
  await shot("0-transcript-rows");

  // ── A wide table: whole words, scrolling in its own card ──────────────
  step("a table wider than the phone keeps its words whole and scrolls in its card");
  await emit("text_delta", { text: TABLE_REPLY });
  await page.waitForTimeout(1200);
  const measureTable = () =>
    page.evaluate(() => {
      const table = document.querySelector(".transcript .markdown table");
      const transcript = document.querySelector(".transcript");
      // A line may break after a hyphen; any other piece of a word drawn on
      // two lines was split.
      const split = [];
      for (const cell of table.querySelectorAll("th, td")) {
        const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const m of node.data.matchAll(/[^\s-]+-?/g)) {
            const range = document.createRange();
            range.setStart(node, m.index);
            range.setEnd(node, m.index + m[0].length);
            const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
            if (lines.size > 1) split.push(m[0]);
          }
        }
      }
      const box = table.getBoundingClientRect();
      const reply = table.closest(".assistant-text").getBoundingClientRect();
      const page = document.documentElement;
      return {
        split,
        typing: table.querySelectorAll(".md-word").length,
        scrolls: table.scrollWidth > table.clientWidth,
        overflowX: getComputedStyle(table).overflowX,
        insideReply: box.left >= reply.left - 0.5 && box.right <= reply.right + 0.5,
        transcriptPans: transcript.scrollWidth > transcript.clientWidth,
        viewport: window.innerWidth,
        pagePans: page.scrollWidth > page.clientWidth,
      };
    });
  const wide = await measureTable();
  console.log(`  ${JSON.stringify(wide)}`);
  console.log(
    `  ${wide.split.length} split words at ${wide.viewport}px; page scrolls sideways: ${wide.pagePans}`,
  );
  assert.equal(wide.typing, 0, "the table finished typing before it was measured");
  assert.deepEqual(wide.split, [], "no word in the table is split across lines");
  assert(wide.scrolls && wide.overflowX === "auto", "the wide table scrolls sideways");
  assert(wide.insideReply, "the table's card stays inside the reply");
  assert(!wide.transcriptPans, "the table scrolls, not the transcript");
  assert(!wide.pagePans, "the page never scrolls sideways");
  await page.evaluate(() =>
    document.querySelector(".transcript .markdown table").scrollIntoView({ block: "center" }),
  );
  await page.waitForTimeout(150);
  await shot("0-table");
  // Control: the reply's `word-break: break-word` back on the cells.
  const breakWords = await page.addStyleTag({
    content: ".markdown :is(th, td), .markdown :is(th, td) code { word-break: break-word; }",
  });
  const squeezed = await measureTable();
  console.log(`  control: ${squeezed.split.length} split words, scrolls ${squeezed.scrolls}`);
  assert(squeezed.split.length > 0, "the control should split words");
  await breakWords.evaluate((style) => style.remove());
  await page.evaluate(() => {
    const transcript = document.querySelector(".transcript");
    transcript.scrollTop = transcript.scrollHeight;
  });

  // ── The @help mention ────────────────────────────────────────────────────
  step("typing @help addresses the draft and keeps the input focused");
  assert.equal(await roundTitle(), "Stop the run", "an empty draft mid-run keeps Stop");
  await textarea.tap();
  await page.keyboard.type("@help ");
  await page.locator(".ken-input-highlight").waitFor({ state: "visible" });
  assert.equal(await textarea.inputValue(), "@help ");
  assert(
    await page.evaluate(() => document.activeElement?.matches("textarea.rf-input") ?? false),
    "the helper mention should leave the cursor in the input",
  );
  assert.equal(await roundTitle(), "Send");
  assert.equal(await callCount("agent_ken_prompt"), 0, "the mention alone asks nothing");
  await page.keyboard.type(QUESTION);
  await page.waitForTimeout(300);

  // ── Caret vs the visible text ─────────────────────────────────────────
  step("the caret lands at the end of the visible @help text");
  const measure = () =>
    page.evaluate(() => {
      const ta = document.querySelector("textarea.rf-input");
      const overlay = document.querySelector(".ken-input-highlight");
      const cs = getComputedStyle(ta);
      // Where the textarea draws its caret: mirror it from ITS OWN computed
      // style (not the overlay's rules) and measure the end of the draft.
      const mirror = document.createElement("div");
      for (const p of [
        "boxSizing",
        "width",
        "paddingTop",
        "paddingRight",
        "paddingBottom",
        "paddingLeft",
        "borderTopWidth",
        "borderRightWidth",
        "borderBottomWidth",
        "borderLeftWidth",
        "borderStyle",
        "fontFamily",
        "fontSize",
        "fontWeight",
        "fontStyle",
        "fontStretch",
        "fontKerning",
        "fontVariantLigatures",
        "fontFeatureSettings",
        "lineHeight",
        "letterSpacing",
        "wordSpacing",
        "textTransform",
        "textIndent",
        "tabSize",
        "whiteSpace",
        "overflowWrap",
        "wordBreak",
      ]) {
        mirror.style[p] = cs[p];
      }
      const r = ta.getBoundingClientRect();
      Object.assign(mirror.style, {
        position: "fixed",
        left: `${r.left}px`,
        top: `${r.top - ta.scrollTop}px`,
        height: "auto",
        visibility: "hidden",
      });
      mirror.textContent = ta.value.slice(0, ta.selectionEnd);
      const marker = document.createElement("span");
      marker.textContent = "\u200b";
      mirror.append(marker);
      document.body.append(mirror);
      const caret = marker.getBoundingClientRect();
      mirror.remove();
      // Where the overlay's visible text ends.
      const walker = document.createTreeWalker(overlay, NodeFilter.SHOW_TEXT);
      let last = null;
      while (walker.nextNode()) last = walker.currentNode;
      const range = document.createRange();
      range.setStart(last, last.length);
      range.collapse(true);
      const end = range.getBoundingClientRect();
      const lh = parseFloat(cs.lineHeight);
      return {
        textareaFont: cs.fontSize,
        overlayFont: getComputedStyle(overlay).fontSize,
        textareaLines: Math.round((ta.scrollHeight - parseFloat(cs.paddingTop) * 2) / lh),
        overlayLines: Math.round((overlay.scrollHeight - parseFloat(cs.paddingTop) * 2) / lh),
        dx: Math.round((caret.left - end.left) * 10) / 10,
        dy: Math.round((caret.top + caret.height / 2 - (end.top + end.height / 2)) * 10) / 10,
        caretX: Math.round(caret.left - r.left),
        width: Math.round(r.width),
      };
    });
  const aligned = await measure();
  console.log(`  fixed:   ${JSON.stringify(aligned)}`);
  assert.equal(aligned.overlayFont, aligned.textareaFont, "overlay and textarea share a size");
  assert.equal(aligned.overlayLines, aligned.textareaLines, "overlay wraps like the textarea");
  assert(aligned.textareaLines >= 2, "the draft should wrap for this check to mean anything");
  assert(Math.abs(aligned.dx) <= 1.5 && Math.abs(aligned.dy) <= 1.5, "caret at the text's end");
  assert(aligned.caretX > 8 && aligned.caretX < aligned.width - 8, "caret mid-line, not wrapped");
  // Control: the overlay at the desktop's 15px (the bug) puts the caret elsewhere.
  const desktopSize = await page.addStyleTag({
    content: "html.platform-ios .ken-input-highlight { font-size: 15px !important; }",
  });
  const control = await measure();
  console.log(`  control: ${JSON.stringify(control)}`);
  assert(
    Math.abs(control.dx) > 1.5 || Math.abs(control.dy) > 1.5,
    "the control should miss, or this check proves nothing",
  );
  await desktopSize.evaluate((el) => el.remove());
  await page.waitForTimeout(100);
  assert.deepEqual(await measure(), aligned, "control style removed");
  // The caret blinks: two frames half a blink apart, one of them shows it.
  await shot("1-caret-mid-line-a", { caret: "initial" });
  await page.waitForTimeout(530);
  await shot("1-caret-mid-line-b", { caret: "initial" });
  // The textarea's own glyphs in red over the highlight: they should coincide.
  await page.evaluate(() => {
    document.querySelector("textarea.rf-input").style.color = "rgba(255, 40, 40, 0.85)";
  });
  await shot("2-textarea-over-highlight", {
    clip: await page.locator(".rf-box").boundingBox(),
  });
  await page.evaluate(() => {
    document.querySelector("textarea.rf-input").style.color = "";
  });

  // ── Mid-run send ──────────────────────────────────────────────────────
  step("mid-run, the round button sends the @help question to the helper");
  assert.equal(await roundTitle(), "Send", "a @help question mid-run turns Stop into Send");
  const cancelsBefore = await callCount("agent_cancel");
  await page.tap(roundButton);
  await page.waitForTimeout(300);
  const kenPrompts = (await calls()).filter((c) => c.cmd === "agent_ken_prompt");
  assert.equal(kenPrompts.length, 1, "exactly one helper prompt went out");
  assert.deepEqual(kenPrompts[0].args, { text: QUESTION });
  assert.equal(await callCount("agent_cancel"), cancelsBefore, "the run was not cancelled");
  assert.equal(await callCount("agent_prompt"), 1, "nothing was queued for the coder");
  assert.equal(await textarea.inputValue(), "", "the draft cleared");
  assert.equal(await roundTitle(), "Stop the run", "the build is still running");
  console.log(`  agent_ken_prompt ${JSON.stringify(kenPrompts[0].args)}`);
  await shot("3-after-muse-send");

  step("with the keyboard up mid-run, Return queues the draft without stopping");
  const followUp = "also retake the dark screenshots";
  await textarea.fill(followUp);
  await page.evaluate(() => document.documentElement.classList.add("keyboard-open"));
  assert.equal(await roundTitle(), "Send");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  assert.deepEqual(await prompts(), [draft, followUp]);
  assert.equal(await callCount("agent_cancel"), cancelsBefore);
  assert.equal(await textarea.inputValue(), "");
  await page.evaluate(() => document.documentElement.classList.remove("keyboard-open"));

  // ── Empty draft still stops ───────────────────────────────────────────
  step("with an empty draft, the round button still stops the run");
  await page.waitForTimeout(100);
  assert.equal(await roundTitle(), "Stop the run");
  await page.tap(roundButton);
  await page.waitForTimeout(300);
  assert.equal(await callCount("agent_cancel"), cancelsBefore + 1, "agent_cancel went out");
  assert.equal(await callCount("agent_ken_prompt"), 1);
}

await mkdir(outDir, { recursive: true });
let server = null;
let url = process.env.GG_PHONE_URL;
if (!url) {
  const port = await freePort();
  server = await createServer({
    root,
    logLevel: "error",
    // A file saved mid-check must not reload the page under it.
    server: { host: "127.0.0.1", port, strictPort: true, hmr: false, watch: null },
  });
  await server.listen();
  url = `http://127.0.0.1:${port}/`;
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: IPHONE_UA,
  });
  await context.addInitScript(fakeTauri, { responses });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`  [pageerror] ${String(e).slice(0, 200)}`));
  await page.goto(url, { waitUntil: "load" });
  // A cold Vite cache can reload the page once while it optimises deps; let
  // that happen, then start from a clean load.
  await page.waitForTimeout(2500);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1500);
  await run(page);
  console.log("\nphone composer: all checks passed");
} finally {
  await browser.close();
  await server?.close();
}
