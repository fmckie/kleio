// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  addLocalEndpoint,
  getLocalModels,
  hfPull,
  openUrl,
  removeLocalEndpoint,
  scanLocalModels,
  switchModel,
  type LocalModelsState,
} from "./agent";
import { LocalModelsModal } from "./LocalModelsModal";
import { toast } from "./toast";

vi.mock("./agent", () => ({
  addLocalEndpoint: vi.fn(),
  getLocalModels: vi.fn(),
  hfPull: vi.fn(),
  openUrl: vi.fn(async () => {}),
  removeLocalEndpoint: vi.fn(),
  scanLocalModels: vi.fn(),
  switchModel: vi.fn(),
}));

vi.mock("./toast", () => ({ toast: vi.fn() }));

const getLocalModelsMock = vi.mocked(getLocalModels);
const scanLocalModelsMock = vi.mocked(scanLocalModels);
const addLocalEndpointMock = vi.mocked(addLocalEndpoint);
const removeLocalEndpointMock = vi.mocked(removeLocalEndpoint);
const switchModelMock = vi.mocked(switchModel);

const STATE: LocalModelsState = {
  endpoints: [
    {
      id: "ollama",
      label: "Ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      kind: "ollama",
      custom: false,
      reachable: true,
      models: [
        {
          id: "local/ollama/qwen3-coder:30b",
          rawId: "qwen3-coder:30b",
          contextWindow: 262144,
          contextWindowKnown: true,
          supportsTools: true,
          supportsImages: false,
          supportsThinking: true,
        },
        {
          id: "local/ollama/gemma3:4b",
          rawId: "gemma3:4b",
          contextWindow: 8192,
          contextWindowKnown: false,
          supportsTools: false,
          supportsImages: false,
          supportsThinking: false,
        },
        {
          id: "local/ollama/mystery-gguf",
          rawId: "mystery-gguf",
          contextWindow: 8192,
          contextWindowKnown: false,
          supportsTools: true,
          supportsImages: false,
          supportsThinking: false,
        },
      ],
    },
    {
      id: "lmstudio-custom",
      label: "LM Studio",
      baseUrl: "http://127.0.0.1:1234/v1",
      kind: "lmstudio",
      custom: true,
      reachable: false,
      reason: "Not running at http://127.0.0.1:1234/v1",
      models: [],
    },
  ],
};

