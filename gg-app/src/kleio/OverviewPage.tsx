import { ConnectedMark, FirstChat } from "./FirstChat";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { isSessionLost, onSessionRenewed, reconnectingWords } from "../session-renewal";
import {
  ArrowClockwiseIcon,
  BrainIcon,
  CaretRightIcon,
  CpuIcon,
  DeviceMobileIcon,
  HardDrivesIcon,
  MicrophoneIcon,
  PuzzlePieceIcon,
  SquaresFourIcon,
  WaveformIcon,
  type Icon,
} from "@phosphor-icons/react";
import {
  authStatusWithError,
  getLocalModels,
  subscribe,
  listMcpServers,
  listMemories,
  waitForReady,
  type AuthStatusResult,
} from "../agent";
import { localStorageOrNull, markSetupSeen } from "../app-entry-view";
import type { SettingsTabId } from "../SettingsScreen";
import { canHostHere } from "./thisMac";
import { isPhone } from "../platform";
import { hostRowWords } from "./AlwaysOn";
import { connectionState } from "./connectionState";
import { atStart, isThisMac, shortHost } from "./host-name";
import { askHostKind, rememberedHostKind, useHostReach, useHostReachWords } from "./hostReach";
import {
  errorText,
  getDictationSetup,
  getSetupStatus,
  getVoiceStatus,
  KleioApiError,
  listConnections,
  type ConnectionList,
  type DictationSetup,
  type HostKind,
  type SetupStatus,
  type VoiceStatus,
} from "./kleioApi";
import { quotableMemories } from "./quotableMemories";
import {
  FINISH_HEADLINE,
  finishLine,
  OverviewStepLine,
  OverviewWelcome,
  stepLine,
  useOverviewMoments,
} from "./OverviewMoments";
import { keyNotChecked, refusedProvider } from "../provider-state";
import { usableEndpoint } from "./privateModels";
import { CHAT_STEPS as REQUIRED } from "./overviewSeen";
import { leaveSettingsIntent } from "./settingsIntent";
import { useKleioRemote } from "./useKleioRemote";
import { VOICE_LABELS } from "./VoiceCard";

/**
 * A row's mark. `ok` is fine; `fault` is broken; `signin` and `unset` wait on
 * you; the rest (optional, waiting on the host, can't check, still asking)
 * are quiet.
 */
type Mark = "ok" | "fault" | "signin" | "unset" | "optional" | "waiting" | "unknown" | "checking";
type RowId =
  "groups" | "host" | "models" | "voice" | "apps" | "tools" | "dictation" | "brain" | "iphone";

interface RowState {
  mark: Mark;
  status: string;
  /** Still asking for the first time: the page waits for it before it speaks. */
  pending?: true;
  /** Couldn't be read: the status is announced and the row offers Try again. */
  failed?: true;
  /** Needs a key only the admin device can add: no action from here. */
  adminOnly?: true;
}
interface Row extends RowState {
  id: RowId;
  area: string;
  glyph: Icon;
  /** What it does for you: the row's first line. */
  benefit: string;
  tab: SettingsTabId;
  /** A quiet extra on a row that is fine (the host's "Keep it on"). */
  extra?: string;
}

/** Coming back to the window re-reads everything, at most this often. */
export const REREAD_MS = 5_000;
/** How long a blank page waits for slow answers before showing the rows anyway. */
export const SETTLE_MS = 1_500;

/** An answer: undefined while asking, Error when it couldn't. Kept while re-asking. */
type Asked<T> = T | undefined | Error;

