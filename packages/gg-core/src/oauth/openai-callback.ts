import http from "node:http";
import { once } from "node:events";
import { raceCancel, throwIfCancelled } from "./cancel.js";
import type { OAuthLoginCallbacks } from "./types.js";

const LOOPBACK = "127.0.0.1";
const PATH = "/auth/callback";
const PORT = 1455;

function matching(params: URLSearchParams, state: string): boolean {
  return (
    params.get("state") === state &&
    ["state", "code", "client_id", "error"].every((k) => params.getAll(k).length <= 1)
  );
}

async function pasted(
  callbacks: OAuthLoginCallbacks,
  state: string,
  signal: AbortSignal,
): Promise<URLSearchParams> {
  let message =
    "If the browser is on another machine (SSH/headless), paste the full callback URL here:";
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = (await callbacks.onPromptCode(message, signal)).trim();
    throwIfCancelled(signal);
    const params = URL.canParse(raw) ? new URL(raw).searchParams : new URLSearchParams(raw);
    if (params.get("code") || params.get("error")) {
      if (!matching(params, state))
        throw new StateMismatch("Authorization state mismatch. Start a new sign-in.");
      return params;
    }
    message = "That didn't contain an authorization code. Paste the full callback URL:";
  }
  throw new Error("No authorization code found in input.");
}

class StateMismatch extends Error {}

export async function authorize(
  url: URL,
  state: string,
  callbacks: OAuthLoginCallbacks,
  retrying: boolean,
): Promise<URLSearchParams> {
  const done = new AbortController();
  let accept!: (params: URLSearchParams) => void;
  let closed!: (err: Error) => void;
  const received = new Promise<URLSearchParams>((resolve, reject) => {
    accept = resolve;
    closed = reject;
  });
  const server = http.createServer((req, res) => {
    const target = URL.parse(req.url ?? "", url.searchParams.get("redirect_uri")!);
    const params = target?.searchParams;
    res.setHeader("Connection", "close");
    res.setHeader("Cache-Control", "no-store");
    if (
      req.method !== "GET" ||
      target?.pathname !== PATH ||
      !params ||
      target.host !== req.headers.host ||
      target.hostname !== LOOPBACK
    ) {
      res.writeHead(404).end("Not found");
    } else if (!matching(params, state) || (!params.get("code") && !params.get("error"))) {
      res.writeHead(400).end("Invalid sign-in callback");
    } else {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Referrer-Policy": "no-referrer",
      });
      res.end(
        params.has("error")
          ? "Sign-in was not completed. Return to Kleio."
          : "Return to Kleio to finish signing in. You can close this tab.",
        () => accept(params),
      );
      server.close();
    }
  });
  const bind = async (port: number) => {
    server.listen(port, LOOPBACK);
    await once(server, "listening");
  };
  let timeout: NodeJS.Timeout | undefined;
  try {
    // Never publish a redirect to an occupied port or open the browser before bind.
    try {
      await bind(PORT);
    } catch (error) {
      if (
        process.env.KLEIO_DEV_SESSION === "1" ||
        (error as NodeJS.ErrnoException).code !== "EADDRINUSE"
      )
        throw error;
      await bind(0);
    }
    throwIfCancelled(callbacks.signal);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Couldn't start ChatGPT sign-in.");
    url.searchParams.set("redirect_uri", `http://${LOOPBACK}:${address.port}${PATH}`);
    server.on("error", closed);
    timeout = setTimeout(() => {
      server.close();
      server.closeAllConnections();
      closed(new Error("ChatGPT sign-in timed out."));
    }, 600_000);
    timeout.unref();
    callbacks.onOpenUrl(url.toString());
    callbacks.onStatus(
      retrying
        ? "ChatGPT requested a fresh sign-in. Check your browser again."
        : "Waiting for browser callback...",
    );
    // A non-interactive terminal can reject immediately. Keep the browser route alive.
    const manual = pasted(callbacks, state, done.signal).catch((error: unknown) => {
      if (error instanceof StateMismatch) throw error;
      return received.catch(() => {
        throw error;
      });
    });
    return await raceCancel(Promise.race([received, manual]), callbacks.signal);
  } finally {
    clearTimeout(timeout);
    done.abort();
    server.close();
    server.closeAllConnections();
  }
}
