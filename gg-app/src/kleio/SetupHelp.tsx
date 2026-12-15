import {
  CpuIcon,
  HardDrivesIcon,
  LaptopIcon,
  LockKeyIcon,
  ShieldCheckIcon,
  PlugsIcon,
} from "@phosphor-icons/react";
import { Modal } from "../Modal";
import { THIS_MAC } from "./host-name";

export function SetupHelp({
  endpoint = false,
  hostLabel,
  onClose,
}: {
  endpoint?: boolean;
  hostLabel: string;
  onClose: () => void;
}) {
  const lines = endpoint
    ? [
        {
          icon: LaptopIcon,
          title: `Using Ollama on ${hostLabel}?`,
          text: "Skip this step. Kleio finds Ollama automatically.",
        },
        {
          icon: PlugsIcon,
          title: "Using another server?",
          text: `Copy its OpenAI-compatible base URL from the server settings. For a server on ${hostLabel}, for example:`,
          example: "http://localhost:1234/v1",
        },
        {
          icon: ShieldCheckIcon,
          title: "Check where messages go",
          text: "An address on another computer sends prompts there. Use an API key only if that server requires it.",
        },
      ]
    : [
        {
          icon: LockKeyIcon,
          title: "Why use one?",
          text: `${hostLabel === THIS_MAC ? "Chat offline after downloading, without a subscription." : "No subscription needed. You still need a connection to your host."} Web tools and connected apps can still send data out.`,
        },
        {
          icon: CpuIcon,
          title: "What should I choose?",
          text: "Start small. Check the download size, available memory and support for tools. Choose a chat model from a publisher you trust.",
        },
        {
          icon: HardDrivesIcon,
          title: "What are the limits?",
          text: "Models use storage, memory and battery. Smaller models can miss details or struggle with complex requests.",
        },
      ];
  return (
    <Modal
      className="fc-dialog"
      title={endpoint ? "What’s an endpoint?" : "What’s a local model?"}
      onClose={onClose}
    >
      <p>
        {endpoint
          ? "It’s the address of an AI server. Only add one if you run a server such as LM Studio, or someone you trust gave you its address."
          : `It’s an AI you download and run on ${hostLabel} instead of sending prompts to an online AI service.`}
      </p>
      {lines.map(({ icon: Icon, title, text, example }) => (
        <div className="fc-explanation" key={title}>
          <Icon size={19} aria-hidden="true" />
          <div>
            <strong>{title}</strong>
            <p>{text}</p>
            {example && <code>{example}</code>}
          </div>
        </div>
      ))}
      <div className="modal-actions">
        <button type="button" className="modal-btn primary" onClick={onClose}>
          Got it
        </button>
      </div>
    </Modal>
  );
}