beforeEach(() => {
  getLocalModelsMock.mockResolvedValue(STATE);
  scanLocalModelsMock.mockResolvedValue(STATE);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LocalModelsModal", () => {
  it("shows one compact context figure per model, capabilities in the tooltip", async () => {
    render(<LocalModelsModal onClose={vi.fn()} />);

    expect(await screen.findByText("Ollama")).toBeTruthy();
    expect(screen.getByText("3 models")).toBeTruthy();
    expect(screen.getByText("262K ctx")).toBeTruthy();

    // Capabilities would overflow the row as chips, so they live in the tooltip.
    const tooltip = screen
      .getByText("qwen3-coder:30b")
      .closest(".local-model-row")!
      .getAttribute("title")!;
    expect(tooltip).toContain("Ollama");
    expect(tooltip).toContain("Context: 262,144 tokens");
    expect(tooltip).toContain("tool calling");
    expect(tooltip).toContain("thinking");
  });

  it("marks an unknown context length rather than presenting a guess as fact", async () => {
    render(<LocalModelsModal onClose={vi.fn()} />);
    await screen.findByText("Ollama");

    expect(screen.getByText("8K ctx?")).toBeTruthy();
    expect(
      screen.getByText("mystery-gguf").closest(".local-model-row")!.getAttribute("title"),
    ).toContain("Context: unknown — assuming 8,192 tokens");
    // A tool-less model shows the blocking reason inline instead of a size.
    expect(screen.getByText("gemma3:4b").closest(".local-model-row")!.textContent).toContain(
      "no tool calling",
    );
  });

  it("shows a not-running endpoint's reason instead of an error", async () => {
    render(<LocalModelsModal onClose={vi.fn()} />);

    expect(await screen.findByText("LM Studio")).toBeTruthy();
    expect(screen.getByText("Not running at http://127.0.0.1:1234/v1")).toBeTruthy();
  });

  it("flags a model with no tool calling and says why", async () => {
    render(<LocalModelsModal onClose={vi.fn()} />);

    const row = (await screen.findByText("gemma3:4b")).closest(".local-model-row")!;
    // Informational row, not a control — selection lives in the footer picker.
    expect(row.tagName).toBe("DIV");
    expect(row.querySelector("button")).toBeNull();
    expect(row.getAttribute("title")).toContain("no tool calling");
    expect(screen.getByText("no tool calling")).toBeTruthy();
  });

  it("never switches the model from this screen", async () => {
    render(<LocalModelsModal onClose={vi.fn()} />);

    fireEvent.click((await screen.findByText("qwen3-coder:30b")).closest(".local-model-row")!);

    expect(switchModelMock).not.toHaveBeenCalled();
  });

  it("keeps the hint short: where to pick a model, tool calling, unknown context", async () => {
    render(<LocalModelsModal onClose={vi.fn()} />);
    await screen.findByText("Ollama");

    // The rows aren't clickable, so say where picking happens (users tried the rows).
    expect(screen.getByText(/Pick a model from the model menu in a chat\./)).toBeTruthy();
    // Whole sentences, not the old shorthand ("No tool calling = can't run the agent").
    expect(
      screen.getByText(/A model marked “no tool calling” can’t run Kleio’s tools\./),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /A “\?” after the context size means it isn’t known until the model loads\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/= /)).toBeNull();
    expect(screen.queryByText(/small context/)).toBeNull();
  });

  it("explains how to raise Ollama's context when it serves a model at 4K", async () => {
    const ollama = STATE.endpoints[0]!;
    const small = {
      ...STATE,
      endpoints: [
        {
          ...ollama,
          models: [{ ...ollama.models[0]!, contextWindow: 4096, contextWindowKnown: true }],
        },
      ],
    };
    getLocalModelsMock.mockResolvedValue(small);
    scanLocalModelsMock.mockResolvedValue(small);
    render(<LocalModelsModal onClose={vi.fn()} />);
    await screen.findByText("Ollama");

    expect(screen.getByText(/Raise Context length in Ollama’s settings/)).toBeTruthy();
  });

  it("re-probes on Check again", async () => {
    render(<LocalModelsModal onClose={vi.fn()} />);
    await screen.findByText("Ollama");
    scanLocalModelsMock.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));

    await waitFor(() => expect(scanLocalModelsMock).toHaveBeenCalledTimes(1));
  });

  it("shows a validation error inline when an added endpoint URL is rejected", async () => {
    addLocalEndpointMock.mockRejectedValue(new Error("Endpoint URL must use http or https."));
    render(<LocalModelsModal onClose={vi.fn()} />);
    await screen.findByText("Ollama");

    fireEvent.click(screen.getByText("Add endpoint"));
    fireEvent.change(screen.getByPlaceholderText("http://127.0.0.1:1234/v1"), {
      target: { value: "ftp://nope" },
    });
    fireEvent.click(screen.getByText("Save"));

    expect(await screen.findByText("Endpoint URL must use http or https.")).toBeTruthy();
  });

  it("keeps credentials out of the server address and returns to model choice without selecting Ollama", async () => {
    const onClose = vi.fn();
    const onStartChat = vi.fn();
    addLocalEndpointMock.mockResolvedValue(STATE);
    render(<LocalModelsModal initialAdd onClose={onClose} onStartChat={onStartChat} />);
    const address = await screen.findByLabelText("Endpoint URL");
    fireEvent.change(address, { target: { value: "https://example.invalid/v1?key=fixture" } });
    fireEvent.click(screen.getByText("Save"));
    expect(screen.getByRole("alert").textContent).toContain("API key field");
    expect(addLocalEndpointMock).not.toHaveBeenCalled();
    fireEvent.change(address, { target: { value: "https://example.invalid/v1" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(addLocalEndpointMock).toHaveBeenCalledOnce();
    expect(onStartChat).not.toHaveBeenCalled();
  });

  it("ignores a late server save after the user cancels and opens another dialog", async () => {
    let finish!: (state: LocalModelsState) => void;
    addLocalEndpointMock.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const onClose = vi.fn();
    const first = render(<LocalModelsModal initialAdd onClose={onClose} />);
    fireEvent.change(await screen.findByLabelText("Endpoint URL"), {
      target: { value: "https://example.invalid/v1" },
    });
    fireEvent.click(screen.getByText("Save"));
    expect(addLocalEndpointMock).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText("Cancel"));
    first.unmount();
    render(<LocalModelsModal initialAdd onClose={onClose} />);
    await act(async () => finish(STATE));
    expect(onClose).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalledWith("Endpoint added.", "success");
  });

  it("only offers removal for user-added endpoints", async () => {
    removeLocalEndpointMock.mockResolvedValue({ endpoints: [] });
    render(<LocalModelsModal onClose={vi.fn()} />);
    await screen.findByText("Ollama");

    // Ollama is the one built-in endpoint: no remove button. The custom LM
    // Studio endpoint (how non-Ollama servers appear now) does get one.
    expect(screen.queryByTitle('Remove "Ollama"')).toBeNull();
    expect(screen.getByTitle('Remove "LM Studio"')).toBeTruthy();
  });

  it("keeps the footer to three actions (HF download lives in the Connect-page tile)", async () => {
    // The in-modal HF button was removed (it crowded the footer to four
    // buttons); the Connect-page tile is the entry point now.
    render(<LocalModelsModal onClose={vi.fn()} />);
    // Let the mount-time load and background scan settle so their state
    // updates land inside the test instead of after it.
    await screen.findByText("Ollama");
    await waitFor(() => expect(scanLocalModelsMock).toHaveBeenCalled());
    expect(screen.queryByText("Add from Hugging Face")).toBeNull();
    expect(screen.getByText("Add endpoint")).toBeTruthy();
    expect(screen.getByText("Close")).toBeTruthy();
    expect(screen.getByText("Check again")).toBeTruthy();
  });
});

