// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelOption } from "../../../agent";
import { ModelButton, ModelPicker, sizeWords, type ModelPickerProps } from "./ModelPicker";

vi.mock("../../../agent", () => ({ cycleThinking: vi.fn() }));

const MODELS: ModelOption[] = [
  {
    id: "claude-sonnet-5",
    name: "Claude Sonnet 5",
    provider: "anthropic",
    contextWindow: 1_000_000,
  },
  {
    id: "claude-opus-5-fast",
    name: "Claude Opus 5 Fast",
    provider: "anthropic",
    billing: {
      label: "bills usage credits",
      detail: "Fast mode bills your Claude usage credits, never your plan's included usage.",
      paid: true,
      standardModel: "claude-sonnet-5",
    },
  },
  { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", provider: "openai" },
  {
    id: "local/ollama/gemma4:e2b",
    name: "gemma4:e2b",
    provider: "local",
    local: true,
    endpoint: "Ollama",
    supportsTools: true,
    contextWindow: 8192,
    contextWindowKnown: false,
  },
  {
    id: "local/ollama/tiny",
    name: "tiny",
    provider: "local",
    local: true,
    endpoint: "Ollama",
    supportsTools: false,
  },
];

const phone = (on: boolean) => document.documentElement.classList.toggle("platform-ios", on);
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  phone(false);
});

function open(overrides: Partial<ModelPickerProps> = {}) {
  const props = {
    models: MODELS,
    currentModel: "claude-sonnet-5",
    thinkingLevel: "low" as string | null,
    thinkingLevels: ["low", "medium", "high"] as readonly string[],
    busy: false,
    onUseModel: vi.fn(),
    onThinking: vi.fn(),
    ...overrides,
  };
  const view = render(<ModelPicker {...props} />);
  const list = () => within(screen.getByRole("group", { name: "Models" }));
  return {
    ...view,
    props,
    list,
    rows: () => list().queryAllByRole<HTMLButtonElement>("button"),
    row: (name: string | RegExp) => list().getByRole<HTMLButtonElement>("button", { name }),
    search: () => screen.getByRole<HTMLInputElement>("searchbox", { name: "Search models" }),
    slider: () => screen.queryByRole<HTMLInputElement>("slider", { name: "Thinking" }),
    pay: () => screen.queryByRole("group", { name: "This costs money" }),
    count: () => view.container.querySelector("output")?.textContent,
    now: () => view.container.querySelector(".rf-model-now")?.textContent,
  };
}

describe("ModelPicker, the list", () => {
  it("lists only the app's models, grouped by maker, local last", () => {
    const { list, rows, count, now } = open();
    expect(
      list()
        .getAllByRole("heading")
        .map((h) => h.textContent),
    ).toEqual(["Anthropic", "OpenAI", "Local · Ollama"]);
    expect(rows()).toHaveLength(MODELS.length);
    expect(count()).toBe("5 models");
    expect(now()).toBe("Claude Sonnet 5Anthropic, holds 1M");
  });

  it("ticks only the model in use", () => {
    const { rows } = open();
    const on = rows().filter((row) => row.getAttribute("aria-pressed") === "true");
    expect(on.map((row) => row.textContent)).toEqual(["Claude Sonnet 51M"]);
  });

  it("says what a model holds only when its maker says", () => {
    expect(open().row(/gemma4/).textContent).toBe("gemma4:e2b");
    expect([999, 8192, 200_000, 1_000_000, 1_050_000].map(sizeWords)).toEqual([
      "999",
      "8K",
      "200K",
      "1M",
      "1.1M",
    ]);
  });

  it("searches model and maker names, and says when nothing matches", () => {
    const { rows, search, count } = open();
    fireEvent.change(search(), { target: { value: "ollama" } });
    expect(rows().map((row) => row.querySelector("span")?.textContent)).toEqual([
      "gemma4:e2b",
      "tiny",
    ]);
    expect(count()).toBe("2 models");
    fireEvent.change(search(), { target: { value: " SOL " } });
    expect(count()).toBe("1 model");
    fireEvent.change(search(), { target: { value: "zzz" } });
    expect(rows()).toHaveLength(0);
    expect(screen.getByText("No model by that name.")).toBeDefined();
  });

  it("shows one maker at a time, and all of them again", () => {
    const { rows } = open();
    const maker = within(screen.getByRole("group", { name: "Show one maker" })).getByRole(
      "button",
      { name: "OpenAI" },
    );
    fireEvent.click(maker);
    expect(maker.getAttribute("aria-pressed")).toBe("true");
    expect(rows().map((row) => row.textContent)).toEqual(["GPT-6.1 Sol"]);
    fireEvent.click(maker);
    expect(rows()).toHaveLength(MODELS.length);
  });

  it("says so when nothing is connected", () => {
    open({ models: [], currentModel: "" });
    expect(screen.getByText("No model is connected yet.")).toBeDefined();
  });

  it("moves through the rows with the arrow keys, past a model that can't use tools", () => {
    const { row, search } = open();
    expect(row(/^tiny/).disabled).toBe(true);
    expect(row(/^tiny/).textContent).toContain("Can’t use tools");
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(document.activeElement).toBe(row(/Sonnet 5/));
    fireEvent.keyDown(row(/Sonnet 5/), { key: "ArrowUp" });
    expect(document.activeElement).toBe(row(/gemma4/));
  });

  it("asks for the cursor in its search on a Mac, and leaves the phone's keyboard down", () => {
    expect(open().search().hasAttribute("data-modal-initial-focus")).toBe(true);
    cleanup();
    phone(true);
    const { search, rows } = open();
    expect(search().hasAttribute("data-modal-initial-focus")).toBe(false);
    expect(document.activeElement).not.toBe(search());
    expect(rows()).toHaveLength(MODELS.length);
  });
});

