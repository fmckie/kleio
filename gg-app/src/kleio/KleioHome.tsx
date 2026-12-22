// Kleio's home screen: Ken's layout, entry animation and dithered waves (his
// HomeScreen stays in the tree, unused, so upstream syncs stay easy), dressed
// in Kleio's crimson and white, with Kleio's own ways in.

import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { GearSixIcon } from "@phosphor-icons/react";
import { getVersion } from "@tauri-apps/api/app";
import { HomeDither } from "../HomeDither";
import { useHomeBackgroundEnabled } from "../home-background";
import { KLEIO_BACKGROUND, KLEIO_WAVES } from "./kleioWaves";
import type { SettingsTabId } from "../SettingsScreen";
import {
  authStatusWithError,
  getLocalModels,
  getSettings,
  listGoals,
  waitForReady,
} from "../agent";
import { listBlobs, listGroups } from "./kleioApi";
import { toast } from "../toast";
import { canHostHere } from "./thisMac";
import { callKleio, refreshVoiceReady, talkToKleio, useVoiceReady } from "./VoiceMode";
import { ConfirmModal } from "../ConfirmModal";
import { useCallOpen } from "./voiceCall";
import { KleioMark } from "./KleioMark";
import { hasChatModel } from "./privateModels";
import { refusedProvider } from "../provider-state";
import { useKleioRemote } from "./useKleioRemote";
import { diagnosisText } from "./connectionDiagnosis";
import { useHostReach, useHostReachWords } from "./hostReach";
import { shortHost } from "./host-name";
import { KleioPlate } from "./KleioPlate";
import { Welcome } from "./welcome/LazyWelcome";
import { markWelcomed, welcomeOwed } from "./welcomeSeen";

interface Props {
  /** Chat with Kleio: upstream's Chat screen (the general agent), on the Mac mini. */
  onChat: () => void;
  /** Coding projects on the Mac mini. */
  onCode: () => void;
  /** Motion: the video studio, working in the host's projects folder. */
  onMotion: () => void;
  /** Goals: long-running objectives the coordinator splits among workers. */
  onGoals: () => void;
  /** Kleio's specialists ("Blobs" in the code and on the host). Apps live in Settings. */
  onBlobs: () => void;
  onSettings: (tab?: SettingsTabId) => void;
  refreshSignal?: number;
  shortcuts?: React.RefObject<{ specialists: boolean; voice: boolean } | null>;
}

