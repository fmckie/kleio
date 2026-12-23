// Specialists (Blobs in the code): Kleio's helpers, each with one job. The list
// is their temple (refined/cast/TeamPage.tsx). A specialist opens into its chat, between
// the other work and what there is to know about it (refined/cast/CrewPage.tsx). New and
// edit are a full-page form (refined/cast/JobForm.tsx).
// Every change goes to the Mac mini, so every device sees it.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ConfirmModal } from "../ConfirmModal";
import { theme } from "../theme";
import { agentRowState } from "./AgentRow";
import { describeAutoSchedules } from "./blobFormat";
import { shortHost } from "./host-name";
import { KleioHead } from "./KleioChrome";
import type { HistoryEntry } from "../agent";
import { collectAssets, type Asset } from "./AssetsPanel";
import { fileOwner } from "./kleioFiles";
import { useMadeFiles } from "./refined/cast/madeFiles";
import {
  deleteBlob,
  errorText,
  getBlobActivity,
  getBlobSession,
  listBlobs,
  newBlobSession,
  type Blob,
  type BlobSaved,
} from "./kleioApi";
import { ThreadChat } from "./ThreadChat";
import { useKleioRemote } from "./useKleioRemote";
import { Welcome } from "./welcome/LazyWelcome";
import { useWelcome } from "./welcomeSeen";
import {
  RunsView,
  SpecialistFiles,
  SpecialistSetup,
  useRuns,
} from "./refined/cast/AboutSpecialist";
import { CrewPage } from "./refined/cast/CrewPage";
import { JobForm } from "./refined/cast/JobForm";
import { TeamPage, type TeamPageProps } from "./refined/cast/TeamPage";
import { specialistNews, useNews } from "./refined/news";

const REFRESH_MS = 10_000;

type View =
  | { kind: "list" }
  | { kind: "create"; job?: string }
  | { kind: "edit"; id: string }
  | { kind: "detail"; id: string; note?: string };

/** What the page opens on, instead of its list. */
export interface Opening {
  readonly id: string | null;
  readonly key: number;
  /** What a new one is for, already filled in. */
  readonly job?: string;
}

const viewOf = (open: Opening | undefined): View =>
  !open
    ? { kind: "list" }
    : open.id
      ? { kind: "detail", id: open.id }
      : { kind: "create", ...(open.job ? { job: open.job } : {}) };

