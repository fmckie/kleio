import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowClockwiseIcon } from "@phosphor-icons/react";
import {
  addMcpServer,
  readMcpServers,
  listProjects,
  loginMcpServer,
  openUrl,
  removeMcpServer,
  subscribe,
  type DiscoveredProject,
  type McpServerRow,
  type SidecarEvent,
} from "../agent";
import { mcpRowNoteLines } from "../placeholder/McpRowNotes";
import { toast } from "../toast";
import { FixStepText } from "./FixSteps";
import { RemoveGroup, RemoveItem } from "./RemoveGroup";
import { takeSettingsIntent } from "./settingsIntent";

type Scope = "global" | "project";

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
const toolWords = (n: number): string => `${n} tool${n === 1 ? "" : "s"}`;
const rowKey = (s: McpServerRow): string => `${s.scope}:${s.name}`;

/**
 * A server's kind and where it runs, without anything that could hold a key:
 * an address's host, or a command's program name. The kind alone when neither
 * can be read.
 */
export function serverShortForm(server: Pick<McpServerRow, "kind" | "summary">): string {
  const summary = server.summary.trim();
  let short = "";
  if (server.kind === "http") {
    try {
      // `host` leaves out the path, the query and any sign-in part.
      short = new URL(summary).host;
    } catch {
      short = "";
    }
  } else {
    const program = (summary.split(/\s+/)[0] ?? "").split(/[\\/]/).pop() ?? "";
    // Only a plain program name: anything stranger could be a key.
    if (/^[\w.@+-]{1,40}$/.test(program)) short = program;
  }
  return short ? `${server.kind} · ${short}` : server.kind;
}

/**
 * A server Kleio chose not to start, and why: a project's server while the
 * project isn't trusted, or a package the guard flagged. Running its command
 * by hand is exactly what not to suggest, so these rows get no Fix. Recognised
 * by the sidecar's own wording (mcp-rows.ts, client.ts); anything else is an
 * ordinary failure.
 */
export function heldBack(server: McpServerRow): { why: string; next: string } | null {
  if (server.ok || server.requiresAuth || !server.error) return null;
  const first = server.error.split("\n")[0] ?? "";
  if (/^Project-scope server not connected\b/.test(first))
    return {
      why: "Not started. This project's servers aren't trusted yet.",
      next: "If you trust this project, add one of its servers again below, with One project chosen.",
    };
  // `MCP server "name" not started. Blocked install (rule): why`
  const blocked = /(?:^|\bnot started\. )(Blocked\b.*)$/.exec(first);
  if (blocked?.[1])
    return { why: blocked[1], next: "Remove it under Remove unless you're sure of it." };
  return null;
}

type RowState = "ok" | "auth" | "held" | "failed";

function rowState(server: McpServerRow): RowState {
  if (server.ok) return "ok";
  if (server.requiresAuth) return "auth";
  return heldBack(server) ? "held" : "failed";
}

const STATE_WORDS: Record<Exclude<RowState, "ok">, string> = {
  auth: "needs sign-in",
  held: "held back",
  failed: "failed",
};

function CheckSource({ server }: { server: McpServerRow }): React.ReactElement {
  const [show, setShow] = useState(false);
  const command = server.kind === "stdio";
  return (
    <>
      {command
        ? "Run its command in Terminal to see why it stops."
        : "Check this address opens and the server is up."}
      <div>
        <button
          type="button"
          className="st-text-btn"
          aria-expanded={show}
          onClick={() => setShow(!show)}
        >
          {show ? "Hide" : "Show"} {command ? "command" : "address"}
        </button>
        {!show && <span className="tl-note"> May contain a key.</span>}
      </div>
      {show && <FixStepText step={{ text: "", command: server.summary }} />}
    </>
  );
}

