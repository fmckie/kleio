// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { WELCOME_SECTIONS } from "../welcomeSeen";
import { SCENE_H, Stage } from "./art";
import { WELCOMES } from "./content";
import { SCENES, SETTLED } from "./scenes";
import { Welcome } from "./Welcome";

/** A 2D context that takes every call, and counts what is painted. */
function paper(): { ctx: CanvasRenderingContext2D; painted: () => number } {
  let painted = 0;
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (kept, key: string) => {
      if (key in kept) return kept[key];
      if (key === "createImageData" || key === "getImageData")
        return (...a: number[]) => {
          const [w = 1, h = 1] = a.slice(-2);
          return { data: new Uint8ClampedArray(w * h * 4) };
        };
      return (...a: unknown[]) => {
        if (key === "fillRect" || key === "putImageData") painted++;
        if (a.some((v) => typeof v === "number" && !Number.isFinite(v)))
          throw new Error(`${key} got ${String(a)}`);
      };
    },
    set: (kept, key: string, value) => {
      if (key === "fillStyle" && !/^#[0-9a-f]{6}$/.test(String(value)))
        throw new Error(`not a colour: ${String(value)}`);
      kept[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, painted: () => painted };
}

beforeEach(() => {
  vi.stubGlobal("Path2D", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Welcome", () => {
  it.each(WELCOME_SECTIONS)("introduces %s by its plate and headline", (section) => {
    const onStart = vi.fn();
    render(<Welcome section={section} onStart={onStart} onClose={vi.fn()} />);
    const { plate, title, body, start, examples } = WELCOMES[section];
    const dialog = screen.getByRole("dialog", { name: `${plate} ${title}`, description: body });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(examples.length);
    const main = within(dialog).getByRole("button", { name: start });
    expect(document.activeElement).toBe(main);
    fireEvent.click(main);
    expect(onStart).toHaveBeenCalledOnce();
  });

  it("opens an example for editing, and hands over the words as they were left", () => {
    const onPick = vi.fn();
    const onStart = vi.fn();
    render(<Welcome section="goals" onStart={onStart} onPick={onPick} onClose={vi.fn()} />);
    const [first, second] = WELCOMES.goals.examples;
    fireEvent.click(screen.getByRole("button", { name: first!.say }));
    const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your words" });
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe(first!.say);
    expect(onPick).not.toHaveBeenCalled();
    // The other ideas are out of reach until they are asked for.
    expect(screen.getByText(second!.say).closest("li")?.hasAttribute("inert")).toBe(true);

    fireEvent.change(field, { target: { value: "  " } });
    expect(screen.getByRole("button", { name: "Start with this" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.change(field, { target: { value: "Get search under a second " } });
    fireEvent.click(screen.getByRole("button", { name: "Start with this" }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith("Get search under a second", first);
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(onPick).toHaveBeenCalledOnce();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("goes back to the ideas on Escape before it closes, keeping what was written", () => {
    const onClose = vi.fn();
    render(<Welcome section="chat" onStart={vi.fn()} onPick={vi.fn()} onClose={onClose} />);
    const [first] = WELCOMES.chat.examples;
    fireEvent.click(screen.getByRole("button", { name: first!.say }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Read these two" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: first!.say }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Read these two");
    fireEvent.click(screen.getByRole("button", { name: "Other ideas" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("comes back with news in place of the introduction", () => {
    const open = vi.fn();
    const onStart = vi.fn();
    const news = {
      title: "A goal needs you",
      body: "Two goals have moved on.",
      items: [{ key: "g", title: "Flaky tests", detail: "Stopped", act: "Look", open }],
      more: 2,
      go: "Open Flaky tests",
    };
    render(<Welcome section="goals" news={news} onStart={onStart} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", {
      name: "Goals A goal needs you",
      description: "Two goals have moved on.",
    });
    expect(within(dialog).getByText("Since you were last here")).toBeDefined();
    expect(within(dialog).getByText("And 2 more, in the list behind this.")).toBeDefined();
    expect(within(dialog).queryByText(WELCOMES.goals.examples[0]!.say)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Flaky tests/ }));
    expect(open).toHaveBeenCalledOnce();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open Flaky tests" }));
    expect(onStart).toHaveBeenCalledOnce();
  });

  it("closes only when left", () => {
    const onClose = vi.fn();
    render(<Welcome section="goals" onStart={vi.fn()} onPick={vi.fn()} onClose={onClose} />);

    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Look around first" }));
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseDown(document.querySelector(".welcome-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it("only offers goal names the form takes", () => {
    for (const { name } of WELCOMES.goals.examples) {
      expect(name).toBeTruthy();
      expect(name!.length).toBeLessThanOrEqual(15);
    }
  });
});

describe("the scenes", () => {
  // The iPhone's width and the Mac's, in art pixels.
  it.each([184, 260])("paint every moment of each story, %i wide", (width) => {
    for (const section of [...WELCOME_SECTIONS, "update"] as const) {
      const { ctx, painted } = paper();
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(ctx as never);
      const stage = Stage.on(document.createElement("canvas"), width, SCENE_H);
      for (let t = 0; t < SETTLED[section] + 5; t += 0.25) {
        const before = painted();
        SCENES[section](stage!, t);
        expect(painted(), `${section} at ${t}s`).toBeGreaterThan(before);
      }
    }
  });
});
