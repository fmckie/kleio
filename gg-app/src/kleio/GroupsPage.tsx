// Groups: a group chat with several specialists at once, from the Kleio host.
// The list is a temple they stand in (CastGroups.tsx), new and edit its form
// (CastGroupForm.tsx) and a group's chat its room (CastRoom.tsx), on the desktop
// and the iPhone alike.

import { useCallback, useEffect, useState } from "react";
import { theme } from "../theme";
import type { Opening } from "./BlobsPage";
import { CastGroupForm } from "./CastGroupForm";
import { CastGroups } from "./CastGroups";
import { CastRoom } from "./CastRoom";
import { KleioHead } from "./KleioChrome";
import { listBlobs, listGroups, errorText, type Blob, type Group } from "./kleioApi";

const LIST_REFRESH_MS = 10_000;

type View =
  | { kind: "list" }
  | { kind: "chat"; id: string }
  // `from`: where Cancel goes back to. The list can open the form itself.
  | { kind: "form"; id: string | null; from?: "list" };

const viewOf = (open: Opening | undefined): View =>
  !open
    ? { kind: "list" }
    : open.id
      ? { kind: "chat", id: open.id }
      : { kind: "form", id: null, from: "list" };

export function GroupsPage({
  onClose,
  onOpenApps,
  onSpecialists,
  onSpecialist,
  open,
}: {
  /** Leave Groups (Back on the list). */
  onClose: () => void;
  /** Open the Apps page (a "Connect apps" button on the list). */
  onOpenApps?: () => void;
  /** Go to Specialists: puts the Specialists and Groups switch at the top of the list. */
  onSpecialists?: () => void;
  /** Open a specialist's own chat. */
  onSpecialist?: (id: string) => void;
  /** Open straight into this group's chat; null for the form for a new one. */
  open?: Opening | undefined;
}): React.ReactElement {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [blobs, setBlobs] = useState<Blob[]>([]);
  const [view, setView] = useState<View>(() => viewOf(open));
  const [last, setLast] = useState<string>();
  const [opened, setOpened] = useState(open?.key);
  if (open && open.key !== opened) {
    setOpened(open.key);
    setView(viewOf(open));
  }
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [g, b] = await Promise.all([listGroups(), listBlobs()]);
      setGroups(g);
      setBlobs(b);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), LIST_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const toList = (): void => {
    setView({ kind: "list" });
    void load();
  };

  if (view.kind === "form") {
    const group = view.id ? groups?.find((g) => g.id === view.id) : undefined;
    const fromList = view.from === "list";
    return (
      <CastGroupForm
        {...(group ? { group } : {})}
        blobs={blobs}
        taken={(groups ?? []).map((g) => g.name)}
        {...(group && !fromList ? { back: group.name } : {})}
        onCancel={() =>
          setView(group && !fromList ? { kind: "chat", id: group.id } : { kind: "list" })
        }
        onSaved={(g) => {
          setView({ kind: "chat", id: g.id });
          void load();
        }}
        onDeleted={toList}
      />
    );
  }

  if (view.kind === "chat") {
    const group = groups?.find((g) => g.id === view.id);
    if (group) {
      return (
        <CastRoom
          key={group.id}
          group={group}
          blobs={blobs}
          onBack={() => {
            setLast(group.id);
            toList();
          }}
          onEdit={() => setView({ kind: "form", id: group.id })}
          onDeleted={toList}
          {...(onSpecialist ? { onSpecialist } : {})}
        />
      );
    }
    if (groups === null)
      return (
        <>
          <KleioHead onBack={toList} title="Groups" />
          <div className="picker-empty" style={{ color: theme.textMuted }}>
            Loading…
          </div>
        </>
      );
  }

  const list = {
    groups,
    blobs,
    error,
    first: last,
    onClose,
    onCreate: () => setView({ kind: "form", id: null }),
    onOpen: (id: string) => setView({ kind: "chat", id }),
    ...(onOpenApps ? { onOpenApps } : {}),
    ...(onSpecialists ? { onSpecialists } : {}),
  };
  return <CastGroups {...list} onEdit={(id) => setView({ kind: "form", id, from: "list" })} />;
}
