import { useEffect, useId, useRef, useState } from "react";
import { CheckCircleIcon } from "@phosphor-icons/react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  getPermissionsStatus,
  readSettings,
  type SettingsRead,
  openPermissionsSettings,
  saveSettings,
  type PermissionsStatus,
} from "../agent";
import { setHomeBackgroundEnabled, useHomeBackgroundEnabled } from "../home-background";
import { isPhone } from "../platform";
import { isSoundEnabled, playSound, setSoundEnabled } from "../sounds";
import { toast } from "../toast";
import { isThisMac, shortHost } from "./host-name";
import { HostNotifications } from "./HostNotifications";
import { useKleioRemote } from "./useKleioRemote";
import { showWelcomesAgain } from "./welcomeSeen";
import { Fold } from "./refined/Fold";
import "./refined/settings-pages.css";

interface Props {
  /** Called with the saved folder, so the screen can say so. */
  onSaved?: (projectsRoot: string) => void;
}

/** One setting: what it is, a line on it if it needs one, and its choice at the end. */
function Setting({
  name,
  line,
  children,
}: {
  name: string;
  line?: React.ReactNode;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <li className="rf-set-row">
      <div className="rf-set-two">
        <span>{name}</span>
        {line}
      </div>
      {children}
    </li>
  );
}

function Switch({
  name,
  on,
  onChange,
}: {
  name: string;
  on: boolean;
  onChange: (on: boolean) => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={name}
      className="rf-set-switch"
      onClick={() => onChange(!on)}
    >
      <span aria-hidden="true" />
    </button>
  );
}

