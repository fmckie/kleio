import {
  CpuIcon,
  HardDrivesIcon,
  LaptopIcon,
  LockKeyIcon,
  ShieldCheckIcon,
  PlugsIcon,
  QuestionIcon,
} from "@phosphor-icons/react";
import { Modal } from "../Modal";
import { THIS_MAC } from "./host-name";

export function SetupHelp({
  firstRun = false,
  welcome = false,
  endpoint = false,
  hostLabel,
  onClose,
}: {
  firstRun?: boolean;
  welcome?: boolean;
  endpoint?: boolean;
  hostLabel: string;
  onClose: () => void;
}) {
  if (welcome || (firstRun && !endpoint))
    return (
      <Modal
        className="fr-sheet"
        title={
          <>
            <QuestionIcon aria-hidden="true" />{" "}
            {welcome ? "Which Mac should I use?" : "Which AI should I use?"}
          </>
        }
        onClose={onClose}
      >
        {welcome ? (
          <>
            <p>One Mac is enough. Your host is the Mac that runs Kleio and saves your chats.</p>
            <ol className="fr-guide">
              <li>
                <strong>Use this Mac</strong> to start here. Kleio installs a background service
                that starts at login and runs after you quit. Work pauses when this Mac sleeps. On a
                laptop, keep the lid open.
              </li>
              <li>
                <strong>Connect to another Mac</strong> only if you already use Kleio there. Keep
                that Mac awake and online. If you lose the connection, wake it and check both Macs
                are online. Kleio will retry automatically.
              </li>
            </ol>
            <p>
              This Mac saves your chats and manages other devices as an admin. Pair only your own
              devices. Admin devices can run commands and use this Mac’s GitHub account.
            </p>
            <p>
              Setup needs internet. By default, n0 helps connect your devices. It can see IP
              addresses and connection times, not your messages.
            </p>
            <p className="fr-footnote">
              You’ll choose your AI next. An online provider receives the messages you send, even
              when Kleio runs on this Mac.
            </p>
          </>
        ) : (
          <>
            <p>Where Kleio runs and where your messages go are separate choices.</p>
            <ol className="fr-guide">
              <li>
                <strong>Existing account.</strong> Your AI provider receives your messages. Plan
                limits or charges may apply.
              </li>
              <li>
                <strong>Local model.</strong> Download a model to {hostLabel}. Start small and check
                storage, memory and tool support. Web tools and connected apps can still send data
                out.
              </li>
              <li>
                <strong>Server or API key.</strong> Connect a provider or server you trust. Separate
                charges may apply.
              </li>
            </ol>
          </>
        )}
        <div className="modal-actions">
          <button type="button" className="modal-btn" data-modal-initial-focus onClick={onClose}>
            Got it
          </button>
        </div>
      </Modal>
    );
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
      className={firstRun ? "fc-dialog fr-sheet" : "fc-dialog"}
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
        <button
          type="button"
          className={firstRun ? "modal-btn" : "modal-btn primary"}
          data-modal-initial-focus={firstRun || undefined}
          onClick={onClose}
        >
          Got it
        </button>
      </div>
    </Modal>
  );
}