function useAsk<T>(ask: () => Promise<T>, tick: number): Asked<T> {
  const [value, setValue] = useState<Asked<T>>(undefined);
  useEffect(() => {
    let live = true;
    ask().then(
      (v) => live && setValue(v),
      (e: unknown) => live && setValue(e instanceof Error ? e : new Error(String(e))),
    );
    return () => {
      live = false;
    };
    // Asked again on each tick; `ask` itself never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  return value;
}

/**
 * The providers, once this window's session is up: the host answers for a
 * session only, and Overview can open before there is one (a first run does).
 */
async function providersOnceReady(): Promise<AuthStatusResult> {
  await waitForReady().catch(() => {});
  return authStatusWithError();
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function partOfDay(hour: number): string {
  return hour < 5 ? "evening" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
}

const CHECKING: RowState = { mark: "checking", status: "Checking…", pending: true };
const OLD_HOST: RowState = { mark: "unknown", status: "Update Kleio on your host to check" };

/** A read that failed: an older host can't say; anything else says why. */
function couldnt(e: Error, oldStatuses: readonly number[] = [404]): RowState {
  if (e instanceof KleioApiError && oldStatuses.includes(e.status)) return OLD_HOST;
  return { mark: "unknown", status: `Couldn't check: ${errorText(e)}`, failed: true };
}

export function OverviewPage({
  onOpenTab,
  onStartChat,
}: {
  onStartChat?: (modelId?: string) => void;
  onOpenTab: (tab: SettingsTabId) => void;
}): React.ReactElement {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const reach = useHostReach();
  const words = useHostReachWords();
  const remote = useKleioRemote().status;
  const host = remote?.active?.host ?? remote?.paired?.host;
  const hostName = host ? shortHost(host) : "your host";

  // Seeing Overview, however it was reached, means it needn't open by itself again.
  useEffect(() => markSetupSeen(localStorageOrNull()), []);

  // Back from another window or the browser: ask again, so a step done
  // elsewhere shows here. Never while hidden, and not more than once in a while.
  const [tick, setTick] = useState(0);
  const asked = useRef(0);
  useEffect(() => {
    asked.current = Date.now();
  }, []);
  const again = useCallback((force: boolean): void => {
    if (document.visibilityState === "hidden") return;
    const now = Date.now();
    if (!force && now - asked.current < REREAD_MS) return;
    asked.current = now;
    setTick((t) => t + 1);
  }, []);
  // The host restarted and this window's session is back: read it all again.
  useEffect(() => onSessionRenewed(() => setTick((t) => t + 1)), []);
  useEffect(() => {
    const back = (): void => again(false);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [again]);

  useEffect(
    () =>
      subscribe((e) => {
        if (e.type === "models_change" || e.type === "auth_change") setTick((t) => t + 1);
      }),
    [],
  );
  const auth = useAsk<AuthStatusResult>(providersOnceReady, tick);
  const local = useAsk(getLocalModels, tick);
  const voice = useAsk<VoiceStatus>(getVoiceStatus, tick);
  const setup = useAsk<SetupStatus>(getSetupStatus, tick);
  const apps = useAsk<ConnectionList>(listConnections, tick);
  const dictation = useAsk<DictationSetup>(getDictationSetup, tick);
  const memories = useAsk(listMemories, tick);
  const mcp = useAsk(() => listMcpServers(), tick);
  // Whether the host stays on: asked once, else what it last said.
  const [hostKind, setHostKind] = useState<HostKind | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void askHostKind().then((kind) => live && setHostKind(kind ?? rememberedHostKind()));
    return () => {
      live = false;
    };
  }, []);

  // A blank page doesn't wait for ever on one slow answer.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setWaited(true), SETTLE_MS);
    return () => window.clearTimeout(t);
  }, []);

  const offline = reach === "disconnected";
  const admin = setup instanceof Error || setup === undefined ? true : setup.admin;
  const waiting: RowState = { mark: "waiting", status: `Waiting for ${hostName}` };
  // ui-design: keep middot-join — matches the optional Tools, Dictation and Brain rows.
  const needsKey = (key: string): RowState =>
    admin
      ? { mark: "optional", status: `Optional · needs ${key}` }
      : {
          mark: "optional",
          status: `Optional · needs ${key}, from your admin device`,
          adminOnly: true,
        };

  const here = isThisMac(host);
  const stays = hostRowWords(hostKind, hostName);
  const host_: Row = {
    id: "host",
    area: here ? "This Mac" : "Host",
    glyph: HardDrivesIcon,
    benefit: here ? "This Mac" : reach === "connected" ? stays.benefit : `Lives on ${hostName}`,
    tab: "connection",
    ...(reach === "connected"
      ? {
          mark: "ok",
          status: here ? "Kleio runs here" : stays.status,
          ...(!here && stays.keepOn ? { extra: "Keep it on" } : {}),
        }
      : reach === "checking"
        ? CHECKING
        : {
            mark: "fault",
            status: words ? words.headline.replace(/[.…]$/, "") : "Can't reach it right now",
          }),
  };

  const signedIn =
    auth instanceof Error || auth === undefined
      ? []
      : auth.providers
          .filter((p) => p.connected)
          // Usable, so the row is met; the words don't claim more than is known.
          .map((p) => (keyNotChecked(p) ? `${p.label} (key not checked yet)` : p.label));
  const privateNames =
    local instanceof Error || local === undefined
      ? []
      : local.endpoints.filter(usableEndpoint).map((e) => e.label);
  const models = [...signedIn, ...privateNames];
  const lostKey =
    auth instanceof Error || auth === undefined ? undefined : refusedProvider(auth.providers);
  const readError =
    (auth instanceof Error ? auth : auth?.error) || (local instanceof Error ? local : local?.error);
  const models_: Row = {
    id: "models",
    area: "Models",
    glyph: CpuIcon,
    benefit: "Thinks with the models you choose",
    tab: "providers",
    ...(auth === undefined || local === undefined
      ? CHECKING
      : isSessionLost(readError)
        ? { mark: "waiting", status: reconnectingWords(hostName) }
        : readError
          ? { mark: "fault", status: "Couldn't read your AI providers", failed: true }
          : models.length > 0
            ? { mark: "ok", status: list(models) }
            : lostKey
              ? {
                  mark: "fault",
                  status: `${lostKey.apiKeyLabel ?? lostKey.label} refused your key`,
                }
              : { mark: "unset", status: "Needs an AI provider" }),
  };

  const voice_: Row = {
    id: "voice",
    area: "Voice",
    glyph: WaveformIcon,
    benefit: "Talk to Kleio out loud",
    tab: "kleio",
    ...(offline
      ? waiting
      : voice === undefined
        ? CHECKING
        : voice instanceof Error
          ? couldnt(voice)
          : voice.ready
            ? {
                mark: "ok",
                // "Marin (natural, recommended)" is the picker's; the row wants the name.
                status: `Ready, in ${(VOICE_LABELS[voice.voice] ?? voice.voice).replace(/ \(.*$/, "")}'s voice`,
              }
            : needsKey("an OpenAI key")),
  };

  const conns = apps instanceof Error || apps === undefined ? [] : apps.connections;
  const broken = conns.filter((c) => ["expired", "failed"].includes(connectionState(c.status)));
  const connected = conns.filter((c) => connectionState(c.status) === "connected");
  const apps_: Row = {
    id: "apps",
    area: "Apps",
    glyph: SquaresFourIcon,
    benefit: "Gets things done in your apps",
    tab: "apps",
    ...(offline
      ? waiting
      : setup === undefined
        ? CHECKING
        : setup instanceof Error
          ? couldnt(setup)
          : setup.keys.composio === "missing"
            ? needsKey("a Composio key")
            : apps === undefined
              ? CHECKING
              : apps instanceof Error
                ? couldnt(apps)
                : broken.length > 0
                  ? {
                      mark: "signin",
                      status: `${list(broken.map((c) => c.name))} ${broken.length === 1 ? "needs" : "need"} signing in again`,
                    }
                  : connected.length > 0
                    ? { mark: "ok", status: list(connected.map((c) => c.name)) }
                    : { mark: "ok", status: "Ready, no apps added yet" }),
  };

  // Local: the MCP servers this Mac's agent uses. Optional until one fails. A
  // list that couldn't be read comes back empty (agent.ts), so it reads as none.
  const servers = mcp instanceof Error || mcp === undefined ? null : mcp;
  const down = servers?.filter((s) => !s.ok) ?? [];
  const failing = down.filter((s) => !s.requiresAuth);
  const toolCount = servers?.reduce((n, s) => n + s.toolCount, 0) ?? 0;
  const needAuth = down.filter((s) => s.requiresAuth);
  const isnt = `${list(failing.map((s) => s.name))} ${failing.length === 1 ? "isn't" : "aren't"} working`;
  const signIn = `${list(needAuth.map((s) => s.name))} ${needAuth.length === 1 ? "needs" : "need"} signing in again`;
  const tools_: Row = {
    id: "tools",
    area: "Tools",
    glyph: PuzzlePieceIcon,
    benefit: "Uses your own tools and servers",
    tab: "mcp",
    ...(mcp === undefined
      ? CHECKING
      : servers === null || servers.length === 0
        ? { mark: "optional", status: "Optional · add your own MCP servers" }
        : failing.length > 0
          ? {
              mark: "fault",
              // Both kinds, so the row names every server the headline counts.
              status: [isnt, ...(needAuth.length > 0 ? [signIn] : [])].join(" \u00b7 "),
            }
          : down.length > 0
            ? { mark: "signin", status: signIn }
            : {
                mark: "ok",
                status: `${servers.length} ${servers.length === 1 ? "server" : "servers"}, ${toolCount} ${toolCount === 1 ? "tool" : "tools"}`,
              }),
  };

  const mac = canHostHere();
  const dictation_: Row = {
    id: "dictation",
    area: "Dictation",
    glyph: MicrophoneIcon,
    benefit: "Speak instead of typing",
    tab: "kleio",
    ...(offline
      ? waiting
      : dictation === undefined
        ? CHECKING
        : dictation instanceof Error
          ? // A host from before this step: 404 for an admin device, 403 for any other.
            couldnt(dictation, [403, 404])
          : (
              {
                ready: { mark: "ok", status: `Ready, on ${hostName}` },
                downloading: { mark: "checking", status: "Downloading…" },
                loading: { mark: "checking", status: "Getting ready…" },
                absent: {
                  mark: "optional",
                  status: mac
                    ? `Optional · speech model download on ${hostName}`
                    : `Optional · runs privately on ${hostName}`,
                },
                failed: { mark: "fault", status: "The download didn't finish" },
                unsupported: { mark: "unknown", status: `Not available on ${hostName}` },
              } satisfies Record<DictationSetup["state"], RowState>
            )[dictation.state]),
  };

  const mems = memories instanceof Error || memories === undefined ? null : memories.memories;
  const brain_: Row = {
    id: "brain",
    area: "Brain",
    glyph: BrainIcon,
    benefit: "Remembers what matters to you",
    tab: "kleio",
    ...(memories === undefined
      ? CHECKING
      : memories instanceof Error || mems === null
        ? couldnt(memories instanceof Error ? memories : new Error("no answer"), [])
        : mems.length === 0
          ? {
              mark: mac ? "ok" : "optional",
              status: mac ? "Brain is on. No memories saved yet" : "Optional · introduce yourself",
            }
          : {
              mark: "ok",
              status: `${mems.length} ${mems.length === 1 ? "memory" : "memories"}, shared by every device`,
            }),
  };

  const rows = mac ? [host_, models_] : [host_];
  if (!isPhone() && remote?.active?.admin && !offline) {
    rows.push({
      id: "iphone",
      area: "iPhone",
      glyph: DeviceMobileIcon,
      benefit: "Connect the iPhone app",
      mark: "optional",
      status: "Optional · scan a QR code to pair",
      tab: "connection",
    });
  }
  if (!mac) rows.push(models_);
  rows.push(voice_, apps_, tools_, dictation_, brain_);
  if (mac)
    rows.push({
      id: "groups",
      area: "Group chats",
      benefit: "Choose which specialist replies",
      glyph: SquaresFourIcon,
      tab: "kleio",
      ...(offline
        ? waiting
        : setup === undefined
          ? CHECKING
          : setup instanceof Error
            ? couldnt(setup)
            : setup.keys.typesafe === "missing"
              ? admin
                ? { mark: "optional", status: "Optional. Simple turn-taking is on" }
                : needsKey("a Typesafe key")
              : { mark: "ok", status: "Typesafe Jev enabled" }),
    });
  const required = [host_, models_];
  const done = required.filter((r) => r.mark === "ok").length;
  const settled = remote !== null && required.every((r) => !r.pending);
  const needs = rows.find((r) => r.mark === "fault" || r.mark === "signin");

  const showAreas = expanded ?? !!needs;
  const moments = useOverviewMoments({
    marks: { host: host_.mark, models: models_.mark, voice: voice_.mark, apps: apps_.mark },
    settled,
    fault: needs !== undefined,
    hostName: host ? shortHost(host) : null,
    hostKnown: remote !== null,
  });

  if (moments.welcome === "showing") return <OverviewWelcome line={moments.welcomeLine} />;
  if (moments.welcome || (!settled && !waited))
    return <div className="ov-page is-loading" aria-busy="true" />;

  // ── what to say ────────────────────────────────────────────────────────────
  // The next needed step this device can take; a key only the admin can add isn't one.
  const next = settled && host_.mark === "ok" && models_.mark === "unset" ? models_ : undefined;
  const left = Boolean(next);
  const canChat = settled && done === REQUIRED.length && onStartChat;

  const quoted = mems ? quotableMemories(mems)[0] : undefined;
  // The finish keeps the headline for the visit, unless something needs a look.
  const finishing = moments.finish && settled && !needs && done === REQUIRED.length;
  /** A step first seen done on this visit, still done: its dot and segment fill. */
  const fresh = (row: Row): boolean =>
    row.mark === "ok" && (moments.fresh as readonly RowId[]).includes(row.id);

  let headline: string;
  let sub: string | null;
  if (offline) {
    headline = `${atStart(hostName)} isn't answering.`;
    sub = "I'll keep trying in the background. Fix shows what to check.";
  } else if (models_.mark === "waiting") {
    headline = models_.status;
    sub = null;
  } else if (mac && done === REQUIRED.length) {
    headline = "Kleio is ready";
    sub = needs ? `Chat works. Check ${needs.area} below.` : `Connected to ${hostName}.`;
  } else if (needs) {
    headline =
      needs.id === "tools"
        ? down.length === 1
          ? "One of your tools needs a look."
          : `${down.length} of your tools need a look.`
        : `${needs.area} needs a look.`;
    sub = `Use Fix to check ${needs.area} on ${hostName}.`;
  } else if (left) {
    headline = "How would you like to chat?";
    sub = null;
  } else if (finishing) {
    headline = FINISH_HEADLINE;
    sub = finishLine(rows.some((r) => r.mark === "optional"));
  } else {
    headline = `Good ${partOfDay(new Date().getHours())}.`;
    sub = `I'm on ${hostName}, and everything's running.`;
  }

  const listed = rows.filter((r) => r.id !== next?.id);

  const firstFix = rows.find((r) => r.mark === "fault" || r.mark === "signin")?.id;

  return (
    <div
      className={`ov-page${left ? " is-onboarding" : ""}${moments.arriving ? " is-arriving" : ""}`}
      aria-busy={settled ? undefined : true}
    >
      {/* Kleio speaks once every answer is in, so the headline never changes under you. */}
      {settled && (
        <header className="ov-head">
          {left && <ConnectedMark hostLabel={hostName} />}
          <h2 className="ov-headline">{headline}</h2>
          {sub && <p className="ov-sub">{sub}</p>}
        </header>
      )}

      {setup !== undefined && !(setup instanceof Error) && !setup.admin && (
        <p className="ov-note" role="note">
          This device shows what's done. Only your admin device can add or change keys.
        </p>
      )}

      {(left || finishing) && (
        <div
          className={left ? "sr-only" : "ov-progress"}
          role="progressbar"
          aria-label="Setup"
          aria-valuemin={0}
          aria-valuemax={REQUIRED.length}
          aria-valuenow={done}
          aria-valuetext={`${done} of ${REQUIRED.length} ready`}
        >
          {required.map((r) => (
            <span
              key={r.id}
              className={`ov-seg${r.mark === "ok" ? " is-done" : ""}${r.id === next?.id ? " is-next" : ""}${fresh(r) ? " is-fresh" : ""}`}
            />
          ))}
        </div>
      )}

      <OverviewStepLine
        lines={moments.said.map((step) => stepLine(step, host ? shortHost(host) : null))}
        leaving={moments.leaving}
        finishSaid={moments.finishSaid}
      />

      {settled && !left && !finishing && !offline && !needs && quoted && mems && (
        <a
          className="ov-memory"
          href="#kleio"
          onClick={(e) => {
            e.preventDefault();
            onOpenTab("kleio");
          }}
        >
          <span className="ov-glyph" aria-hidden="true">
            <BrainIcon size={18} weight="light" />
          </span>
          <span className="ov-memory-text">
            <span className="ov-memory-label">{`I remember ${mems.length} ${mems.length === 1 ? "thing" : "things"} about you`}</span>
            <span className="ov-memory-quote">{`“${quoted.text}”`}</span>
          </span>
          <CaretRightIcon className="ov-chevron" size={14} weight="light" aria-hidden="true" />
        </a>
      )}

      {canChat && (
        <div>
          <button type="button" className="btn btn-primary" onClick={() => onStartChat?.()}>
            Start chatting
          </button>
        </div>
      )}

      <FirstChat
        overview
        visible={left}
        providers={auth instanceof Error ? [] : (auth?.providers ?? [])}
        local={local instanceof Error ? { endpoints: [] } : (local ?? { endpoints: [] })}
        hostLabel={hostName}
        refresh={() => again(true)}
        {...(onStartChat ? { onStartChat } : {})}
        more={
          <button
            type="button"
            aria-controls="ov-areas"
            aria-expanded={showAreas}
            onClick={() => setExpanded(!showAreas)}
          >
            More settings <CaretRightIcon aria-hidden="true" />
          </button>
        }
      />
      {mac && !left && <h3 className="st-label">Your setup</h3>}
      <ul id="ov-areas" hidden={left && !showAreas} className="ov-rows" aria-label="Areas">
        {listed.map((row) => (
          <Fragment key={row.id}>
            {mac && !left && row === listed[2] && (
              <li>
                <h3 className="st-label">Explore more</h3>
              </li>
            )}
            <OverviewRow
              row={row}
              quiet={Boolean(next)}
              fresh={fresh(row)}
              primary={!canChat && !next && row.id === firstFix}
              onOpen={() => {
                if (row.id === "iphone") leaveSettingsIntent("connection-pair");
                onOpenTab(row.tab);
              }}
              onAct={() => {
                // Connection opens on what was asked for: its steps, or Always on.
                if (row.id === "host")
                  leaveSettingsIntent(row.extra ? "connection-always-on" : "connection-fix");
                // Apps and Tools open on what needs fixing.
                if (row.id === "apps") leaveSettingsIntent("apps-fix");
                if (row.id === "tools") leaveSettingsIntent("tools-fix");
                onOpenTab(row.tab);
              }}
              onRetry={() => again(true)}
            />
          </Fragment>
        ))}
      </ul>
    </div>
  );
}

