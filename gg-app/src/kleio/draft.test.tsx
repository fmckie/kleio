// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepDraft, keptDraft, useKeptDraft } from "./draft";

function Box({ chat, sendAt }: { chat: string | null; sendAt?: string }): React.ReactElement {
  const [text, setText] = useState("");
  const [begun, setBegun] = useState(false);
  const sent = useKeptDraft(begun ? null : chat, text, setText);
  const send = (): void => {
    sent();
    setText("");
    setBegun(true);
  };
  // The earliest a press can land: the words are in the box, and React has more still to run.
  useLayoutEffect(() => {
    if (text && text === sendAt) send();
  });
  return (
    <>
      <textarea aria-label="box" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" onClick={send}>
        Send
      </button>
    </>
  );
}
/** One box for every chat, as in the app: leaving a chat empties it in the same update. */
function SharedBox(): React.ReactElement {
  const [chat, setChat] = useState<string | null>("a");
  const [text, setText] = useState("");
  useKeptDraft(chat, text, setText);
  const leave = (): void => {
    setChat(null);
    setText("");
  };
  return (
    <>
      <textarea aria-label="box" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" onClick={leave}>
        Leave
      </button>
      <button type="button" onClick={() => setChat("a")}>
        Open a
      </button>
      <button type="button" onClick={() => setChat("b")}>
        Open b
      </button>
    </>
  );
}
const box = (): HTMLTextAreaElement => screen.getByRole("textbox", { name: "box" });
const write = (value: string): boolean => fireEvent.change(box(), { target: { value } });
const press = (name: string): boolean => fireEvent.click(screen.getByRole("button", { name }));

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

  it("isn't kept when it's sent the moment it is back in the box", () => {
    keepDraft("new", "send me");
    render(<Box chat="new" sendAt="send me" />);
    expect(box().value).toBe("");
    expect(keptDraft("new")).toBe("");
    vi.advanceTimersByTime(400);
    expect(keptDraft("new")).toBe("");
  });

  it("stays kept when it's put back and left unsent", () => {
    keepDraft("a", "half a thought");
    const { unmount } = render(<Box chat="a" />);
    expect(box().value).toBe("half a thought");
    unmount();
    expect(keptDraft("a")).toBe("half a thought");
    render(<Box chat="a" />);
    vi.advanceTimersByTime(400);
    expect(box().value).toBe("half a thought");
    expect(keptDraft("a")).toBe("half a thought");
  });

  it("stays with its own chat when one box serves them all", () => {
    render(<SharedBox />);
    write("for A");
    press("Leave");
    expect(keptDraft("a")).toBe("for A");
    press("Open b");
    expect(box().value).toBe("");
    write("for B");
    press("Leave");
    press("Open a");
    expect(box().value).toBe("for A");
    press("Leave");
    press("Open b");
    expect(box().value).toBe("for B");
    expect(keptDraft("a")).toBe("for A");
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