describe("ModelPicker, choosing", () => {
  it("switches at once, and does nothing for the model in use", () => {
    const { props, row } = open();
    fireEvent.click(row(/Sonnet 5/));
    expect(props.onUseModel).not.toHaveBeenCalled();
    fireEvent.click(row(/Sol/));
    expect(vi.mocked(props.onUseModel).mock.calls).toEqual([["gpt-6.1-sol"]]);
  });

  it("offers only the host's tiers and sends the exact Fast choice", () => {
    const base = {
      id: "gpt-6.2-astra",
      name: "GPT-6.2 Astra",
      provider: "openai",
      requiresThinking: true,
    };
    const fast = {
      ...base,
      id: `${base.id}-fast`,
      name: `${base.name} Fast`,
      billing: { label: "2x plan usage", detail: "Uses more plan allowance", paid: false },
    };
    const { props, rows, row, pay, rerender } = open({ models: [base], currentModel: base.id });
    expect(rows()).toHaveLength(1);
    rerender(<ModelPicker {...props} models={[base, fast]} />);
    expect(row(/Fast/).textContent).toContain("2x plan usage");
    expect(row(/Fast/).title).toBe("Uses more plan allowance");
    fireEvent.click(row(/Fast/));
    // It uses the plan faster, but spends no money: nothing to ask.
    expect(pay()).toBeNull();
    expect(props.onUseModel).toHaveBeenCalledWith(fast.id);
  });

  it("shows a billing note only for a model the app holds one for", () => {
    const { row } = open();
    expect(row(/Opus 5 Fast/).textContent).toContain("bills usage credits");
    expect(row(/Opus 5 Fast/).querySelector(".rf-tag.is-warn")).not.toBeNull();
    expect(row(/Sol/).textContent).toBe("GPT-6.1 Sol");
  });

  it("asks before a model that spends real money, and Cancel is the way back", () => {
    const { props, row, pay } = open();
    fireEvent.click(row(/Opus 5 Fast/));
    expect(props.onUseModel).not.toHaveBeenCalled();
    expect(pay()!.textContent).toContain("Claude Opus 5 Fast spends real money.");
    expect(pay()!.textContent).toContain("Fast mode bills your Claude usage credits");
    expect(pay()!.textContent).toContain("go back to Claude Sonnet 5");
    const cancel = within(pay()!).getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(pay()).toBeNull();
    expect(props.onUseModel).not.toHaveBeenCalled();
    fireEvent.click(row(/Opus 5 Fast/));
    fireEvent.click(within(pay()!).getByRole("button", { name: "Use it and pay" }));
    expect(vi.mocked(props.onUseModel).mock.calls).toEqual([
      ["claude-opus-5-fast", { confirmPaid: true }],
    ]);
    expect(pay()).toBeNull();
  });

  it("locks every model while Kleio works, and says why", () => {
    const { props, rows, row, slider } = open({ busy: true });
    expect(rows().every((each) => each.disabled)).toBe(true);
    fireEvent.click(row(/Sol/));
    expect(props.onUseModel).not.toHaveBeenCalled();
    expect(slider()!.disabled).toBe(true);
    expect(slider()!.getAttribute("aria-valuetext")).toContain("Low");
    expect(screen.getByText(/Kleio is working/)).toBeDefined();
  });

  it("takes the money question away when a run starts under it", () => {
    const { props, row, pay, rerender } = open();
    fireEvent.click(row(/Opus 5 Fast/));
    expect(pay()).not.toBeNull();
    rerender(<ModelPicker {...props} busy />);
    expect(pay()).toBeNull();
  });
});

