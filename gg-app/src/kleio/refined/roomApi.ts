// The host's newer calls for the lists: a new name, and the last thing said. An older
// host doesn't have them, and then the lists don't offer them.

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { plainSummary } from "../blobFormat";

/** As the host keeps them (session-names.ts). */
export const SESSION_NAME_MAX = 80;

interface Reply {
  status: number;
  body: unknown;
}

const ask = (method: "GET" | "POST", path: string, body?: unknown): Promise<Reply> =>
  invoke<Reply>("agent_request", { method, path, body: body ?? null });

const field = (body: unknown, name: string): unknown =>
  typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : undefined;

/** Null when it was saved, else why not. */
async function rename(path: string, body: unknown): Promise<string | null> {
  try {
    const reply = await ask("POST", path, body);
    if (reply.status === 200) return null;
    const error = field(reply.body, "error");
    return typeof error === "string" ? error : "The new name could not be saved.";
  } catch {
    return "The new name could not be saved. Check that your host is reachable.";
  }
}

/** An empty name gives a session back its own title. */
export const renameSession = (path: string, name: string): Promise<string | null> =>
  rename("/sessions/rename", { path, name });
export const renameGoal = (id: string, name: string): Promise<string | null> =>
  rename("/goals/rename", { id, name });

/** The last thing said in a session, as plain words. Null when nothing was, or it can't be read. */
export async function peekSession(path: string): Promise<string | null> {
  try {
    const reply = await ask("GET", `/sessions/peek?path=${encodeURIComponent(path)}`);
    const last = reply.status === 200 ? field(reply.body, "last") : null;
    const text = field(last, "text");
    if (typeof text !== "string") return null;
    const words = plainSummary(text);
    return field(last, "role") === "user" ? `You: ${words}` : words;
  } catch {
    return null;
  }
}

/** Whether the host can rename and look inside. Asked again when it comes back restarted. */
export function useHostRenames(renewals: number): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    let gone = false;
    void ask("GET", "/sessions/peek?path=")
      .then((reply) => reply.status === 200)
      .catch(() => false)
      .then((yes) => {
        if (!gone) setCan(yes);
      });
    return () => {
      gone = true;
    };
  }, [renewals]);
  return can;
}
