// The fake gg-app sidecar the host tests talk to: loopback Host allowlist +
// token like the real one, POST /session, /state, /events, /prompt, /complete,
// /routines, DELETE /session/:id, GET /models, /dictation and /keep-awake.

import { createServer, type Server, type ServerResponse } from "node:http";

// ---------------------------------------------------------------- fake sidecar

export interface FakeSidecar {
  server: Server;
  port: number;
  token: string;
  seen: { method: string; url: string; host: string; token: string | undefined }[];
  /**
   * Sends a frame to the host's open streams for the session. Like the real
   * sidecar it keeps nothing: with no stream open the frame is lost, so wait
   * with whenListening() first.
   */
  emit(sessionId: string, frame: string): void;
  /**
   * Resolves once a stream for the session is open, counting only streams
   * opened after the first `since` (see opened()): after a host restart, pass
   * opened() from before it so the old host's closing stream doesn't count.
   */
  whenListening(sessionId: string, since?: number): Promise<void>;
  /** Ends the host's open streams for the session (the session lives on). */
  dropStreams(sessionId: string): void;
  /** How many streams have been opened for the session so far. */
  opened(sessionId: string): number;
  /** What GET /routines reports as routine → session (the daemon's own sessions). */
  routineSessions: Record<string, string>;
  routines: { id: string; nextRunAt: number }[];
  /** Hold GET /routines open this long before answering (0 = at once). */
  routinesDelayMs: number;
  /** Sessions this process created, id → the sessionPath its /state reports. */
  sessions: Map<string, string>;
  /** Bodies of every POST /session. */
  creates: any[];
  /** POST /session answers 500 when it carries a sessionPath / always. */
  failResume: boolean;
  failCreate: boolean;
  /** POST /session with this `model` answers 409, like the engine's fail-closed pin. */
  unavailableModel: string | null;
  /** What /state reports as runState, by session (default "idle"). */
  runStates: Map<string, string>;
  /** Every POST /prompt: its x-gg-session and body. */
  prompts: { session: string | undefined; body: any }[];
  /**
   * When set, every POST /prompt is answered like a real run: run_start, the
   * returned text as text_delta frames, run_end. null = no reply (the test
   * drives the frames itself). `{ text, tools }` calls those tools first
   * (tool_call_start, tool_call_end).
   */
  autoReply: ((sessionId: string, promptText: string) => string | AutoReply | null) | null;
  /** Each created session id's POST /session body. */
  createdBodies: Map<string, any>;
  /** POST /prompt answers 500. */
  failPrompt: boolean;
  /** Bodies of every POST /sessions/delete (answered 200). */
  deletes: any[];
  /** Ids of every DELETE /session/:id. */
  disposed: string[];
  /** What GET /models answers. */
  models: {
    id: string;
    name?: string;
    provider: string;
    local?: boolean;
    requiresThinking?: boolean;
    thinkingLevels?: string[];
  }[];
  /** Bodies of every POST /complete. */
  completions: any[];
  /** Every POST /ask/<id>: the question it answers, its x-gg-session and body. */
  asks: { id: string; session: string | undefined; body: any }[];
  /** POST /complete answers `{ text: completeText, model }` with 200, else `{ error }`. */
  completeStatus: number;
  completeText: string;
  /** GET /brain answers this (null: 500); POST /brain/tool calls land in brainCalls. */
  brain: { prompt: string; tools: unknown[] } | null;
  brainCalls: { name: unknown; args: unknown }[];
  /**
   * GET /stored-sessions?kind=… answers `{ sessions: stored[kind] }`; GET
   * /stored-sessions/<id> answers `stored.reads[id]`, else 404.
   */
  stored: { chat: unknown[]; code: unknown[]; reads: Record<string, unknown> };
  /** Every GET /stored-sessions… path and query, in order. */
  storedCalls: string[];
  /**
   * POST /file-text answers this status and body; null body = `{ text: <the
   * bytes as UTF-8> }`. Every call's name, content type and body lands in fileTextCalls.
   */
  fileText: { status: number; body: unknown | null };
  fileTextCalls: { name: string | null; type: string | undefined; bytes: Buffer }[];
  /**
   * POST /image-preview answers 200 with these bytes as image/webp, or 204
   * when null. Every call's body lands in imagePreviewCalls.
   */
  imagePreview: Buffer | null;
  imagePreviewCalls: Buffer[];
  /**
   * GET /dictation answers this status and body. POST /dictation/prepare
   * first moves the body to `dictationPrepared` (when set), like a run that
   * started, then answers the same way. Each call lands in dictationCalls.
   */
  dictation: { status: number; body: unknown };
  dictationPrepared: unknown;
  dictationCalls: string[];
  /**
   * GET /keep-awake answers this status and body, like the engine's
   * (keep-awake-routes.ts); null = it never answers.
   */
  keepAwake: { status: number; body: unknown } | null;
  close(): Promise<void>;
}