export function BlobsPage({
  onClose,
  onOpenApps,
  onGroups,
  open,
}: {
  /** Leave Specialists (Back on the list). */
  onClose: () => void;
  /** Open the Apps page (a "Connect apps" button on the list). */
  onOpenApps?: () => void;
  /** Go to Groups: puts the Specialists and Groups switch at the top of the list. */
  onGroups?: () => void;
  /** Open straight into this one's chat; null for the form for a new one. `key` is new
   *  each time, so asking for the same one again opens it again. */
  open?: Opening | undefined;
}): React.ReactElement {
  const [blobs, setBlobs] = useState<Blob[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>(() => viewOf(open));
  const [last, setLast] = useState<string>();
  const [opened, setOpened] = useState(open?.key);
  if (open && open.key !== opened) {
    setOpened(open.key);
    setView(viewOf(open));
  }

  const load = useCallback(async (): Promise<void> => {
    try {
      setBlobs(await listBlobs());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const count = blobs?.length ?? null;
  const [welcome, closeWelcome] = useWelcome(
    "specialists",
    view.kind === "list" && count !== null ? count > 0 : null,
  );
  const [news, closeNews] = useNews(
    "specialists",
    view.kind === "list" && blobs && !welcome
      ? (since) =>
          specialistNews(blobs, since, (blob) => {
            setView({ kind: "detail", id: blob.id });
          })
      : null,
  );

  function saved(r: BlobSaved): void {
    void load();
    const before = view.kind === "edit" ? byId(view.id) : undefined;
    const hadTimes = before?.schedules.some((s) => s.source === "auto") ?? false;
    const note = describeAutoSchedules(r.autoSchedules, hadTimes);
    setView({ kind: "detail", id: r.blob.id, ...(note ? { note } : {}) });
  }

  const byId = (id: string): Blob | undefined => blobs?.find((b) => b.id === id);
  const toList = (): void => setView({ kind: "list" });
  const back = (id: string): void => {
    setLast(id);
    toList();
  };

  if (view.kind === "create" || view.kind === "edit") {
    const blob = view.kind === "edit" ? byId(view.id) : undefined;
    const form = {
      ...(blob ? { blob } : {}),
      others: (blobs ?? []).filter((b) => b.id !== blob?.id),
      onSaved: saved,
      onCancel: () => setView(blob ? { kind: "detail", id: blob.id } : { kind: "list" }),
    };
    const startJob = view.kind === "create" ? view.job : undefined;
    return (
      <JobForm {...form} {...(startJob ? { startJob } : {})} onChanged={load} onDeleted={toList} />
    );
  }

  if (view.kind === "detail") {
    const blob = byId(view.id);
    if (!blob) {
      return (
        <>
          <KleioHead onBack={toList} title="Specialists" />
          <div className="picker-empty" style={{ color: theme.textMuted }}>
            {blobs === null ? (
              "Loading…"
            ) : (
              <>
                <span>That specialist no longer exists.</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={toList}>
                  All specialists
                </button>
              </>
            )}
          </div>
        </>
      );
    }
    return (
      <AgentDetail
        key={blob.id}
        blob={blob}
        {...(view.note ? { note: view.note } : {})}
        onBack={() => back(blob.id)}
        onEdit={() => setView({ kind: "edit", id: blob.id })}
        onChanged={load}
        onDeleted={() => {
          toList();
          void load();
        }}
      />
    );
  }

  return (
    <>
      <Team
        blobs={blobs}
        error={error}
        first={last}
        onClose={onClose}
        onCreate={() => setView({ kind: "create" })}
        onChanged={load}
        onOpen={(id) => setView({ kind: "detail", id })}
        onEdit={(id) => setView({ kind: "edit", id })}
        {...(onOpenApps ? { onOpenApps } : {})}
        {...(onGroups ? { onGroups } : {})}
      />
      {welcome && (
        <Welcome
          section="specialists"
          onStart={() => {
            closeWelcome();
            setView({ kind: "create" });
          }}
          onPick={(job) => {
            closeWelcome();
            setView({ kind: "create", job });
          }}
          onClose={closeWelcome}
        />
      )}
      {news && (
        <Welcome
          section="specialists"
          news={news}
          onStart={() => news.items[0]?.open()}
          onClose={closeNews}
        />
      )}
    </>
  );
}

/** The list, told which host the specialists work on. */
function Team(props: Omit<TeamPageProps, "hostLabel">): React.ReactElement {
  const host = useKleioRemote().status?.active?.host;
  return <TeamPage {...props} hostLabel={host ? shortHost(host) : "your host"} />;
}

// ─── one agent ────────────────────────────────────────────────────────────

/** The tab looked at last: another specialist opens on the same one. */
let lastTab = "runs";

function AgentDetail({
  blob,
  note,
  onBack,
  onEdit,
  onChanged,
  onDeleted,
}: {
  blob: Blob;
  note?: string;
  onBack: () => void;
  onEdit: () => void;
  onChanged: () => Promise<void>;
  onDeleted: () => void;
}): React.ReactElement {
  const [tab, setTab] = useState(lastTab);
  const [asking, setAsking] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [starting, setStarting] = useState(false);
  // Bumped after a fresh conversation: the chat remounts onto the new pin.
  const [chatKey, setChatKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const resolve = useCallback(() => getBlobSession(blob.id), [blob.id]);
  const activity = useCallback(() => getBlobActivity(blob.id), [blob.id]);
  const owner = useMemo(() => fileOwner(blob.id), [blob.id]);
  const runs = useRuns(blob.id);
  // The files this specialist linked in the conversation, newest first.
  const [linked, setAssets] = useState<readonly Asset[]>([]);
  const [said, setSaid] = useState(0);
  const assets = useMadeFiles("specialist", blob.id, linked, `${said} ${blob.running}`);
  const onHistory = useCallback(
    (history: readonly HistoryEntry[]) => {
      setSaid(history.length);
      setAssets(
        collectAssets(
          history,
          (m) => (m.role === "assistant" ? owner : null),
          () => blob.name,
        ),
      );
    },
    [owner, blob.name],
  );

  async function remove(): Promise<string | null> {
    try {
      await deleteBlob(blob.id);
    } catch (e) {
      return errorText(e);
    }
    onDeleted();
    return null;
  }

  async function startFresh(): Promise<void> {
    setStarting(true);
    setError(null);
    try {
      await newBlobSession(blob.id);
      setAssets([]);
      setChatKey((k) => k + 1);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStarting(false);
      setConfirmNew(false);
    }
  }

  return (
    <>
      <CrewPage
        kind="specialist"
        id={blob.id}
        name={blob.name}
        under={agentRowState(blob).text}
        back={{ name: "Specialists", run: onBack }}
        live={blob.waiting ? "you" : blob.running ? "working" : null}
        acts={[
          {
            label: "New conversation",
            under: "This one stays on your host",
            disabled: starting,
            run: () => setConfirmNew(true),
          },
          { label: "Edit", under: "Its job, looks and times", run: onEdit },
          { label: "Delete", tab: "setup", run: () => setAsking(true) },
        ]}
        tab={tab}
        onTab={(next) => {
          lastTab = next;
          setTab(next);
          setAsking(false);
        }}
        tabs={[
          {
            id: "runs",
            name: "Runs",
            count: runs.runs?.length ?? 0,
            body: () => <RunsView blob={blob} {...runs} onChanged={onChanged} />,
          },
          {
            id: "files",
            name: "Files",
            count: assets.length,
            body: () => <SpecialistFiles assets={assets} name={blob.name} onError={setError} />,
          },
          {
            id: "setup",
            name: "Setup",
            body: () => (
              <SpecialistSetup
                blob={blob}
                onChanged={onChanged}
                reload={runs.reload}
                onEdit={onEdit}
                onDelete={remove}
                asking={asking}
                onAsking={setAsking}
              />
            ),
          },
        ]}
      >
        {note && <p className="rf-talk-note kleio-page-note">{note}</p>}
        {error && (
          <p className="kleio-error kleio-page-error" role="alert">
            {error}
          </p>
        )}
        <ThreadChat
          key={chatKey}
          label={blob.name}
          resolve={resolve}
          owner={owner}
          onHistory={onHistory}
          activity={activity}
          onEdit={onEdit}
        />
      </CrewPage>
      {confirmNew && (
        <ConfirmModal
          title="Start a new conversation?"
          message={`Every device switches to a fresh conversation with ${blob.name}. The old one stays on your host.`}
          confirmLabel="New conversation"
          busy={starting}
          onConfirm={() => void startFresh()}
          onClose={() => setConfirmNew(false)}
        />
      )}
    </>
  );
}