export function GeneralPage({ onSaved }: Props): React.ReactElement {
  const id = useId();
  const { status } = useKleioRemote();
  const host = status?.active?.host;
  const local = !!status && !isPhone() && (!status.active || isThisMac(host));
  const destination = local ? "this Mac" : host ? shortHost(host) : "your host";
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<SettingsRead | null>(null);
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const [folder, setFolder] = useState("");
  // The folder as last saved. Null until one has been: the app then shows its
  // default, which Home doesn't count as set, so it can be saved as it stands.
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [permissions, setPermissions] = useState<PermissionsStatus | null>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const grantRef = useRef<HTMLButtonElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // Grant had keyboard focus when access was granted: the status line takes it.
  const grantHadFocus = useRef(false);
  const [sound, setSound] = useState(isSoundEnabled);
  const background = useHomeBackgroundEnabled();
  // Opens by itself while access is missing, and then stays as it is.
  const [lessUsed, setLessUsed] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    void readSettings()
      .then((result) => {
        if (!live) return;
        setRead(result);
        if (!result.ok) return;
        const s = result.settings;
        setFolder(s.projectsRoot);
        setSaved((s.configured ?? Boolean(s.projectsRoot)) ? s.projectsRoot : null);
      })
      .catch((e: unknown) => {
        if (live) setRead({ ok: false, reconnecting: false, error: String(e) });
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  // Access is granted outside the app (System Settings), so it is read again
  // whenever the window regains focus.
  useEffect(() => {
    let live = true;
    const refresh = (): void =>
      void getPermissionsStatus().then((next) => {
        if (!live) return;
        const grant = grantRef.current;
        if (next.granted && grant && document.activeElement === grant) grantHadFocus.current = true;
        setPermissions(next);
        if (next.applicable && !next.granted) setLessUsed((was) => was ?? true);
      });
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      window.removeEventListener("focus", refresh);
    };
  }, []);

  useEffect(() => {
    if (!permissions?.granted || !grantHadFocus.current) return;
    grantHadFocus.current = false;
    statusRef.current?.focus();
  }, [permissions]);

  const trimmed = folder.trim();
  const dirty = trimmed !== "" && (saved === null || trimmed !== saved.trim());

  async function browse(): Promise<void> {
    if (!local || picking || busy) return;
    setPicking(true);
    setError("");
    try {
      const picked = await open({ directory: true, multiple: false, title: "Projects folder" });
      if (typeof picked === "string") setFolder(picked);
    } catch (e) {
      setError(`Couldn't open the folder picker. ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setPicking(false);
    }
  }

  async function save(): Promise<void> {
    if (!dirty || busy || picking || !read?.ok || !status) return;
    setError("");
    setBusy(true);
    try {
      await saveSettings(trimmed);
      setSaved(trimmed);
      // The field shows what was saved, without any spaces typed around it.
      setFolder(trimmed);
      onSaved?.(trimmed);
      // Save goes off now, so focus would be lost with it.
      fieldRef.current?.focus();
    } catch (e) {
      const message = `Couldn't save: ${e instanceof Error ? e.message : String(e)}`;
      setError(message);
      toast(message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rf-set-page">
      <section className="rf-set-stack" aria-labelledby={`${id}-folder`}>
        <h2 className="rf-set-name" id={`${id}-folder`}>
          Project folder
        </h2>
        {!read || !status ? (
          <p className="rf-set-sub" role="status">
            Checking the project folder…
          </p>
        ) : !read.ok ? (
          <div className="rf-set-wrong">
            <p role="alert">
              {read.reconnecting
                ? `Reconnecting to ${destination}. Try again once connected.`
                : `Couldn't read the project folder. ${read.error}`}
            </p>
            <button
              type="button"
              className="rf-quiet"
              onClick={() => {
                setRead(null);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            <form
              className="rf-set-folder"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <input
                ref={fieldRef}
                className="rf-set-input"
                value={folder}
                placeholder="/Users/you/gg-projects"
                aria-label="Project folder"
                aria-describedby={`${id}-destination`}
                readOnly={busy || picking}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                onChange={(e) => {
                  setFolder(e.target.value);
                  setError("");
                }}
              />
              {/* The folder lives on the host; the iPhone's own file picker could
              only hand back a path on the phone. */}
              {local && (
                <button
                  type="button"
                  className="rf-quiet"
                  disabled={busy || picking}
                  onClick={() => void browse()}
                >
                  {"Browse…"}
                </button>
              )}
              <button
                type="submit"
                // The page's filled button only while there is something to save.
                className={dirty && !busy ? "rf-go" : "rf-quiet"}
                disabled={!dirty || picking}
                // While it saves it keeps focus and ignores presses.
                aria-disabled={busy || undefined}
                title={!dirty && trimmed !== "" ? "No changes to save" : undefined}
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </form>
            <p className="rf-set-sub" id={`${id}-destination`}>
              New projects are created on {destination}.
              {!local &&
                ` Enter the full folder path on ${destination}, not on this ${isPhone() ? "iPhone" : "Mac"}.`}
            </p>
            {error && (
              <p role="alert" className="rf-set-sub is-error">
                {error}
              </p>
            )}
          </>
        )}
      </section>

      <ul className="rf-set-list" aria-label="On this device">
        <Setting name="Sounds">
          <Switch
            name="Sounds"
            on={sound}
            onChange={(next) => {
              setSoundEnabled(next);
              setSound(next);
              if (next) playSound("click");
            }}
          />
        </Setting>
        <Setting name="Moving background on Home">
          <Switch
            name="Moving background on Home"
            on={background}
            onChange={setHomeBackgroundEnabled}
          />
        </Setting>
      </ul>

      {status?.active?.deviceId && (
        <div className="rf-set-notices">
          <HostNotifications key={status.active.deviceId} active={status.active} />
        </div>
      )}

      <div>
        <Fold
          className="rf-text rf-set-less"
          label="Less used"
          open={lessUsed ?? false}
          onOpenChange={setLessUsed}
        >
          <ul className="rf-set-list" aria-label="Less used">
            <Setting
              name="Section introductions"
              line={<span className="rf-set-sub">See each one again on your next visit</span>}
            >
              <button
                type="button"
                className="rf-text"
                aria-label="Show again: section introductions"
                onClick={() =>
                  showWelcomesAgain()
                    ? toast("Each section will introduce itself the next time you open it.")
                    : toast("Couldn't save that on this device.", "error")
                }
              >
                Show again
              </button>
            </Setting>
            {permissions?.applicable && (
              <Setting
                name="Full Disk Access"
                line={
                  <>
                    <span className="rf-set-sub">
                      Lets Kleio read protected files on this Mac, including files outside your
                      projects.
                    </span>
                    {permissions.granted ? (
                      <p className="rf-set-sub is-good" role="status" tabIndex={-1} ref={statusRef}>
                        <CheckCircleIcon size={16} weight="fill" aria-hidden="true" />
                        Full Disk Access is granted.
                      </p>
                    ) : (
                      <span className="rf-set-sub">
                        System Settings opens: switch Kleio on there, then come back.
                      </span>
                    )}
                  </>
                }
              >
                {!permissions.granted && (
                  <button
                    ref={grantRef}
                    type="button"
                    // Save takes the fill while there is something to save.
                    className={dirty ? "rf-quiet" : "rf-go"}
                    aria-label="Allow… Full Disk Access"
                    onClick={() => void openPermissionsSettings()}
                  >
                    Allow…
                  </button>
                )}
              </Setting>
            )}
          </ul>
        </Fold>
      </div>
    </div>
  );
}