function OverviewRow({
  row,
  quiet,
  fresh,
  primary,
  onOpen,
  onAct,
  onRetry,
}: {
  row: Row;
  /** Just seen done for the first time: its dot fills. */
  fresh: boolean;
  /** A hero holds the page's one filled button, so rows stay quiet. */
  quiet: boolean;
  /** The first row that needs fixing: its Fix is the page's one filled button. */
  primary: boolean;
  onOpen: () => void;
  /** Fix, or the row's quiet extra: opens its page on what was asked for. */
  onAct: () => void;
  /** Asks for everything again. */
  onRetry: () => void;
}): React.ReactElement {
  const Glyph = row.glyph;
  const body = (
    <>
      <span className="ov-glyph" aria-hidden="true">
        <Glyph size={18} weight="light" />
        <span className={`ov-dot is-${row.mark}${fresh ? " is-fresh" : ""}`} />
      </span>
      <span className="ov-text">
        <span className="ov-benefit">{row.benefit}</span>
        {/* Why a row couldn't be read is said aloud, not only shown. */}
        <span className="ov-status" role={row.failed ? "alert" : undefined}>
          {row.status}
        </span>
      </span>
    </>
  );
  const action =
    row.mark === "fault" || row.mark === "signin" ? (
      <button
        type="button"
        className={`btn ${primary ? "btn-primary" : "btn-ghost"} btn-sm ov-action`}
        onClick={onAct}
        aria-label={`Fix ${row.area}`}
      >
        Fix
      </button>
    ) : row.failed ? (
      <button
        type="button"
        className="st-text-btn"
        onClick={onRetry}
        aria-label={`Try again: ${row.area}`}
      >
        <ArrowClockwiseIcon size={12} weight="bold" aria-hidden="true" />
        Try again
      </button>
    ) : row.adminOnly ? null : row.mark === "unset" && !quiet ? (
      <button
        type="button"
        className="btn btn-ghost btn-sm ov-action"
        onClick={onOpen}
        aria-label={`Set up ${row.area}`}
      >
        Set up
      </button>
    ) : row.mark === "unset" || row.mark === "optional" ? (
      <button
        type="button"
        className="ov-text-action"
        onClick={onOpen}
        aria-label={`Set up ${row.area}`}
      >
        Set up
      </button>
    ) : row.extra ? (
      <button type="button" className="ov-text-action" onClick={onAct}>
        {row.extra}
      </button>
    ) : null;
  return (
    <li className={`ov-row is-${row.mark}`} data-row={row.id}>
      {row.mark === "ok" ? (
        <a
          className="ov-row-main ov-row-link"
          href={`#${row.tab}`}
          aria-label={
            row.area === row.benefit
              ? `${row.benefit}. ${row.status}. Open Connection.`
              : `${row.area}: ${row.benefit}. ${row.status}. Open ${row.area}.`
          }
          onClick={(e) => {
            e.preventDefault();
            onOpen();
          }}
        >
          {body}
          <CaretRightIcon className="ov-chevron" size={14} weight="light" aria-hidden="true" />
        </a>
      ) : (
        <div
          className="ov-row-main"
          role="group"
          aria-label={`${row.area}: ${row.benefit}. ${row.status}.`}
        >
          {body}
        </div>
      )}
      {action && <span className="ov-row-action">{action}</span>}
    </li>
  );
}