export function ToolsPage(): React.ReactElement {
  const [list, setList] = useState<{ cwd?: string; servers: McpServerRow[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [addError, setAddError] = useState("");
  const [authError, setAuthError] = useState<{ name: string; message: string } | null>(null);
  const request = useRef(0);
  const [line, setLine] = useState("");
  const [scope, setScope] = useState<Scope>("global");
  const [projects, setProjects] = useState<DiscoveredProject[]>([]);
  const [projectPath, setProjectPath] = useState("");
  const [busy, setBusy] = useState<"add" | "remove" | null>(null);
  const [folder, setFolder] = useState<string>();
  const listCwd = list?.cwd;
  const activeLogin = useRef<{ name: string; cwd?: string } | null>(null);
  const [loggingIn, setLoggingIn] = useState<string | null>(null);
  /** The failing server whose steps are open. */
  const [fixing, setFixing] = useState<string | null>(null);
  const id = useId();
  const lineRef = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<HTMLUListElement>(null);
  const removesRef = useRef<HTMLDivElement>(null);

  const locked = busy !== null || loggingIn !== null;
  const refresh = useCallback(async (cwd?: string): Promise<void> => {
    const token = ++request.current;
    setLoading(true);
    setReadError("");
    setFixing(null);
    // Only an in-place recheck may keep the previous rows on screen.
    setList((previous) => (previous?.cwd === cwd ? previous : null));
    try {
      const servers = await readMcpServers(cwd);
      if (request.current === token) setList({ cwd, servers });
    } catch (error) {
      if (request.current !== token) return;
      setList(null);
      setReadError(messageOf(error) || "Try again.");
    } finally {
      if (request.current === token) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function selectScope(next: Scope, cwd?: string): void {
    if (locked) return;
    landed.current = true;
    setLanding(null);
    setFixing(null);
    setScope(next);
    setFolder(cwd);
    setProjectPath(cwd ?? "");
    setFeedback("");
    setAddError("");
    setAuthError(null);
    if (cwd !== folder || !list) void refresh(cwd);
  }

  // A remote server's sign-in: the browser opens, then the list is read again.
  useEffect(() => {
    const unsub = subscribe((e: SidecarEvent) => {
      const d = e.data as Record<string, unknown>;
      const name = String(d.name ?? "");
      const login = activeLogin.current;
      if (!login || name !== login.name) return;
      switch (e.type) {
        case "mcp_auth_url":
          toast(`Opening your browser to sign in to "${name}"…`, "info");
          void openUrl(String(d.url ?? ""));
          break;
        case "mcp_auth_done": {
          activeLogin.current = null;
          setLoggingIn(null);
          const tools = Number(d.toolCount ?? 0);
          toast(`Signed in to "${name}" — ${toolWords(tools)}.`, "success");
          void refresh(login.cwd);
          break;
        }
        case "mcp_auth_error":
          activeLogin.current = null;
          setLoggingIn(null);
          setAuthError({ name, message: String(d.message ?? "Sign-in failed. Try again.") });
          toast(`Login failed for "${name}": ${String(d.message ?? "unknown error")}`, "error");
          break;
      }
    });
    return () => unsub();
  }, [refresh]);

  useEffect(() => {
    void listProjects()
      .then(setProjects)
      .catch(() => {});
  }, []);

  async function add(): Promise<void> {
    const trimmed = line.trim();
    if (!trimmed || locked || loading || !list) return;
    setFeedback("");
    setAddError("");
    if (scope === "project" && !listCwd) {
      setAddError("Enter or pick a project path first.");
      toast("Enter or pick a project path first.", "warning");
      return;
    }
    setBusy("add");
    try {
      const result = await addMcpServer(trimmed, scope, listCwd);
      setLine("");
      const message = result.connected
        ? `Added "${result.name}" — ${toolWords(result.toolCount)}.`
        : result.requiresAuth
          ? `Added "${result.name}". Click "Sign in" to connect.`
          : `Saved "${result.name}" (not connected${result.error ? `: ${result.error}` : ""}).`;
      setFeedback(message);
      toast(message, result.connected ? "success" : result.requiresAuth ? "info" : "warning");
      await refresh(listCwd);
    } catch (e) {
      setAddError(`Couldn't save this server. ${messageOf(e)}`);
      toast(messageOf(e), "error");
    } finally {
      setBusy(null);
    }
  }

  async function signIn(server: McpServerRow): Promise<void> {
    if (locked || loading || !list) return;
    setAuthError(null);
    const login = { name: server.name, cwd: listCwd };
    activeLogin.current = login;
    setLoggingIn(server.name);
    try {
      await loginMcpServer(
        server.name,
        server.scope,
        server.scope === "project" ? listCwd : undefined,
      );
      // The outcome arrives in the mcp_auth_* events above.
    } catch (e) {
      if (activeLogin.current !== login) return;
      activeLogin.current = null;
      setLoggingIn(null);
      setAuthError({ name: server.name, message: messageOf(e) });
      toast(messageOf(e), "error");
    }
  }

  // After a removal, focus goes to the next server's item; with none, to the field.
  const [removedAt, setRemovedAt] = useState<number | null>(null);
  useEffect(() => {
    if (removedAt === null) return;
    const next = removesRef.current?.children[removedAt]?.querySelector("button");
    if (next) next.focus();
    else lineRef.current?.focus();
    setRemovedAt(null);
  }, [removedAt]);

  async function remove(server: McpServerRow, at: number): Promise<void> {
    if (locked || loading || !list || (server.scope === "project" && !listCwd))
      throw new Error("Check the project and try again.");
    setBusy("remove");
    try {
      const { removed } = await removeMcpServer(server.name, server.scope, listCwd);
      if (!removed) throw new Error(`No "${server.name}" found.`);
      toast(`Removed "${server.name}".`, "success");
      await refresh(listCwd);
      setRemovedAt(at);
    } finally {
      setBusy(null);
    }
  }

  // Only the chosen scope's servers: the list holds both, and a project's row
  // shown under Global would have no project to be removed from.
  const visible = list?.servers.filter((s) => s.scope === scope) ?? [];
  const empty = visible.length === 0 && !loading;
  const total = visible.filter((s) => s.ok).reduce((n, s) => n + s.toolCount, 0);

  // What Overview's Fix asked for, if it did: read once, as the page opens.
  const [arrived] = useState(() => takeSettingsIntent() === "tools-fix");
  const landed = useRef(false);
  // The row to bring into view, once it is drawn (its scope, its steps).
  const [landing, setLanding] = useState<string | null>(null);
  useEffect(() => {
    if (!arrived || landed.current || !list) return;
    const { servers } = list;
    landed.current = true;
    // What Overview counted, in the order it matters: a server that failed, one
    // held back, then one that only needs signing in to.
    const target =
      servers.find((s) => rowState(s) === "failed") ??
      servers.find((s) => rowState(s) === "held") ??
      servers.find((s) => rowState(s) === "auth");
    if (!target) return;
    if (target.scope !== scope) setScope(target.scope);
    setLanding(rowKey(target));
  }, [arrived, list, scope]);
  useEffect(() => {
    if (landing === null) return;
    const row = [...(rowsRef.current?.children ?? [])].find(
      (li) => (li as HTMLElement).dataset.key === landing,
    );
    if (!row) return;
    row.scrollIntoView?.({ block: "nearest" });
    row.querySelector<HTMLElement>("[data-land]")?.focus();
    setLanding(null);
  }, [landing, visible.length, fixing]);

  return (
    <div className="tl-page">
      <p className="tl-lede">
        Tool servers give Kleio extra actions. To connect an account like Gmail, use Apps.
      </p>
      <div className="tl-head">
        <span className="tl-scope" role="group" aria-label="Scope">
          {(["global", "project"] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              className={`tl-scope-btn${scope === sc ? " is-selected" : ""}`}
              aria-pressed={scope === sc}
              disabled={locked}
              onClick={() => {
                if (scope !== sc) selectScope(sc);
              }}
            >
              {sc === "global" ? "All projects" : "One project"}
            </button>
          ))}
        </span>
        <button
          type="button"
          className="st-text-btn"
          disabled={loading || locked}
          onClick={() => void refresh(folder)}
        >
          <ArrowClockwiseIcon size={16} aria-hidden="true" />
          {loading ? "Checking…" : "Check again"}
        </button>
      </div>
      {scope === "project" && (
        <>
          <p className="tl-note">
            {folder
              ? `Project: ${folder}`
              : "Showing the current project. Choose its folder to add or remove a server."}
          </p>
          <form
            className="st-actions tl-project"
            onSubmit={(e) => {
              e.preventDefault();
              if (projectPath.trim()) selectScope("project", projectPath.trim());
            }}
          >
            <input
              className="tl-input"
              value={projectPath}
              placeholder="Choose or type a project path"
              list={`${id}-projects`}
              aria-label="Project path"
              disabled={locked}
              spellCheck={false}
              onChange={(e) => setProjectPath(e.target.value)}
            />
            <datalist id={`${id}-projects`}>
              {projects.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.name}
                </option>
              ))}
            </datalist>
            <button className="btn btn-ghost" disabled={locked || !projectPath.trim()}>
              Use folder
            </button>
            {folder && (
              <button
                type="button"
                className="st-text-btn"
                disabled={locked}
                onClick={() => selectScope("project")}
              >
                Current project
              </button>
            )}
          </form>
        </>
      )}
      {readError && (
        <p role="alert" className="tl-why">
          Couldn't check servers. {readError}
        </p>
      )}
      <div aria-busy={loading}>
        {!list ? (
          loading && <p role="status">Checking tool servers…</p>
        ) : empty ? (
          <p className="tl-note">No servers yet.</p>
        ) : (
          <ul className="tl-rows" ref={rowsRef}>
            {visible.map((s, i) => {
              const state = rowState(s);
              const held = heldBack(s);
              const key = rowKey(s);
              const fixId = `${id}-fix-${i}`;
              const open = fixing === key;
              // A held-back server's reason stands in for its raw error.
              const notes = mcpRowNoteLines(s).slice(held ? 1 : 0);
              return (
                <li key={key} className={`tl-row is-${state}`} data-key={key} data-server={s.name}>
                  <div className="st-row">
                    <div>
                      <strong>{s.name}</strong>
                      <div className="tl-where">{serverShortForm(s)}</div>
                    </div>
                    <span className="tl-count">
                      {state === "ok" ? toolWords(s.toolCount) : STATE_WORDS[state]}
                    </span>
                    {state === "auth" ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={locked || loading}
                        title={`Sign in to "${s.name}"`}
                        data-land
                        onClick={() => void signIn(s)}
                      >
                        {loggingIn === s.name ? "Signing in…" : "Sign in"}
                      </button>
                    ) : state === "failed" ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        data-land
                        disabled={loading}
                        aria-expanded={open}
                        aria-controls={fixId}
                        aria-label={`Fix ${s.name}`}
                        onClick={() => setFixing(open ? null : key)}
                      >
                        Fix
                      </button>
                    ) : null}
                  </div>
                  {authError?.name === s.name && (
                    <p role="alert" className="tl-why">
                      Sign-in failed. {authError.message}
                    </p>
                  )}
                  {held && (
                    <p className="tl-held" tabIndex={-1} data-land>
                      <span className="tl-why">{held.why}</span>
                      <span className="tl-next">{held.next}</span>
                    </p>
                  )}
                  {notes.length > 0 && (
                    <ul className="tl-notes" aria-label={`Notes for ${s.name}`}>
                      {notes.map((note, n) => (
                        <li
                          key={n}
                          className={
                            state === "failed" && n === 0
                              ? "tl-why"
                              : note.attention
                                ? "tl-note-flag"
                                : "tl-note-rest"
                          }
                        >
                          {note.text}
                        </li>
                      ))}
                    </ul>
                  )}
                  {state === "failed" && (
                    <div className="tl-fix" id={fixId} hidden={!open}>
                      {open && (
                        <>
                          <h3 className="st-label">How to fix it</h3>
                          <ol className="tl-steps">
                            <li>
                              <CheckSource server={s} />
                            </li>
                            <li>Fix what it reports there.</li>
                            <li>Press Check again.</li>
                          </ol>
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {visible.length > 0 && (
          <p className="tl-caption">
            {total > 0
              ? `${toolWords(total)} in all.`
              : "None of these servers has loaded, so your agents have no tools from them."}
          </p>
        )}
      </div>

      {feedback && <p role="status">{feedback}</p>}
      {list && (
        <section className="tl-add" aria-labelledby={`${id}-add`}>
          <h2 className="st-label" id={`${id}-add`}>
            Add a server
          </h2>
          <p className="tl-note">
            Paste the MCP add command from a server you trust. Its tools load after Kleio restarts.
            A command can run code on your host. Tools receive the data Kleio passes them, and your
            AI sees their results.
          </p>
          {scope === "project" && (
            <p className="tl-note">
              Adding a server also trusts every other server in this project.
            </p>
          )}
          <form
            className="tl-add-row"
            onSubmit={(e) => {
              e.preventDefault();
              // With no servers Add is the one thing to do: nothing pasted yet, it points at the field.
              if (!line.trim()) lineRef.current?.focus();
              else void add();
            }}
          >
            <input
              ref={lineRef}
              className="tl-input"
              disabled={busy !== null}
              value={line}
              placeholder="claude mcp add --transport http notion https://mcp.notion.com/mcp"
              aria-label="Server's add command"
              spellCheck={false}
              onChange={(e) => setLine(e.target.value)}
            />
            <button
              type="submit"
              className={`btn ${empty ? "btn-primary" : "btn-ghost"} tl-add-btn`}
              disabled={locked || loading || (!empty && !line.trim())}
            >
              {busy === "add" ? "Adding…" : "Add"}
            </button>
          </form>
          {addError && (
            <p role="alert" className="tl-why">
              {addError}
            </p>
          )}
        </section>
      )}

      {visible.length > 0 && !loading && (scope === "global" || listCwd) && (
        <RemoveGroup key={`${scope}:${listCwd ?? ""}`}>
          <div ref={removesRef}>
            {visible.map((s, i) => (
              <RemoveItem
                key={rowKey(s)}
                what={s.name}
                ask="Remove"
                label={`Remove ${s.name}`}
                confirm="Remove"
                busyText="Removing…"
                hint={
                  s.ok
                    ? `Your agents lose its ${toolWords(s.toolCount)}, and any sign-in saved for it. Add it again to bring it back.`
                    : "It's taken out of your MCP config, with any sign-in saved for it. Add it again to bring it back."
                }
                onRemove={() => remove(s, i)}
                describeError={(e) => (e instanceof Error ? e.message : String(e))}
              />
            ))}
          </div>
        </RemoveGroup>
      )}
    </div>
  );
}
