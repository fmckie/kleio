// A group's chat: the same page as one specialist's (refined/cast/CrewPage.tsx), with
// everyone in it standing on the message box. It reads and sends through useGroupChat.

import { useMemo, useState } from "react";
import { canHostHere } from "./thisMac";
import { ConfirmModal } from "../ConfirmModal";
import { LinkHandlerProvider, Markdown } from "../Markdown";
import { roomOf } from "./castLayout";
import { FileCards } from "./FileCard";
import { fileLinks, fileOwner } from "./kleioFiles";
import { useMadeFiles } from "./refined/cast/madeFiles";
import { deleteGroup, errorText, type Blob } from "./kleioApi";
import { GroupFiles, GroupSetup, WhosIn } from "./refined/cast/AboutGroup";
import { CrewPage } from "./refined/cast/CrewPage";
import type { PurposeGroup } from "./refined/cast/GroupHall";
import { RoomAsk } from "./refined/cast/RoomAsk";
import { RoomBox } from "./refined/cast/RoomBox";
import { callsIn, letGo, RoomHello, RoomPerch } from "./refined/cast/RoomCrew";
import { boldCalls, RoomBy, RoomEndings, RoomYours } from "./refined/cast/RoomTalk";
import { TalkSteps } from "./refined/cast/TalkSteps";
import { MESSAGE_MAX, plural, useGroupChat } from "./useGroupChat";
import "./refined/cast/team.css";
import "./refined/cast/talk.css";
import "./refined/cast/room.css";

/** The tab looked at last: another group opens on the same one. */
let lastTab = "who";

