// Make or edit a group: what it is for, who is in it, its name and who answers.
// Laid out as the specialist's form is (refined/cast/JobForm.tsx).

import { useEffect, useId, useState } from "react";
import { CheckIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { ConfirmModal } from "../ConfirmModal";
import { isPhone } from "../platform";
import { lookOf } from "./blobLook";
import { GROUP_NAME_MAX, HOW_IT_WORKS, MAX_MEMBERS, type GroupFormProps } from "./groupParts";
import {
  createGroup,
  deleteGroup,
  errorText,
  listModels,
  updateGroup,
  type Blob,
} from "./kleioApi";
import { God } from "./refined/cast/God";
import { Echo } from "./refined/cast/Echo";
import { readAim } from "./refined/cast/readAim";
import { FormHead } from "./refined/cast/TeamHead";
import {
  GroupHall,
  type GroupAnswers,
  type PurposeGroup,
  type PurposeInput,
  type PurposeOffer,
} from "./refined/cast/GroupHall";
import { Fold } from "./refined/Fold";
import { canHostHere } from "./thisMac";
import { groupMembers } from "./useGroupChat";
import "./refined/refined.css";
import "./refined/cast/job-form.css";
import "./refined/cast/group-form.css";

/** The most the host keeps of what a group is for. */
const AIM_MAX = 300;
const NONE: readonly string[] = [];
/** How long the typing rests before who steps up is read again. */
const HEAR_MS = 420;
/** From here on, say how long it is. */
const AIM_COUNT_FROM = 240;
/** With more specialists than this, there is a box to find one. */
const FIND_FROM = 12;

const AIMS = [
  ["Plan a trip", "Plan the trip, from flights to dinner."],
  ["Ship a launch", "Get the launch written, tested and out."],
  ["Keep money straight", "Keep the receipts, bills and budget straight."],
  ["Throw a party", "Throw a birthday party for twelve."],
] as const;

const ANSWERS: readonly (readonly [GroupAnswers | null, string, string])[] = [
  [null, "They work it out", "They decide who starts, and hand on until it is done."],
  ["best", "Whoever fits best", "You get one reply."],
  ["everyone", "Everyone", "You get one reply from each of them."],
];

const listed = (all: readonly string[]): string =>
  all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : (all[0] ?? "");

export function CastGroupForm({
  group: given,
  blobs,
  taken = NONE,
  back = "Groups",
  onSaved,
  onCancel,
  onDeleted,
}: Omit<GroupFormProps, "group"> & {
  group?: PurposeGroup;
  /** Where `onCancel` goes. */
  back?: string;
}): React.ReactElement {
  // As it was when the form opened: the list is read again every few seconds behind it.
  const [group] = useState(given);
  const [aim, setAim] = useState(group?.aim ?? "");
  // Null: as the purpose suggests, until you set it.
  const [ownName, setName] = useState<string | null>(group?.name ?? null);
  const [picked, setMembers] = useState<readonly string[] | null>(group?.members ?? null);
  const [heard, setHeard] = useState(() => readAim("", [], []));
  const [answers, setAnswers] = useState<GroupAnswers | null>(group?.answers ?? null);
  const [offer, setOffer] = useState<PurposeOffer | null>(null);
  const [query, setQuery] = useState("");
  const [pointed, setPointed] = useState<Blob | null>(null);
  const [asking, setAsking] = useState<"leave" | "delete" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();
  const ids = {
    form: `${formId}-form`,
    aim: `${formId}-aim`,
    name: `${formId}-name`,
    long: `${formId}-long`,
  };

  useEffect(() => {
    let live = true;
    listModels().then(
      (m) => {
        if (live) setOffer(m);
      },
      // The form then goes by what the group itself carries.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  const hasAim = offer?.groupAim === true || group?.aim !== undefined;
  const offered =
    offer?.groupAnswers ?? (group?.answers !== undefined ? ["best", "everyone"] : null);
  const choices = offered ? ANSWERS.filter(([v]) => v === null || offered.includes(v)) : [];

  // A pause in the typing, so nobody steps up and away at every letter.
  useEffect(() => {
    if (group) return;
    const id = window.setTimeout(() => setHeard(readAim(aim, blobs, taken)), HEAR_MS);
    return () => window.clearTimeout(id);
  }, [aim, blobs, group, taken]);
  const members = picked ?? heard.who;
  const name = ownName ?? (members.length > 0 ? heard.name : "");

  const byId = new Map(blobs.map((b) => [b.id, b]));
  const chosen = groupMembers({ members: [...members] }, byId);
  // A deleted specialist still counts on the host, so it is shown and can be taken out.
  const missing = members.filter((id) => !byId.has(id));
  const full = members.length >= MAX_MEMBERS;
  const q = query.trim().toLowerCase();
  const found = blobs.filter((b) => !q || `${b.name} ${b.job}`.toLowerCase().includes(q));

  const purpose = aim.trim();
  // Counted as the host counts: an emoji is one.
  const length = [...purpose].length;
  const over = hasAim ? length - AIM_MAX : 0;
  const aimChanged = hasAim && purpose !== (group?.aim ?? "");
  const answersChanged = choices.length > 0 && answers !== (group?.answers ?? null);
  const was = group?.members ?? [];
  const dirty =
    aimChanged ||
    answersChanged ||
    (ownName ?? "").trim() !== (group?.name ?? "") ||
    (picked ?? []).length !== was.length ||
    (picked ?? []).some((id, i) => id !== was[i]);
  const canSave =
    !saving && Boolean(name.trim()) && members.length > 0 && over <= 0 && (!group || dirty);
  const title = group ? `Edit ${group.name}` : "New group";

  const toggle = (id: string): void =>
    setMembers((own) => {
      const cur = own ?? heard.who;
      return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(0, MAX_MEMBERS);
    });
  const leave = (): void => {
    if (dirty) setAsking("leave");
    else onCancel();
  };

  async function save(): Promise<void> {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const input: PurposeInput = {
      name: name.trim(),
      // The form shows neither; they are kept for the devices that do.
      emoji: group?.emoji ?? "💬",
      color: group?.color ?? "lilac",
      members: [...members],
      // Only what you changed: older hosts know neither, and unset stays unset.
      ...(aimChanged ? { aim: purpose || null } : {}),
      ...(answersChanged ? { answers } : {}),
    };
    try {
      onSaved(group ? await updateGroup(group.id, input) : await createGroup(input));
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  }

  async function remove(): Promise<void> {
    if (!group) return;
    setAsking(null);
    setSaving(true);
    setError(null);
    try {
      await deleteGroup(group.id);
      onDeleted();
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  }

  const need =
    members.length === 0 ? "Pick at least one" : !name.trim() ? "Give the group a name" : "";
  const how = HOW_IT_WORKS.slice(answers === null && !canHostHere() ? 0 : 1);

  return (
    <div className="rf-job">
      <FormHead to={back} onBack={leave} title={title} />
      <div className="rf-job-main">
        <div className="rf-job-hall rf-band-hall">
          <GroupHall
            groups={[
              {
                id: "this",
                name: name.trim() || "Name us",
                crew: chosen.map((b) => ({ id: b.id, look: lookOf(b) })),
                line: listed(chosen.map((b) => b.name)) || "Empty, until someone steps up",
              },
            ]}
            chosen={chosen.length > 0 ? "this" : null}
            places={1}
          />
        </div>
        <div className="rf-job-side">
          <div className="rf-job-scroll">
            <form
              id={ids.form}
              aria-label={title}
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              {hasAim ? (
                <>
                  <label className="rf-job-ask" htmlFor={ids.aim}>
                    {group ? "What are they working on?" : "What should they work on together?"}
                  </label>
                  <div className="rf-job-box">
                    <Echo text={aim} said={!group && picked === null ? heard.said : []} />
                    <textarea
                      id={ids.aim}
                      autoFocus={!group && !isPhone()}
                      value={aim}
                      placeholder="Say it in a sentence, or just pick who’s in."
                      aria-invalid={over > 0}
                      aria-describedby={over > 0 ? ids.long : undefined}
                      onChange={(e) => setAim(e.target.value)}
                    />
                  </div>
                  {over > 0 ? (
                    <p id={ids.long} className="rf-job-error rf-band-count" role="alert">
                      {`Keep it to ${AIM_MAX} characters. This is ${over} too many.`}
                    </p>
                  ) : (
                    length >= AIM_COUNT_FROM && (
                      <p className="rf-job-note rf-band-count">
                        {length} / {AIM_MAX}
                      </p>
                    )
                  )}
                  {!group && !purpose && members.length === 0 && (
                    <div className="rf-job-opts rf-band-tries" role="group" aria-label="Examples">
                      {AIMS.map(([label, words]) => (
                        <button key={label} type="button" onClick={() => setAim(words)}>
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <h2 className="rf-job-ask rf-band-ask">
                  {group ? "Who is in it?" : "Who should work together?"}
                </h2>
              )}
              <div className="rf-job-line is-name">
                <label className="rf-job-row" htmlFor={ids.name}>
                  <span className="rf-job-key">Name</span>
                  <input
                    id={ids.name}
                    value={name}
                    maxLength={GROUP_NAME_MAX}
                    required
                    autoFocus={!isPhone() && (Boolean(group) || !hasAim)}
                    autoComplete="off"
                    placeholder="Give it a name"
                    onChange={(e) => setName(e.target.value)}
                    onBlur={() => {
                      if (!group && ownName !== null && !ownName.trim()) setName(null);
                    }}
                  />
                  {ownName === null && name && <span className="rf-job-from">suggested</span>}
                </label>
              </div>
            </form>

            <section className="rf-job-line rf-band-in" aria-label="Who’s in">
              <div className="rf-band-head">
                <h3>Who’s in</h3>
                {blobs.length > FIND_FROM && (
                  <label>
                    <MagnifyingGlassIcon size={14} aria-hidden="true" />
                    <input
                      type="search"
                      placeholder="Find by name or job"
                      aria-label="Find a specialist by name or job"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                )}
                <span className="rf-job-from">
                  {members.length} of {MAX_MEMBERS}
                  {full && ". The group is full"}
                </span>
              </div>
              {blobs.length === 0 && missing.length === 0 ? (
                <p className="rf-job-note">No specialists yet. Create one first.</p>
              ) : (
                <>
                  <p className="rf-job-note rf-band-say">
                    {pointed ? (
                      <>
                        <strong>{pointed.name}</strong> {pointed.job}
                      </>
                    ) : (
                      `Pick one to ${MAX_MEMBERS}. ${isPhone() ? "Tap" : "Point at"} someone to see what they do.`
                    )}
                  </p>
                  <ul className="rf-band-picks" onPointerLeave={() => setPointed(null)}>
                    {missing.map((id) => (
                      <li key={id}>
                        <button
                          type="button"
                          aria-pressed={true}
                          aria-description={`${isPhone() ? "Tap" : "Click"} to take it out of the group`}
                          onClick={() => toggle(id)}
                        >
                          <span className="rf-band-gone" aria-hidden="true" />
                          <span>Deleted specialist</span>
                        </button>
                      </li>
                    ))}
                    {found.map((b) => {
                      const on = members.includes(b.id);
                      return (
                        <li key={b.id}>
                          <button
                            type="button"
                            aria-pressed={on}
                            aria-description={b.job}
                            disabled={!on && full}
                            onPointerEnter={() => setPointed(b)}
                            onFocus={() => setPointed(b)}
                            onClick={() => {
                              setPointed(b);
                              toggle(b.id);
                            }}
                          >
                            <God look={lookOf(b)} size={34} still />
                            <span>{b.name}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {found.length === 0 && q && <p className="rf-job-note">Nobody matches that.</p>}
                </>
              )}
              <p className="rf-job-note">
                Everyone in the group sees all of its messages, each other’s too.
              </p>
            </section>

            {choices.length > 0 && (
              <div className="rf-job-line">
                <Fold
                  className="rf-job-row"
                  label={
                    <>
                      <span className="rf-job-key">Who answers</span>
                      <span className="rf-job-value">
                        {ANSWERS.find(([v]) => v === answers)?.[1]}
                      </span>
                    </>
                  }
                >
                  <div className="rf-job-in">
                    <div className="rf-band-answers" role="group" aria-label="Who answers">
                      {choices.map(([value, label, why]) => (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={value === answers}
                          onClick={() => setAnswers(value)}
                        >
                          <span className="rf-two">
                            <strong>{label}</strong>
                            <span>{why}</span>
                          </span>
                          {value === answers && <CheckIcon size={14} aria-hidden="true" />}
                        </button>
                      ))}
                    </div>
                    <p className="rf-job-note">
                      You can always choose yourself: write @ and their name.
                    </p>
                  </div>
                </Fold>
              </div>
            )}
            <div className="rf-job-line">
              <Fold
                className="rf-job-row"
                label={<span className="rf-job-value">How a group works</span>}
              >
                <ul className="rf-job-in rf-band-how">
                  {how.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </Fold>
            </div>
            {canHostHere() && (
              <p className="rf-job-note rf-band-jev">
                To let AI choose who replies, open Group chats in Settings, under Kleio. While it is
                on, Typesafe Jev receives specialist details and recent messages. While it is off,
                simpler rules decide.
              </p>
            )}
          </div>
          {error && (
            <p className="rf-job-error" role="alert">
              {error}
            </p>
          )}
          <div className="rf-job-foot">
            {group && (
              <button
                type="button"
                className="rf-text"
                disabled={saving}
                onClick={() => setAsking("delete")}
              >
                Delete
              </button>
            )}
            <button type="button" className="rf-text" onClick={leave}>
              Cancel
            </button>
            <span className="rf-job-from">{need}</span>
            <button type="submit" form={ids.form} className="rf-job-go" disabled={!canSave}>
              {saving ? "Saving…" : group ? "Save" : "Bring them together"}
            </button>
          </div>
        </div>
      </div>
      {asking === "leave" && (
        <ConfirmModal
          title="Leave without saving?"
          message="What you changed here isn't saved."
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          onConfirm={() => {
            setAsking(null);
            onCancel();
          }}
          onClose={() => setAsking(null)}
        />
      )}
      {asking === "delete" && group && (
        <ConfirmModal
          title={`Delete ${group.name}?`}
          message="The group chat and its messages go. Its specialists stay. This can't be undone."
          confirmLabel="Delete"
          onConfirm={() => void remove()}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}
