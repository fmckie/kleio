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
import { HomeBackgroundButton } from "../HomeBackgroundButton";
import { isPhone } from "../platform";
import { SoundButton } from "../SoundButton";
import { toast } from "../toast";
import { isThisMac, shortHost } from "./host-name";
import { HostNotifications } from "./HostNotifications";
import { useKleioRemote } from "./useKleioRemote";
import { showWelcomesAgain } from "./welcomeSeen";

interface Props {
  /** Called with the saved folder, so the screen can say so. */
  onSaved?: (projectsRoot: string) => void;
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
    <div className="gn-page">
      <section className="gn-lead" aria-labelledby={`${id}-folder`}>
        <h2 className="st-label" id={`${id}-folder`}>
          Project folder
        </h2>
        {!read || !status ? (
          <p role="status">Checking the project folder…</p>
        ) : !read.ok ? (
          <div className="st-row">
            <p role="alert">
              {read.reconnecting
                ? `Reconnecting to ${destination}. Try again once connected.`
                : `Couldn't read the project folder. ${read.error}`}
            </p>
            <button
              className="btn btn-ghost"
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
            <p className="kl-quiet-line" id={`${id}-destination`}>
              New projects are created on {destination}.
              {!local &&
                ` Enter the full folder path on ${destination}, not on this ${isPhone() ? "iPhone" : "Mac"}.`}
            </p>
            <form
              className="tl-add-row"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <input
                ref={fieldRef}
                className="tl-input"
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
                  className="modal-btn"
                  disabled={busy || picking}
                  onClick={() => void browse()}
                >
                  {"Browse…"}
                </button>
              )}
              <button
                type="submit"
                // The page's filled button only while there is something to save.
                className={`modal-btn gn-save${dirty && !busy ? " primary" : ""}`}
                disabled={!dirty || picking}
                // While it saves it keeps focus and ignores presses.
                aria-disabled={busy || undefined}
                title={!dirty && trimmed !== "" ? "No changes to save" : undefined}
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </form>
            {error && (
              <p role="alert" className="settings-desc is-error">
                {error}
              </p>
            )}
          </>
        )}
      </section>

      <div className="kl-quiet-row">
        {status?.active?.deviceId && (
          <HostNotifications key={status.active.deviceId} active={status.active} />
        )}
        {permissions?.applicable && (
          <section className="kl-quiet" aria-labelledby={`${id}-permissions`}>
            <h2 className="st-label" id={`${id}-permissions`}>
              Permissions
            </h2>
            <p className="kl-quiet-line">
              Full Disk Access lets Kleio read protected files on this Mac, including files outside
              your projects.
            </p>
            <div className="kl-quiet-body">
              {permissions.granted ? (
                <p className="settings-status is-good" role="status" tabIndex={-1} ref={statusRef}>
                  <CheckCircleIcon size={16} weight="fill" aria-hidden="true" />
                  Full Disk Access is granted.
                </p>
              ) : (
                <>
                  <button
                    ref={grantRef}
                    type="button"
                    // Save takes the fill while there is something to save.
                    className={`modal-btn gn-grant${dirty ? "" : " primary"}`}
                    onClick={() => void openPermissionsSettings()}
                  >
                    Grant Permissions…
                  </button>
                  <p className="kl-quiet-note">
                    System Settings opens: switch Kleio on there, then come back.
                  </p>
                </>
              )}
            </div>
          </section>
        )}
        <section className="kl-quiet st-row" aria-labelledby={`${id}-sound`}>
          <h2 className="st-label" id={`${id}-sound`}>
            Sound
          </h2>
          <SoundButton variant="settings" />
        </section>
        <section className="kl-quiet st-row" aria-labelledby={`${id}-background`}>
          <h2 className="st-label" id={`${id}-background`}>
            Home background
          </h2>
          <HomeBackgroundButton />
        </section>
        <section className="kl-quiet st-row" aria-labelledby={`${id}-welcomes`}>
          <h2 className="st-label" id={`${id}-welcomes`}>
            Welcomes
          </h2>
          <button
            type="button"
            className="modal-btn"
            onClick={() =>
              showWelcomesAgain()
                ? toast("Each section will introduce itself the next time you open it.")
                : toast("Couldn't save that on this device.", "error")
            }
          >
            Show welcomes again
          </button>
        </section>
      </div>
    </div>
  );
}
