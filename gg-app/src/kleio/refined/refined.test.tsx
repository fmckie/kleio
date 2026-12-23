// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { EMBLEM_NAMES, emblemFor } from "./emblems";
import { Fold } from "./Fold";
import { placePanel, Popover } from "./Popover";
import { rise } from "./rise";
import { Segmented } from "./Segmented";
import { SideDock, SideDockButton, SideKeepButton, useSideDock } from "./SideDock";

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
  });
});
afterEach(() => {
  cleanup();
  document.documentElement.className = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const escape = (el: Element = document.activeElement ?? document.body): void => {
  fireEvent.keyDown(el, { key: "Escape" });
};

describe("Fold", () => {
  it("builds what is inside only once it is opened, and keeps it out of reach while shut", () => {
    const load = vi.fn(() => null);
    const Inside = (): React.ReactElement => {
      load();
      return <a href="#x">Last message</a>;
    };
    render(
      <Fold name="More about Budget">
        <Inside />
      </Fold>,
    );
    const button = screen.getByRole("button", { name: "More about Budget" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const link = screen.getByText("Last message");
    expect(link.closest("[inert]")).toBeNull();
    expect(document.getElementById(button.getAttribute("aria-controls")!)?.contains(link)).toBe(
      true,
    );
    fireEvent.click(button);
    expect(screen.getByText("Last message").closest("[inert]")).not.toBeNull();
  });

  it("can be held open from outside", () => {
    const change = vi.fn();
    render(
      <Fold label="Show 3 earlier" open onOpenChange={change}>
        <p>Old</p>
      </Fold>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show 3 earlier" }));
    expect(change).toHaveBeenCalledWith(false);
    expect(screen.getByText("Old").closest("[inert]")).toBeNull();
  });
});

describe("Segmented", () => {
  it("moves between its choices with the arrow keys, Home and End, past any it can't take", () => {
    const change = vi.fn();
    function Four(): React.ReactElement {
      const [value, setValue] = useState("a");
      return (
        <Segmented
          label="Show"
          options={[
            { value: "a", label: "One" },
            { value: "b", label: "Two", disabled: true },
            { value: "c", label: "Three" },
            { value: "d", label: "Four" },
          ]}
          value={value}
          onChange={(next) => {
            change(next);
            setValue(next);
          }}
        />
      );
    }
    render(<Four />);
    const go = (key: string): string | null | undefined => {
      fireEvent.keyDown(document.activeElement as Element, { key });
      const on = screen.getByRole("button", { pressed: true });
      expect(document.activeElement).toBe(on);
      return on.textContent;
    };
    screen.getByRole("button", { name: "One" }).focus();
    expect(["ArrowRight", "End", "ArrowRight", "ArrowLeft", "Home", "ArrowLeft"].map(go)).toEqual([
      "Three",
      "Four",
      "Four",
      "Three",
      "One",
      "One",
    ]);
    expect(change.mock.calls.map(([next]) => next as string)).toEqual(["c", "d", "c", "a"]);
  });

  it("says which choice is made, and reports only a new one", () => {
    const change = vi.fn();
    render(
      <Segmented
        label="Show"
        options={[
          { value: "a", label: "Specialists" },
          { value: "b", label: "Groups" },
          { value: "c", label: "Later", disabled: true },
        ]}
        value="a"
        onChange={change}
      />,
    );
    expect(screen.getByRole("group", { name: "Show" })).toBeTruthy();
    const [a, b, c] = screen.getAllByRole("button");
    expect(a!.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(a!);
    fireEvent.click(c!);
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(b!);
    expect(change).toHaveBeenCalledWith("b");
  });
});

describe("Popover", () => {
  const Radio = (): React.ReactElement => (
    <Popover label="Radio" trigger={(props) => <button {...props}>Open radio</button>}>
      {(close) => <button onClick={close}>Play</button>}
    </Popover>
  );

  it("opens at its button, takes focus and gives it back on Escape", () => {
    const page = vi.fn();
    document.addEventListener("keydown", page);
    render(<Radio />);
    const button = screen.getByRole("button", { name: "Open radio" });
    button.focus();
    fireEvent.click(button);
    const panel = screen.getByRole("dialog", { name: "Radio" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(panel.getAttribute("aria-modal")).toBeNull();
    escape();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(button);
    // The page never hears it, so the same press can't also stop a run.
    expect(page).not.toHaveBeenCalled();
    document.removeEventListener("keydown", page);
  });

  it("closes on a press outside, on its own button and when what is inside says so", () => {
    render(
      <>
        <Radio />
        <p>Elsewhere</p>
      </>,
    );
    const button = screen.getByRole("button", { name: "Open radio" });
    fireEvent.click(button);
    fireEvent.pointerDown(screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).not.toBeNull();
    fireEvent.pointerDown(screen.getByText("Elsewhere"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(button);
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is a modal sheet on the iPhone", () => {
    document.documentElement.classList.add("platform-ios");
    render(<Radio />);
    fireEvent.click(screen.getByRole("button", { name: "Open radio" }));
    const panel = screen.getByRole("dialog", { name: "Radio" });
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect(panel.classList.contains("is-sheet")).toBe(true);
  });

  it("leaves Escape to a modal opened above it", () => {
    render(
      <>
        <Radio />
        <div role="dialog" aria-modal="true" aria-label="Sure?">
          <button>Yes</button>
        </div>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open radio" }));
    escape(screen.getByRole("button", { name: "Yes" }));
    expect(screen.getByRole("dialog", { name: "Radio" })).toBeTruthy();
  });

  it("goes under its button, over it when there is more room there, and stays on the page", () => {
    const page = { width: 1000, height: 800 };
    const panel = { width: 320, height: 300 };
    expect(placePanel({ left: 100, top: 40, width: 40, height: 40 }, panel, page)).toMatchObject({
      left: 100,
      top: 88,
      up: false,
    });
    expect(placePanel({ left: 950, top: 740, width: 40, height: 40 }, panel, page)).toMatchObject({
      left: 668,
      top: 432,
      up: true,
    });
    // Taller than either side: it takes the bigger one, and scrolls.
    const tall = placePanel(
      { left: 100, top: 500, width: 40, height: 40 },
      { width: 320, height: 2000 },
      page,
    );
    expect(tall).toMatchObject({ top: 12, maxHeight: 480, up: true });
  });
});

describe("SideDock", () => {
  function Page({ fits = true, busy }: { fits?: boolean; busy?: () => boolean }) {
    const dock = useSideDock({ side: "left", label: "Chats", fits, busy });
    return (
      <>
        <SideDock dock={dock}>
          <SideKeepButton dock={dock} />
          <button>Budget</button>
        </SideDock>
        <main>
          <SideDockButton dock={dock} />
          <p>The page</p>
        </main>
      </>
    );
  }
  const side = (): HTMLElement =>
    screen.getByRole("complementary", { name: "Chats", hidden: true });
  const inside = (): Element => side().firstElementChild!;

  it("stays as it was left, on this device", () => {
    const { unmount } = render(<Page />);
    expect(side().className).toContain("is-open");
    fireEvent.click(screen.getByRole("button", { name: "Tuck away: chats" }));
    expect(side().className).not.toMatch(/is-open|is-over/);
    expect(inside().hasAttribute("inert")).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show chats" }));
    unmount();
    render(<Page />);
    expect(side().className).not.toContain("is-open");
    fireEvent.click(screen.getByRole("button", { name: "Show chats" }));
    expect(side().className).toContain("is-open");
    expect(JSON.parse(storage.get("kleio.sides")!)).toEqual({ left: true });
  });

  it("floats over a page with no room for it, and Escape or a press outside closes it", () => {
    const page = vi.fn();
    document.addEventListener("keydown", page);
    render(<Page fits={false} />);
    const show = screen.getByRole("button", { name: "Show chats" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(show);
    expect(side().className).toContain("is-over");
    escape(screen.getByRole("button", { name: "Budget" }));
    expect(side().className).not.toContain("is-over");
    expect(document.activeElement).toBe(show);
    expect(page).not.toHaveBeenCalled();
    fireEvent.click(show);
    fireEvent.pointerDown(screen.getByText("The page"));
    expect(side().className).not.toContain("is-over");
    // Being closed for want of room is not what was asked for.
    expect(storage.get("kleio.sides")).toBeUndefined();
    document.removeEventListener("keydown", page);
  });

  it("shows itself while a mouse rests at its edge, and leaves with it unless it is in use", () => {
    vi.useFakeTimers();
    storage.set("kleio.sides", JSON.stringify({ left: false }));
    let using = true;
    render(<Page busy={() => using} />);
    const show = screen.getByRole("button", { name: "Show chats" });
    fireEvent.pointerEnter(show, { pointerType: "touch" });
    act(() => void vi.advanceTimersByTime(500));
    expect(side().className).not.toContain("is-over");
    fireEvent.pointerEnter(show, { pointerType: "mouse" });
    act(() => void vi.advanceTimersByTime(500));
    expect(side().className).toContain("is-over");
    expect(screen.getByRole("button", { name: "Keep open: chats" })).toBeTruthy();
    fireEvent.pointerLeave(inside(), { pointerType: "mouse" });
    act(() => void vi.advanceTimersByTime(500));
    expect(side().className).toContain("is-over");
    using = false;
    fireEvent.pointerLeave(inside(), { pointerType: "mouse" });
    act(() => void vi.advanceTimersByTime(500));
    expect(side().className).not.toContain("is-over");
  });

  it("copes with a store that can't be read or written", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("no");
      },
      setItem: () => {
        throw new Error("no");
      },
    });
    render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "Tuck away: chats" }));
    expect(side().className).not.toContain("is-open");
  });
});

describe("emblems", () => {
  it("gives a project the same one every time, however its path ends", () => {
    expect(emblemFor("/work/aurora")).toBe(emblemFor("/work/aurora/"));
    const given = new Set(Array.from({ length: 60 }, (_, i) => emblemFor(`/work/project-${i}`)));
    expect([...given].sort()).toEqual([...EMBLEM_NAMES].sort());
  });
});

describe("rise", () => {
  it("moves nothing when less motion was asked for", () => {
    const el = document.createElement("p");
    el.animate = vi.fn();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    rise([el]);
    expect(el.animate).not.toHaveBeenCalled();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    rise([el, el], { gap: 10, wait: 5 });
    expect(vi.mocked(el.animate).mock.calls.map(([, o]) => (o as { delay: number }).delay)).toEqual(
      [5, 15],
    );
  });
});

function Held(): React.ReactElement {
  const [value, setValue] = useState<"a" | "b">("a");
  return (
    <Segmented
      label="Held"
      options={[
        { value: "a", label: "One" },
        { value: "b", label: "Two" },
      ]}
      value={value}
      onChange={setValue}
    />
  );
}
it("moves its mark with the choice", () => {
  render(<Held />);
  fireEvent.click(screen.getByRole("button", { name: "Two" }));
  expect(screen.getByRole("button", { name: "Two" }).getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector<HTMLElement>(".rf-seg-mark")!.style.opacity).toBe("1");
});