/** An auto reply that calls tools before it answers. */
export interface AutoReply {
  readonly text: string;
  readonly tools: readonly string[];
}

/** Unique across fake sidecars, so a "restarted" sidecar never reuses an id. */
let createdCount = 0;

export async function fakeSidecar(): Promise<FakeSidecar> {
  const token = "sidecar-" + Math.random().toString(36).slice(2);
  const streams = new Map<string, Set<ServerResponse>>();
  // Per session: how many streams were ever opened, which ones are open (by
  // their number), and who waits for one.
  const openedCount = new Map<string, number>();
  const openNumbers = new Map<string, Set<number>>();
  const listenWaiters = new Map<string, { since: number; resolve: () => void }[]>();
  const listening = (sid: string, since: number): boolean =>
    [...(openNumbers.get(sid) ?? [])].some((n) => n > since);
  let toolCalls = 0;
  const seen: FakeSidecar["seen"] = [];
  const routineSessions: Record<string, string> = {};
  const routines: { id: string; nextRunAt: number }[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    seen.push({
      method: req.method ?? "",
      url: req.url ?? "",
      host: req.headers.host ?? "",
      token: req.headers["x-gg-token"] as string | undefined,
    });
    // Mimic the real sidecar: loopback Host allowlist + token.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? "")) {
      res.writeHead(403);
      return res.end("bad host");
    }
    if (req.headers["x-gg-token"] !== token) {
      res.writeHead(401);
      return res.end("bad token");
    }
    if (url.pathname === "/events") {
      const sid = url.searchParams.get("session") ?? "none";
      // Like /state: a created session this process does not know is a 404.
      if (sid.startsWith("created-") && !api.sessions.has(sid)) {
        res.writeHead(404, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: "unknown session" }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ type: "ready", session: sid })}\n\n`);
      let set = streams.get(sid);
      if (!set) streams.set(sid, (set = new Set()));
      set.add(res);
      const n = (openedCount.get(sid) ?? 0) + 1;
      openedCount.set(sid, n);
      let open = openNumbers.get(sid);
      if (!open) openNumbers.set(sid, (open = new Set()));
      open.add(n);
      req.on("close", () => {
        set!.delete(res);
        open!.delete(n);
      });
      const waiting = listenWaiters.get(sid) ?? [];
      for (const w of waiting) if (w.since < n) w.resolve();
      listenWaiters.set(
        sid,
        waiting.filter((w) => w.since >= n),
      );
      return;
    }
    if (req.method === "POST" && url.pathname === "/session") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) : {};
        api.creates.push(body);
        if (api.unavailableModel && body.model === api.unavailableModel) {
          res.writeHead(409, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: `model unavailable: ${body.model}` }));
        }
        if (api.failCreate || (api.failResume && body.sessionPath)) {
          res.writeHead(500, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "cannot open transcript" }));
        }
        const id = `created-${(createdCount += 1)}`;
        api.createdBodies.set(id, body);
        api.sessions.set(id, typeof body.sessionPath === "string" ? body.sessionPath : "");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ sessionId: id }));
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/routines") {
      const answer = (): void => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ routines, sessions: routineSessions }));
      };
      if (api.routinesDelayMs > 0) setTimeout(answer, api.routinesDelayMs);
      else answer();
      return;
    }
    if (url.pathname === "/state") {
      // Like the real sidecar, a session this process does not know is a 404.
      // Created ones report their transcript path ("" until it exists).
      const sid = req.headers["x-gg-session"] as string | undefined;
      if (sid?.startsWith("created-") && !api.sessions.has(sid)) {
        res.writeHead(404, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: "unknown session" }));
      }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          runState: (sid && api.runStates.get(sid)) ?? "idle",
          session: sid ?? null,
          ...(sid && api.sessions.has(sid) ? { sessionPath: api.sessions.get(sid) } : {}),
        }),
      );
    }
    if (req.method === "POST" && url.pathname === "/prompt") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        api.prompts.push({
          session: req.headers["x-gg-session"] as string | undefined,
          body: JSON.parse(body),
        });
        if (api.failPrompt) {
          res.writeHead(500, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "busy" }));
        }
        // Like the real sidecar: 202 once the run is claimed.
        res.writeHead(202, { "content-type": "application/json" });
        res.end(JSON.stringify({ accepted: true, echoed: JSON.parse(body) }));
        const sid = req.headers["x-gg-session"] as string | undefined;
        const reply =
          sid && api.autoReply ? api.autoReply(sid, String(JSON.parse(body).text)) : null;
        if (sid && reply !== null) {
          const { text: replyText, tools } =
            typeof reply === "string" ? { text: reply, tools: [] } : reply;
          const say = (type: string, data: unknown = {}): void =>
            api.emit(sid, `data: ${JSON.stringify({ type, data })}`);
          // Reply once the host is listening on this session's events: frames
          // sent to no listener are lost, and a slow CI runner can open the
          // stream well after the prompt. No give-up: a lost reply only hangs.
          const replyWhenListened = (): void => {
            say("run_start");
            for (const name of tools) {
              toolCalls += 1;
              const toolCallId = `auto-${toolCalls}`;
              say("tool_call_start", { toolCallId, name, args: {} });
              say("tool_call_end", { toolCallId, isError: false });
            }
            if (replyText) say("text_delta", { text: replyText });
            say("run_end", {});
          };
          // As before, a beat after the 202, which the host reads first.
          void api.whenListening(sid).then(() => setTimeout(replyWhenListened, 5));
        }
      });
      return;
    }
    if (req.method === "POST" && /^\/ask\/ask-\d+$/.test(url.pathname)) {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        api.asks.push({
          id: url.pathname.slice("/ask/".length),
          session: req.headers["x-gg-session"] as string | undefined,
          body: raw ? JSON.parse(raw) : {},
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/complete") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) : {};
        api.completions.push(body);
        res.writeHead(api.completeStatus, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            api.completeStatus === 200
              ? { text: api.completeText, model: body.model }
              : { error: "provider failed" },
          ),
        );
      });
      return;
    }
    if (req.method === "DELETE" && url.pathname.startsWith("/session/")) {
      const id = decodeURIComponent(url.pathname.slice("/session/".length));
      api.disposed.push(id);
      api.sessions.delete(id);
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true }));
    }
    if (req.method === "POST" && url.pathname === "/sessions/delete") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        api.deletes.push(raw ? JSON.parse(raw) : {});
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/models") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ models: api.models }));
    }
    if (req.method === "GET" && url.pathname === "/brain") {
      res.writeHead(api.brain ? 200 : 500, { "content-type": "application/json" });
      return res.end(JSON.stringify(api.brain ?? { error: "down" }));
    }
    if (req.method === "POST" && url.pathname === "/brain/tool") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw) as { name: unknown; args: unknown };
        api.brainCalls.push(body);
        res.writeHead(body.name === "forget" ? 422 : 200, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            body.name === "forget"
              ? { error: "Memory not found: m9" }
              : { result: "Remembered as m2. 2 memories stored." },
          ),
        );
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/image-preview") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        api.imagePreviewCalls.push(Buffer.concat(chunks));
        if (api.imagePreview === null) {
          res.writeHead(204);
          res.end();
          return;
        }
        res.writeHead(200, {
          "content-type": "image/webp",
          "content-length": String(api.imagePreview.length),
        });
        res.end(api.imagePreview);
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/file-text") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const bytes = Buffer.concat(chunks);
        api.fileTextCalls.push({
          name: url.searchParams.get("name"),
          type: req.headers["content-type"],
          bytes,
        });
        res.writeHead(api.fileText.status, { "content-type": "application/json" });
        res.end(JSON.stringify(api.fileText.body ?? { text: bytes.toString("utf8") }));
      });
      return;
    }
    if (
      (req.method === "GET" && url.pathname === "/dictation") ||
      (req.method === "POST" && url.pathname === "/dictation/prepare")
    ) {
      req.resume();
      req.on("end", () => {
        api.dictationCalls.push(`${req.method} ${url.pathname}`);
        if (req.method === "POST" && api.dictationPrepared !== undefined) {
          api.dictation = { status: 200, body: api.dictationPrepared };
        }
        res.writeHead(api.dictation.status, { "content-type": "application/json" });
        res.end(JSON.stringify(api.dictation.body));
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/keep-awake") {
      if (!api.keepAwake) return; // hangs until close()
      res.writeHead(api.keepAwake.status, { "content-type": "application/json" });
      return res.end(JSON.stringify(api.keepAwake.body));
    }
    if (req.method === "GET" && url.pathname.startsWith("/stored-sessions")) {
      api.storedCalls.push(url.pathname + url.search);
      if (url.pathname === "/stored-sessions") {
        const kind = url.searchParams.get("kind") === "code" ? "code" : "chat";
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ sessions: api.stored[kind] }));
      }
      const read = api.stored.reads[url.pathname.slice("/stored-sessions/".length)];
      res.writeHead(read ? 200 : 404, { "content-type": "application/json" });
      return res.end(JSON.stringify(read ?? { error: "no such session" }));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const api: FakeSidecar = {
    server,
    port,
    token,
    seen,
    emit(sid, frame) {
      for (const r of streams.get(sid) ?? []) r.write(frame + "\n\n");
    },
    whenListening(sid, since = 0) {
      if (listening(sid, since)) return Promise.resolve();
      return new Promise((resolve) => {
        const waiting = listenWaiters.get(sid) ?? [];
        waiting.push({ since, resolve });
        listenWaiters.set(sid, waiting);
      });
    },
    opened: (sid) => openedCount.get(sid) ?? 0,
    routineSessions,
    routines,
    routinesDelayMs: 0,
    sessions: new Map(),
    creates: [],
    failResume: false,
    failCreate: false,
    unavailableModel: null,
    runStates: new Map(),
    prompts: [],
    autoReply: null,
    createdBodies: new Map(),
    failPrompt: false,
    deletes: [],
    disposed: [],
    models: [],
    completions: [],
    asks: [],
    completeStatus: 200,
    completeText: '{"schedules":[]}',
    brain: null,
    brainCalls: [],
    stored: { chat: [], code: [], reads: {} },
    storedCalls: [],
    fileText: { status: 200, body: null },
    fileTextCalls: [],
    imagePreview: null,
    imagePreviewCalls: [],
    dictation: { status: 200, body: { state: "absent", bytes: 138_853_314 } },
    dictationPrepared: undefined,
    dictationCalls: [],
    keepAwake: { status: 200, body: { enabled: true, holding: false } },
    dropStreams: (sessionId) => {
      for (const res of streams.get(sessionId) ?? []) res.end();
    },
    close: () =>
      new Promise((r) => {
        for (const set of streams.values()) for (const s of set) s.destroy();
        // Same as the real host's stop(): close() alone waits for idle
        // keep-alive sockets (a stopped host's poll connection, for one).
        server.close(() => r());
        server.closeAllConnections();
      }),
  };
  return api;
}