export function CastRoom({
  group,
  blobs,
  onBack,
  onEdit,
  onDeleted,
  onSpecialist,
}: {
  group: PurposeGroup;
  blobs: Blob[];
  onBack: () => void;
  onEdit: () => void;
  onDeleted: () => void;
  /** Opens a member's own chat. */
  onSpecialist?: (id: string) => void;
}): React.ReactElement {
  const {
    messages,
    typing,
    outcomes,
    asks,
    members,
    byId,
    busy,
    draft,
    error,
    assets: linked,
    activity,
    answerAsk,
    confirmNew,
    dictation,
    followHandlers,
    inputRef,
    linkHandler,
    loaded,
    logRef,
    mention,
    polledAt,
    send,
    sending,
    setConfirmNew,
    setDraft,
    setError,
    showDictation,
    startFresh,
    starting,
    stop,
    stopping,
  } = useGroupChat(group, blobs);
  const assets = useMadeFiles("group", group.id, linked, `${messages.length} ${typing.length}`);
  const [tab, setTab] = useState(lastTab);
  const [sure, setSure] = useState(false);
  const room = useMemo(
    () => roomOf(members, { typing, outcomes, messages }),
    [members, typing, outcomes, messages],
  );
  const called = useMemo(
    () => [...new Set(callsIn(draft, members).map((call) => call.blob))],
    [draft, members],
  );
  const asking = Object.keys(asks);
  // The turn is on you: nobody is shown busy, though you can still stop them.
  const waiting = asking.length > 0;
  const hello = loaded && messages.length === 0 && !busy && !waiting;
  const gone = group.members.length - members.length;
  // Tapping someone writes their name for you, or takes it out again.
  function call(member: Blob): void {
    if (!called.includes(member)) return mention(member.name);
    setDraft((d) => letGo(d, member, members));
    inputRef.current?.focus();
  }

  async function remove(): Promise<string | null> {
    try {
      await deleteGroup(group.id);
    } catch (e) {
      return errorText(e);
    }
    onDeleted();
    return null;
  }

  return (
    <>
      <CrewPage
        kind="group"
        id={group.id}
        name={group.name}
        under={
          waiting ? "Waiting for you" : busy ? "Answering" : plural(group.members.length, "member")
        }
        back={{ name: "Groups", run: onBack }}
        live={waiting ? "you" : busy ? "working" : null}
        acts={[
          {
            label: "New conversation",
            under: "This one stays on your host",
            disabled: starting,
            run: () => setConfirmNew(true),
          },
          { label: "Edit", under: "Who is in it, and what it is for", run: onEdit },
          { label: "Delete", tab: "setup", run: () => setSure(true) },
        ]}
        tab={tab}
        onTab={(next) => {
          lastTab = next;
          setTab(next);
          setSure(false);
        }}
        tabs={[
          {
            id: "who",
            name: "Who’s in",
            count: members.length,
            body: (away) => (
              <WhosIn
                group={group}
                room={room}
                asking={asking}
                gone={gone}
                onCall={(member) => {
                  away();
                  call(member);
                }}
                {...(onSpecialist ? { onOpen: onSpecialist } : {})}
                onEdit={onEdit}
              />
            ),
          },
          {
            id: "files",
            name: "Files",
            count: assets.length,
            body: () => <GroupFiles assets={assets} byId={byId} onError={setError} />,
          },
          {
            id: "setup",
            name: "Setup",
            body: () => (
              <GroupSetup
                group={group}
                onEdit={onEdit}
                onDelete={remove}
                asking={sure}
                onAsking={setSure}
              />
            ),
          },
        ]}
      >
        <div className="cast-room-main rf-talk">
          {gone > 0 && (
            <p className="rf-room-note">
              {plural(gone, "deleted specialist")}. Edit the group to remove{" "}
              {gone === 1 ? "it" : "them"}.
            </p>
          )}
          <div
            ref={logRef}
            className="kleio-transcript cast-thread"
            role="log"
            aria-live="polite"
            aria-label={`${group.name} conversation`}
            tabIndex={0}
            {...followHandlers}
          >
            <div className="rf-talk-column">
              {!loaded && !error && <p className="rf-talk-hint">Opening…</p>}
              {hello && (
                <RoomHello
                  name={group.name}
                  aim={group.aim}
                  room={room}
                  called={called}
                  note={
                    canHostHere()
                      ? "@mention who you want, or let everyone take turns. If AI turn-taking is on, Typesafe Jev receives specialist details and recent messages to choose who replies. Check Group chats in Settings → Kleio."
                      : "Say hello. The best-placed specialist starts, or @mention who you want, in order."
                  }
                  busy={sending}
                  onCall={call}
                  onSay={(words) => void send(words)}
                  onEdit={onEdit}
                />
              )}
              {messages.map((m) => {
                if (m.author === "you")
                  return <RoomYours key={m.id} message={m} members={members} />;
                const owner = fileOwner(m.author, group.id);
                return (
                  <div key={m.id} className="cast-msg">
                    <RoomBy blob={byId.get(m.author)} name={m.authorName} at={m.at} />
                    <div className="assistant-text">
                      <div className="cast-bub">
                        <LinkHandlerProvider value={linkHandler(m.author)}>
                          <Markdown>{boldCalls(m.text, members)}</Markdown>
                        </LinkHandlerProvider>
                      </div>
                      <FileCards owner={owner} links={fileLinks(m.text, owner)} />
                    </div>
                  </div>
                );
              })}
              <RoomEndings members={members} outcomes={outcomes} />
              {Object.entries(asks).map(([bid, prompt], i) => (
                <RoomAsk
                  key={prompt.id}
                  blob={byId.get(bid)}
                  name={byId.get(bid)?.name ?? "A specialist"}
                  prompt={prompt}
                  typed={i === 0}
                  onSend={(answers) => answerAsk(bid, prompt, answers)}
                  onTypeInstead={(seed) => {
                    setDraft((d) => d + seed);
                    inputRef.current?.focus();
                  }}
                />
              ))}
              {/* One waiting on your answer has its question above instead. */}
              {typing
                .filter((id) => !asks[id])
                .map((id) => {
                  const name = byId.get(id)?.name ?? "Someone";
                  return (
                    <div key={id} className="cast-msg" role="status">
                      <RoomBy blob={byId.get(id)} name={name} word="is answering" />
                      <TalkSteps
                        entries={activity[id] ?? []}
                        nowMs={polledAt}
                        live
                        label={`What ${name} is doing`}
                      />
                    </div>
                  );
                })}
            </div>
          </div>

          <form
            className="kleio-composer cast-composer"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            {error && (
              <p className="rf-talk-error" role="alert">
                {error}
              </p>
            )}
            <RoomPerch room={room} called={called} asking={asking} hello={hello} onCall={call} />
            <RoomBox
              label={group.name}
              inputRef={inputRef}
              draft={draft}
              onDraft={setDraft}
              max={MESSAGE_MAX}
              dictation={showDictation ? dictation : null}
              running={!waiting && (busy || sending)}
              waiting={waiting}
              stopping={stopping}
              onSend={() => void send()}
              onStop={() => void stop()}
            />
          </form>
        </div>
      </CrewPage>
      {confirmNew && (
        <ConfirmModal
          title="Start a new conversation?"
          message={`Every device switches to a fresh conversation with ${group.name}, and any reply in progress stops. The old one stays on your host.`}
          confirmLabel="New conversation"
          busy={starting}
          onConfirm={() => void startFresh()}
          onClose={() => setConfirmNew(false)}
        />
      )}
    </>
  );
}
