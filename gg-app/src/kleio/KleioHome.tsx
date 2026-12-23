// Kleio's home screen: her name in red smoke, a line that says what the plate you point
// at is for, and six plates. (Upstream's HomeScreen stays in the tree, unused, so its
// syncs stay easy.)

import { lazy, Suspense, useEffect, useImperativeHandle, useRef, useState } from "react";
import { GearSixIcon } from "@phosphor-icons/react";
import { getVersion } from "@tauri-apps/api/app";
import { useHomeBackgroundEnabled } from "../home-background";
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
import { atStart, shortHost } from "./host-name";
import { KleioPlate } from "./KleioPlate";
import { loadWelcome, Welcome } from "./welcome/LazyWelcome";
import { markWelcomed, newHere, welcomeOwed } from "./welcomeSeen";
import { isPhone } from "../platform";
import { withViewTransition } from "../view-transition";
import { HomeNeeds } from "./refined/HomeNeeds";
import { HomeStatus, type HostState } from "./refined/HomeStatus";
import { useNeeds } from "./refined/needs";
import { Optional } from "./refined/Optional";
import { prefersStill } from "./refined/rise";
import "./refined/refined.css";
import "./refined/home.css";

const HomeSmoke = lazy(() => import("./refined/HomeSmoke"));

const VOICE = "Voice agent";
/** What each plate is for, said in the line above them. */
const HINTS: Record<string, string> = {
  Chat: "Ask, write or think something through",
  Code: "Open a project and change it",
  Motion: "Turn an idea into a finished video",
  Goals: "Hand over something bigger than one session",
  Specialists: "Small helpers that run on a schedule",
  [VOICE]: "Talk it through out loud",
};
/** Long enough to see the plate go down before the page changes. */
const PRESS_MS = 110;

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
  /** One specialist's chat. */
  onSpecialist: (id: string) => void;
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
  onSpecialist,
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
  // The voice screen covers this one: the smoke holds still.
  const covered = useCallOpen();
  // Her natural voice is set up on the host. Voice agent means a call either way:
  // without it, pressing says what’s needed.
  const voiceReady = useVoiceReady();
  const [voiceNeedsKey, setVoiceNeedsKey] = useState(false);
  const [voiceWelcome, setVoiceWelcome] = useState(false);
  const [first] = useState(newHere);
  const phone = isPhone();
  const [hint, setHint] = useState<string | null>(null);
  const lit = useRef<HTMLElement | null>(null);
  // The plate last pressed is the one that travels to the next page.
  const [pressed, setPressed] = useState<string | null>(null);
  const leaving = useRef(0);
  // Paired is not enough: the Mac mini has to be answering right now.
  const reach = useHostReach();
  // Over Kleio's link, why it isn't (diagnoseLink's words).
  const words = useHostReachWords();
  const connected = Boolean(status?.active) && reach === "connected";

  useEffect(() => () => window.clearTimeout(leaving.current), []);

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
  const up = Boolean(status?.active) && reach === "connected";
  const state = up ? "is-up" : status?.active && reach === "checking" ? "is-checking" : "is-down";
  const pill: HostState = {
    state,
    text: up
      ? `Connected to ${mini}`
      : ((status?.active ? words?.headline : null) ??
        (state === "is-checking" ? `Connecting to ${mini}…` : `Disconnected from ${mini}`)),
    title:
      words && !up
        ? diagnosisText(words)
        : state === "is-down"
          ? "Can't reach your host. Open Devices to see why."
          : "Connection to your host",
  };
  const needs = useNeeds(phone && connected, refreshSignal);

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
    if (!welcomeOwed("voice", false)) return void voiceAgent();
    void loadWelcome()
      .catch(() => {})
      .then(() => withViewTransition(() => setVoiceWelcome(true)));
  }
  function closeVoiceWelcome(): void {
    markWelcomed("voice");
    setVoiceWelcome(false);
  }
  async function voiceAgent(): Promise<void> {
    if (mac) return talkToKleio();
    if (!(await callKleio())) setVoiceNeedsKey(true);
  }

  function press(label: string, open: () => void): void {
    if (prefersStill() || typeof document.startViewTransition !== "function") return open();
    setPressed(label);
    window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(open, PRESS_MS);
  }
  /** What pointing at a plate, or reaching it by keyboard, does. */
  function pointing(label: string, on: boolean): React.ComponentProps<typeof KleioPlate> {
    const says = HINTS[label];
    const show = (el: HTMLElement): void => {
      if (on) lit.current = el;
      setHint(says ?? null);
    };
    const hide = (): void => {
      lit.current = null;
      setHint(null);
    };
    return {
      label,
      ...(says ? { "aria-description": says } : {}),
      style: {
        viewTransitionName: pressed === label && !voiceWelcome ? "room-plate" : undefined,
      },
      onPointerEnter: (event) => {
        if (event.pointerType === "mouse") show(event.currentTarget);
      },
      onPointerLeave: hide,
      onFocus: (event) => {
        if (event.currentTarget.matches(":focus-visible")) show(event.currentTarget);
      },
      onBlur: hide,
    };
  }

  return (
    <div className="home kleio-home" data-tauri-drag-region>
      {backgroundOn && (
        <Optional>
          <Suspense fallback={null}>
            <HomeSmoke paused={covered || voiceWelcome} lit={lit} />
          </Suspense>
        </Optional>
      )}
      <div className="rf-home-mid" data-calm="" data-tauri-drag-region>
        <KleioMark />
        <div className={`rf-home-line${hint ? " is-hint" : ""}`}>
          {mac && !modelReady ? (
            <button type="button" className="st-text-btn" onClick={() => onSettings("providers")}>
              {refused
                ? `${refused} refused your key. Reconnect AI`
                : "Connect AI to send messages"}
            </button>
          ) : (
            <p>
              {hint ??
                (first
                  ? "Talk to your work: chat, code and specialists in one app."
                  : "What are we doing today?")}
            </p>
          )}
        </div>
      </div>
      <div className="rf-home-low" data-tauri-drag-region>
        {phone && (
          <HomeNeeds
            needs={needs}
            onOpen={({ where }) => {
              if (where.section === "specialists") onSpecialist(where.id);
              else if (where.section === "goals") onGoals();
              else openInFolder(onCode);
            }}
          />
        )}
        {/* Three to a row, two on the iPhone (refined/home.css). */}
        <div className="home-actions" {...(phone ? {} : { "data-calm": "" })}>
          {ways.map(({ label, on, open, keys, tip }) => (
            <KleioPlate
              key={label}
              {...pointing(label, on)}
              dimmed={!on}
              disabled={!on && !modelReady}
              aria-keyshortcuts={on ? keys : undefined}
              title={!on && !modelReady ? "Set up chat first" : tip}
              onClick={() => press(label, open)}
            />
          ))}
          <KleioPlate
            {...pointing(VOICE, voiceEnabled)}
            className="home-voice"
            dimmed={!voiceEnabled}
            disabled={!voiceEnabled}
            {...(voiceReady ? { "aria-keyshortcuts": "Meta+Shift+B" } : {})}
            title={talkTitle}
            onClick={() => press(VOICE, openVoice)}
          />
        </div>
      </div>
      <HomeStatus
        host={pill}
        name={atStart(mini)}
        version={version}
        onConnection={() => onSettings("connection")}
      />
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
        className="rf-icon-btn rf-home-gear"
        aria-label="Settings"
        title="Settings"
        onClick={() => (mac ? onSettings("setup") : onSettings())}
      >
        <GearSixIcon size={20} aria-hidden="true" />
      </button>
    </div>
  );
}
