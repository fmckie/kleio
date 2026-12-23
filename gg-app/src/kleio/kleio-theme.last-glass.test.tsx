// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { AttachmentBar } from "../AttachmentBar";
import { ReferencedFiles } from "../ReferencedFiles";
import { SlashMenu } from "../SlashMenu";
import { TranscriptJump } from "../placeholder/TranscriptJump";
import themeCss from "./kleio-theme.css?raw";
import popupsCss from "./refined/work/popups.css?raw";

// The attachment bar's imports reach agent.ts, which reads the current window at load.
vi.mock("../agent", () => ({ openImageDataUrl: vi.fn() }));

const SESSION = "html:root .app.app-session";
const none = (): void => undefined;

/** The stylesheet's section for a session's last glass, up to the next one. */
function lastGlassCss(): string {
  const from = themeCss.indexOf("/* ── A session's last glass ──");
  return themeCss.slice(from, themeCss.indexOf("/* ── The Checklist ──", from));
}

// jsdom has no layout, so no scrollIntoView: the slash menu calls it.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("platform-ios");
});

/** The parts as App.tsx and Composer.tsx nest them under the session's root. */
function mountSession(): void {
  render(
    <div className="app app-session">
      <div className="transcript-frame">
        <div className="transcript" />
        <TranscriptJump
          away
          hasNew
          askAt="below"
          onScrollToBottom={none}
          onJumpToNew={none}
          onJumpToAsk={none}
        />
      </div>
      <div className="inputwrap">
        <SlashMenu
          commands={[{ name: "commit", aliases: [], description: "Commit staged work" }]}
          activeIndex={0}
          onSelect={none}
          onHover={none}
        />
        <AttachmentBar
          attachments={
            [{ id: 1, name: "notes.pdf", kind: "file", mimeType: "application/pdf" }] as never
          }
          onRemove={none}
        />
        <ReferencedFiles paths={["src/App.tsx"]} onRemove={none} />
      </div>
    </div>,
  );
}

describe("a session's last glass", () => {
  it("is drawn in the session's palette, with no glass", () => {
    const css = lastGlassCss();
    const used = new Set(css.match(/--kleio-[a-z0-9-]+/g));
    expect(used.size).toBeGreaterThan(3);
    for (const name of used) expect(themeCss, name).toContain(`  ${name}: `);
    expect(css).not.toMatch(/liquid-rim|blur\(|var\(--glass/);
  });

  it("draws the jump buttons as bounded flat buttons", () => {
    mountSession();
    const jump = document.querySelector(".placeholder-jump > .btn");
    expect(jump?.matches(`${SESSION} > .transcript-frame > .placeholder-jump > .btn`)).toBe(true);
    expect(lastGlassCss()).toContain(
      `${SESSION} > .transcript-frame > .placeholder-jump > .btn {\n  --glass-hover-scale: 1;\n  --glass-press-scale: 1;\n  min-height: 28px;\n  padding: 0 12px;\n  border: 1px solid var(--kleio-edge);\n  border-radius: 3px;`,
    );
  });

  it("leaves the slash menu and the file chips to the refined message box", () => {
    mountSession();
    for (const [name, look] of [
      ["rf-typed", "background: var(--rf-raised);"],
      ["rf-attach", "background: var(--rf-wash);"],
      ["rf-ref", "background: var(--rf-wash);"],
    ] as const) {
      const part = document.querySelector(`.inputwrap .${name}`);
      expect(part, name).toBeTruthy();
      // Nothing set inline, so the stylesheet alone decides the look.
      expect(part?.getAttribute("style"), name).toBeNull();
      const from = popupsCss.indexOf(`\n.${name} {`) + 1 || popupsCss.indexOf(`\n.${name},\n`) + 1;
      expect(from, name).toBeGreaterThan(0);
      expect(popupsCss.slice(from, popupsCss.indexOf("}", from)), name).toContain(look);
    }
    expect(document.querySelector(".slash-menu, .attach-chip, .mention-chip")).toBeNull();
    expect(popupsCss).not.toMatch(/liquid-rim|blur\(|var\(--glass/);
    expect(lastGlassCss()).toContain(
      `${SESSION} > .transcript-frame > .transcript .user-file-chip {`,
    );
  });

  it("draws the iPhone's session the same", () => {
    document.documentElement.classList.add("platform-ios");
    mountSession();
    expect(
      document
        .querySelector(".placeholder-jump > .btn")
        ?.matches(`${SESSION} > .transcript-frame > .placeholder-jump > .btn`),
    ).toBe(true);
  });
});