export function KleioHome({
  onChat,
  onCode,
  onMotion,
  onGoals,
  onBlobs,
  onSettings,
  refreshSignal = 0,
  shortcuts,
}: Props): React.ReactElement {
  const { status } = useKleioRemote();
  const [ready, setReady] = useState<{
    folder: boolean;
    model: boolean;
    goals: boolean;
    specialists: boolean;
  } | null>(null);
  const latestRequest = useRef<symbol | null>(null);
  // With no model: the provider whose key was refused, so the words can say why.
  const [refused, setRefused] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const backgroundOn = useHomeBackgroundEnabled();
  // The voice screen covers this one and moves its own waves: these hold still.
  const covered = useCallOpen();
  // Her natural voice is set up on the host. Voice agent means a call either way:
  // without it, pressing says what’s needed.
  const voiceReady = useVoiceReady();
  const [voiceNeedsKey, setVoiceNeedsKey] = useState(false);
  const [voiceWelcome, setVoiceWelcome] = useState(false);
  // Paired is not enough: the Mac mini has to be answering right now.
  const reach = useHostReach();
  // Over Kleio's link, why it isn't (diagnoseLink's words).
  const words = useHostReachWords();
  const connected = Boolean(status?.active) && reach === "connected";

  useEffect(() => {
    void getVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (connected) void refreshVoiceReady();
  }, [connected, refreshSignal]);

  // Chat and Code need a model on the Mac mini: a signed-in provider, or a
  // private one (Tinfoil, Ollama) that is running. Code also needs a projects
  // folder. Unknown (the host didn't answer yet) never blocks: the next screen
  // explains.
  async function refresh(): Promise<void> {
    const request = Symbol();
    latestRequest.current = request;
    await waitForReady().catch(() => {});
    const [settings, auth, local] = await Promise.all([
      getSettings().catch(() => null),
      authStatusWithError().catch(() => null),
      getLocalModels().catch(() => null),
    ]);
    // A list that couldn't be read (e.g. the Mac mini restarted and is still
    // replacing this phone's session) is unknown, not "nobody signed in".
    const lost = auth && !auth.error ? refusedProvider(auth.providers) : undefined;
    if (request !== latestRequest.current) return;
    const model =
      !auth || !!auth.error || !local || !!local.error || hasChatModel(auth.providers, local);
    setRefused(lost ? (lost.apiKeyLabel ?? lost.label) : null);
    setReady({
      folder: settings ? (settings.configured ?? Boolean(settings.projectsRoot)) : true,
      model,
      goals: model,
      specialists: model,
    });
    if (!model) {
      // Existing work remains accessible even when its old model isn't available.
      const [goals, blobs, groups] = await Promise.all([
        listGoals().catch(() => []),
        listBlobs().catch(() => []),
        listGroups().catch(() => []),
      ]);
      if (request === latestRequest.current)
        setReady(
          (prev) =>
            prev && {
              ...prev,
              goals: goals.length > 0,
              specialists: blobs.length + groups.length > 0,
            },
        );
    }
  }

  useEffect(() => {
    void refresh();
    const onFocus = (): void => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      latestRequest.current = null;
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  useEffect(() => {
    if (refreshSignal > 0) void refresh();
  }, [refreshSignal]);

  const modelReady = ready === null || ready.model;
  const mac = canHostHere();
  const needsSetup = !mac && !modelReady && !refused;
  const specialists = ready?.specialists ?? true;
  const voiceEnabled = mac || modelReady || voiceReady === true;
  useImperativeHandle(shortcuts, () => ({ specialists, voice: voiceEnabled }), [
    specialists,
    voiceEnabled,
  ]);
  const codeReady = ready === null || (ready.folder && ready.model);

  function needModel(): void {
    toast(
      refused
        ? `${refused} refused your key. Fix it in AI Providers.`
        : "Connect an AI model first.",
      "warning",
    );
    onSettings("providers");
  }

  function openChat(): void {
    if (needsSetup) return onSettings("setup");
    if (mac || modelReady) return onChat();
    needModel();
  }

  // Code and Motion both work in the host's projects folder.
  function openInFolder(open: () => void): void {
    if (codeReady) return open();
    if (!ready?.model) return needModel();
    toast("Set a projects folder on your host first.", "warning");
    onSettings("general");
  }

  const host = status?.active?.host;
  const mini = host ? shortHost(host) : "your host";
  const pill = !status?.active
    ? { state: "is-down", text: `Disconnected from ${mini}` }
    : reach === "checking"
      ? { state: "is-checking", text: words?.headline ?? `Connecting to ${mini}…` }
      : reach === "connected"
        ? { state: "is-up", text: `Connected to ${mini}` }
        : { state: "is-down", text: words?.headline ?? `Disconnected from ${mini}` };

  // The plates, on the desktop and the iPhone alike (kleio-phone.css fits the grid).
  const ways: {
    label: string;
    on: boolean;
    open: () => void;
    keys?: string;
    tip?: string;
  }[] = [
    { label: needsSetup ? "Set up chat" : "Chat", on: true, open: openChat },
    { label: "Code", on: codeReady, open: () => openInFolder(onCode) },
    { label: "Motion", on: codeReady, open: () => openInFolder(onMotion) },
    { label: "Goals", on: ready?.goals ?? true, open: onGoals },
    {
      label: "Specialists",
      on: specialists,
      open: onBlobs,
      keys: "Meta+Shift+L",
      tip: "Specialists (⌘⇧L)",
    },
  ];
  const talkTitle = voiceReady
    ? "Talk to Kleio: ask what's happening, or plan something out (⌘⇧B)"
    : "Talk to Kleio out loud. Needs an OpenAI key on your host.";
  function openVoice(): void {
    if (welcomeOwed("voice", false)) setVoiceWelcome(true);
    else void voiceAgent();
  }
  function closeVoiceWelcome(): void {
    markWelcomed("voice");
    setVoiceWelcome(false);
  }
  async function voiceAgent(): Promise<void> {
    if (mac) return talkToKleio();
    if (!(await callKleio())) setVoiceNeedsKey(true);
  }

  return (
    <div className="home kleio-home" data-tauri-drag-region>
      {backgroundOn && (
        <HomeDither
          waveColor={KLEIO_WAVES}
          backgroundColor={KLEIO_BACKGROUND}
          paused={covered || voiceWelcome}
        />
      )}
      <div className="home-version-row">
        <button
          type="button"
          className={`kleio-status ${pill.state}`}
          title={
            words && pill.state !== "is-up"
              ? diagnosisText(words)
              : pill.state === "is-down"
                ? "Can't reach your host. Open Connection to see why."
                : "Connection to your host"
          }
          onClick={() => onSettings("connection")}
        >
          <span className="kleio-status-dot" aria-hidden="true" />
          <span className="kleio-status-text">{pill.text}</span>
        </button>
      </div>
      <KleioMark />
      <div className="home-tagline">
        {mac && !modelReady ? (
          <button type="button" className="st-text-btn" onClick={() => onSettings("providers")}>
            {refused ? `${refused} refused your key. Reconnect AI` : "Connect AI to send messages"}
          </button>
        ) : (
          "Talk to your work: chat, code and specialists in one app."
        )}
      </div>
      {/* Three, two, one on the desktop, two by two on the iPhone (kleio-theme.css,
          kleio-phone.css): the shortcuts are in the hover tips. */}
      <div className="home-actions">
        {ways.map(({ label, on, open, keys, tip }) => (
          <KleioPlate
            key={label}
            label={label}
            dimmed={!on}
            disabled={!on && !modelReady}
            aria-keyshortcuts={on ? keys : undefined}
            title={!on && !modelReady ? "Set up chat first" : tip}
            onClick={open}
          />
        ))}
        <KleioPlate
          className="home-voice"
          label="Voice agent"
          dimmed={!voiceEnabled}
          disabled={!voiceEnabled}
          {...(voiceReady ? { "aria-keyshortcuts": "Meta+Shift+B" } : {})}
          title={talkTitle}
          onClick={openVoice}
        />
      </div>
      {voiceWelcome && (
        <Welcome
          section="voice"
          {...(voiceReady === false ? { startLabel: "Add an OpenAI key" } : {})}
          onStart={() => {
            closeVoiceWelcome();
            // This Mac's own voice prompt takes the key; elsewhere it's in Settings.
            if (voiceReady === false && !mac) onSettings("kleio");
            else void voiceAgent();
          }}
          onClose={closeVoiceWelcome}
        />
      )}
      {voiceNeedsKey && (
        <ConfirmModal
          title="Voice agent needs an OpenAI key"
          message="Kleio talks out loud with OpenAI's voice, so it needs an OpenAI key saved on your host. You add it in Settings, under Kleio."
          confirmLabel="Open Kleio settings"
          cancelLabel="Not now"
          onConfirm={() => {
            setVoiceNeedsKey(false);
            onSettings("kleio");
          }}
          onClose={() => setVoiceNeedsKey(false)}
        />
      )}
      <button
        type="button"
        className="home-settings"
        aria-label="Settings"
        title="Settings"
        onClick={() => (mac ? onSettings("setup") : onSettings())}
      >
        <GearSixIcon size={20} weight="bold" aria-hidden="true" />
      </button>
      {/* An update shows as the banner along the bottom (App.tsx). */}
      <div className="home-version-corner">
        {version && <span className="home-version">{`v${version}`}</span>}
      </div>
    </div>
  );
}