describe("ModelPicker, thinking", () => {
  it("offers the levels this model has, from the one in use", () => {
    const { slider } = open();
    expect([slider()!.min, slider()!.max, slider()!.value]).toEqual(["0", "3", "1"]);
    expect(slider()!.getAttribute("aria-valuetext")).toMatch(/^Low\. /);
  });

  it("starts at Off when thinking is off, and has no slider for a model without levels", () => {
    expect(open({ thinkingLevel: null }).slider()!.getAttribute("aria-valuetext")).toMatch(/^Off/);
    cleanup();
    expect(open({ thinkingLevels: [] }).slider()).toBeNull();
  });

  it("shows a level while it is tried, and applies it once let go", () => {
    const { props, slider } = open();
    fireEvent.change(slider()!, { target: { value: "2" } });
    fireEvent.change(slider()!, { target: { value: "3" } });
    expect(slider()!.getAttribute("aria-valuetext")).toMatch(/^High/);
    expect(props.onThinking).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider()!);
    fireEvent.blur(slider()!);
    expect(vi.mocked(props.onThinking).mock.calls).toEqual([["high"]]);
    expect(props.onUseModel).not.toHaveBeenCalled();
  });

  it("applies Off as no level, and nothing when it comes back to where it was", () => {
    const { props, slider } = open();
    fireEvent.change(slider()!, { target: { value: "0" } });
    fireEvent.change(slider()!, { target: { value: "1" } });
    fireEvent.keyUp(slider()!, { key: "ArrowRight" });
    expect(props.onThinking).not.toHaveBeenCalled();
    fireEvent.change(slider()!, { target: { value: "0" } });
    fireEvent.keyUp(slider()!, { key: "ArrowLeft" });
    expect(vi.mocked(props.onThinking).mock.calls).toEqual([[null]]);
  });

  it.each([false, true])("has no Off for a model that must think, on phone=%s", (on) => {
    phone(on);
    const { props, slider } = open({
      currentModel: "kimi-k3.1-pro",
      models: [{ id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", provider: "moonshot" }],
      requiresThinking: true,
      thinkingLevels: ["low", "high", "max"],
      thinkingLevel: "max",
    });
    expect([slider()!.max, slider()!.value]).toEqual(["2", "2"]);
    fireEvent.change(slider()!, { target: { value: "0" } });
    expect(slider()!.getAttribute("aria-valuetext")).toMatch(/^Low/);
    fireEvent.change(slider()!, { target: { value: "1" } });
    fireEvent.pointerUp(slider()!);
    expect(props.onThinking).toHaveBeenCalledWith("high");
  });
});

describe("ModelPicker, for the Helper", () => {
  const forHelper = (over: Partial<NonNullable<ModelPickerProps["helper"]>> = {}) => {
    const helper = {
      model: "claude-sonnet-5",
      pinned: false,
      locked: false,
      onUseModel: vi.fn(),
      ...over,
    };
    const view = open({ helper });
    const go = (name: string) =>
      fireEvent.click(
        within(screen.getByRole("group", { name: "Choose for" })).getByRole("button", { name }),
      );
    go("Helper");
    return { ...view, helper, go };
  };

  it("is offered only where there is a Helper", () => {
    open();
    expect(screen.queryByRole("group", { name: "Choose for" })).toBeNull();
  });

  it("sets its own model without changing Kleio's, and never offers a paid one", () => {
    const { props, helper, list, row, rows, search, count, slider, now } = forHelper();
    expect(now()).toBe("Follows KleioUses Claude Sonnet 5 for now");
    expect(row(/Follow Kleio/).getAttribute("aria-pressed")).toBe("true");
    expect(row(/Sonnet 5/).getAttribute("aria-pressed")).toBe("false");
    expect(list().queryByRole("button", { name: /Opus 5 Fast/ })).toBeNull();
    expect(row(/^tiny/).disabled).toBe(true);
    expect(count()).toBe("4 models");
    expect(slider()).toBeNull();
    fireEvent.change(search(), { target: { value: "openai" } });
    expect(rows()).toHaveLength(1);
    fireEvent.click(row(/Sol/));
    expect(vi.mocked(helper.onUseModel).mock.calls).toEqual([["gpt-6.1-sol"]]);
    expect(props.onUseModel).not.toHaveBeenCalled();
    expect(props.onThinking).not.toHaveBeenCalled();
  });

  it("can keep today's model instead of following future changes", () => {
    const { helper, row } = forHelper();
    fireEvent.click(row(/Sonnet 5/));
    expect(helper.onUseModel).toHaveBeenCalledWith("claude-sonnet-5");
  });

  it("goes back to following Kleio", () => {
    const { helper, row } = forHelper({ model: "gpt-6.1-sol", pinned: true });
    expect(row(/Sol/).getAttribute("aria-pressed")).toBe("true");
    expect(row(/Follow Kleio/).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(row(/Follow Kleio/));
    expect(helper.onUseModel).toHaveBeenCalledWith(null);
  });

  it("locks only the Helper's model while the Helper is busy", () => {
    const { props, helper, rows, row, go } = forHelper({ locked: true });
    expect(rows().every((each) => each.disabled)).toBe(true);
    fireEvent.click(row(/Sol/));
    expect(helper.onUseModel).not.toHaveBeenCalled();
    expect(screen.getByText(/Your Helper is busy/)).toBeDefined();
    go("Kleio");
    expect(screen.queryByText(/Your Helper is busy/)).toBeNull();
    fireEvent.click(row(/Sol/));
    expect(props.onUseModel).toHaveBeenCalledWith("gpt-6.1-sol");
  });

  it("drops a money question when the choice moves to the Helper", () => {
    const { go, row, pay } = forHelper();
    go("Kleio");
    fireEvent.click(row(/Opus 5 Fast/));
    expect(pay()).not.toBeNull();
    go("Helper");
    expect(pay()).toBeNull();
  });
});

describe("ModelButton", () => {
  const button = (over: Partial<React.ComponentProps<typeof ModelButton>> = {}) => {
    render(
      <ModelButton
        models={MODELS}
        currentModel="claude-sonnet-5"
        thinkingLevel="low"
        hasLevels
        {...over}
      />,
    );
    return screen.getByRole<HTMLButtonElement>("button");
  };

  it("names the model and how hard it thinks", () => {
    const el = button();
    expect(el.getAttribute("aria-label")).toBe("Model: Sonnet 5, thinking low");
    expect(el.textContent).toBe("Sonnet 5Low");
    cleanup();
    expect(button({ hasLevels: false }).getAttribute("aria-label")).toBe("Model: Sonnet 5");
  });

  it.each([
    [null, 0, 0],
    ["low", 1, 1],
    ["medium", 2, 2],
    ["high", 3, 3],
    ["xhigh", 4, 4],
    ["max", 5, 5],
    ["ultra", 6, 5],
  ])("draws %s as %i on the scale, with %i bars lit, hidden from a screen reader", (...row) => {
    const [level, at, lit] = row;
    const el = button({ thinkingLevel: level });
    const bars = el.querySelector(".rf-effort")!;
    expect(el.querySelector<HTMLElement>(".rf-brain-say")!.dataset.level).toBe(String(at));
    expect(bars.getAttribute("aria-hidden")).toBe("true");
    expect(bars.querySelectorAll("i.is-lit")).toHaveLength(lit);
  });

  it("says paid, and how, while a paid model is in use", () => {
    const el = button({ currentModel: "claude-opus-5-fast" });
    expect(el.getAttribute("aria-label")).toContain("Opus 5 Fast, paid");
    expect(el.textContent).toContain(", paid");
    expect(el.title).toContain("bills your Claude usage credits");
  });

  it("waits, and says why, until there are models", () => {
    const el = button({ models: [] });
    expect(el.disabled).toBe(true);
    expect(el.title).toContain("No models yet");
  });
});