describe("LocalModelsModal: what Ollama is doing on the host", () => {
  const OLLAMA = STATE.endpoints[0]!;
  const stopped = { ...OLLAMA, reachable: false, reason: "Not running", models: [] };
  function hostHas(state: LocalModelsState): void {
    getLocalModelsMock.mockResolvedValue(state);
    scanLocalModelsMock.mockResolvedValue(state);
  }
  async function show(onFindModel = vi.fn()): Promise<typeof onFindModel> {
    render(<LocalModelsModal onClose={vi.fn()} hostLabel="this Mac" onFindModel={onFindModel} />);
    await screen.findByText("Ollama");
    await waitFor(() => expect(scanLocalModelsMock).toHaveBeenCalled());
    return onFindModel;
  }
  const notice = (): string => screen.getByRole("status").textContent ?? "";

  it("says it couldn't find Ollama, what Ollama is, and where to get it", async () => {
    hostHas({ endpoints: [stopped], ollama: { installed: false } });
    await show();

    expect(notice()).toContain(
      "Kleio couldn't find Ollama on this Mac. Ollama runs models on your own computer, free. Download it from ollama.com/download, open it on this Mac, then press Check again.",
    );
    expect(screen.getByText("not installed")).toBeTruthy();
    // The address opens in the browser; nothing is installed from here.
    fireEvent.click(screen.getByRole("button", { name: "ollama.com/download" }));
    expect(vi.mocked(openUrl).mock.calls).toEqual([["https://ollama.com/download"]]);
    expect(screen.queryByRole("button", { name: "Find a model" })).toBeNull();
    // No models, so nothing about tool calling or context sizes.
    expect(screen.queryByText(/Pick a model from the model menu/)).toBeNull();
  });

  it("says Ollama is installed but isn't running", async () => {
    hostHas({ endpoints: [stopped], ollama: { installed: true } });
    await show();
    expect(notice()).toContain(
      "Ollama is installed on this Mac but isn't running. Open Ollama there, then press Check again.",
    );
    expect(screen.queryByRole("button", { name: "ollama.com/download" })).toBeNull();
  });

  it("claims nothing about the install when an older host doesn't say", async () => {
    hostHas({ endpoints: [stopped] });
    await show();
    expect(notice()).toContain(
      "Ollama isn't running on this Mac. Open Ollama there, then press Check again.",
    );
    expect(notice()).not.toContain("installed");
  });

  it("says Ollama is running with no models, and Find a model opens Hugging Face", async () => {
    hostHas({ endpoints: [{ ...OLLAMA, models: [] }], ollama: { installed: true } });
    const onFindModel = await show();
    expect(notice()).toContain("Ollama is running with no models yet.");
    fireEvent.click(screen.getByRole("button", { name: "Find a model" }));
    expect(onFindModel).toHaveBeenCalledTimes(1);
  });

  it("rescans on return, explains endpoints and waits for explicit starter confirmation", async () => {
    hostHas({ endpoints: [stopped], ollama: { installed: false } });
    render(
      <LocalModelsModal
        hostLabel="this Mac"
        onStarter={vi.fn()}
        onFindModel={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Get Ollama" });
    fireEvent.click(screen.getByRole("button", { name: "What is an endpoint?" }));
    expect(screen.getByText("http://localhost:1234/v1")).toBeTruthy();
    fireEvent.click(screen.getByText("Got it"));
    scanLocalModelsMock.mockResolvedValue({
      endpoints: [{ ...OLLAMA, models: [] }],
      ollama: { installed: true },
    });
    fireEvent.focus(window);
    const button = await screen.findByRole("button", { name: "Download 639 MB" });
    expect(hfPull).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(hfPull).toHaveBeenCalledWith("Qwen/Qwen3-0.6B-GGUF", {
      tag: "Q8_0",
      sizeBytes: 639446688,
    });
  });

  it("says nothing extra once a model is there", async () => {
    hostHas({ ...STATE, ollama: { installed: true } });
    await show();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("answers Check again in the same words", async () => {
    hostHas({ endpoints: [stopped], ollama: { installed: false } });
    await show();
    scanLocalModelsMock.mockResolvedValue({ endpoints: [stopped], ollama: { installed: true } });

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(
        "Ollama is installed on this Mac but isn't running. Open Ollama there, then press Check again.",
        "warning",
      ),
    );
    expect(notice()).toContain("Ollama is installed on this Mac but isn't running.");
  });
});
