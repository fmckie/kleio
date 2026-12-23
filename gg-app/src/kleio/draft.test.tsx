// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepDraft, keptDraft, useKeptDraft } from "./draft";

function Box({ chat }: { chat: string | null }): React.ReactElement {
  const [text, setText] = useState("");
  const [begun, setBegun] = useState(false);
  const sent = useKeptDraft(begun ? null : chat, text, setText);
  return (
    <>
      <textarea aria-label="box" value={text} onChange={(e) => setText(e.target.value)} />
      <button
        type="button"
        onClick={() => {
          sent();
          setText("");
          setBegun(true);
        }}
      >
        Send
      </button>
    </>
  );
}
const box = (): HTMLTextAreaElement => screen.getByRole("textbox", { name: "box" });
const write = (value: string): boolean => fireEvent.change(box(), { target: { value } });

beforeEach(() => {
  vi.useFakeTimers();
  const held = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => held.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("what you were writing", () => {
  it("is there again after the app was ended without warning", () => {
    render(<Box chat="a" />);
    write("half a thought");
    vi.advanceTimersByTime(400);
    // Nothing was unmounted: iOS just ended it.
    expect(keptDraft("a")).toBe("half a thought");
    cleanup();
    render(<Box chat="a" />);
    expect(box().value).toBe("half a thought");
  });

  it("is saved at once when the app goes to the background", () => {
    render(<Box chat="a" />);
    write("quick");
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    hidden.mockRestore();
    expect(keptDraft("a")).toBe("quick");
  });

  it("belongs to its own chat", () => {
    const { rerender } = render(<Box key="a" chat="a" />);
    write("for A");
    rerender(<Box key="b" chat="b" />);
    expect(box().value).toBe("");
    rerender(<Box key="a" chat="a" />);
    expect(box().value).toBe("for A");
  });

  it("is forgotten once it's sent or cleared", () => {
    render(<Box chat="a" />);
    write("send me");
    vi.advanceTimersByTime(400);
    write("");
    vi.advanceTimersByTime(400);
    expect(localStorage.getItem("kleio.drafts")).toBe("{}");
  });

  it("isn't kept when the first message changes which chat this is", () => {
    render(<Box chat="new" />);
    write("send me");
    vi.advanceTimersByTime(400);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(keptDraft("new")).toBe("");
  });

  it("never replaces what is already in the box", () => {
    keepDraft("a", "older");
    const { rerender } = render(<Box chat={null} />);
    write("newer");
    rerender(<Box chat="a" />);
    expect(box().value).toBe("newer");
  });

  it("keeps the latest chats only, and survives storage it can't read", () => {
    localStorage.setItem("kleio.drafts", "not json");
    for (let i = 0; i < 45; i++) {
      vi.advanceTimersByTime(1000);
      keepDraft(`chat ${i}`, "x");
    }
    expect(keptDraft("chat 0")).toBe("");
    expect(keptDraft("chat 44")).toBe("x");
  });
});
