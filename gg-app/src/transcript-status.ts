/**
 * Why the agent didn't start, out of the status line: the only status an empty
 * transcript speaks of. A run in progress ("thinking…", cancelling) says nothing
 * there: a goal's first reply runs before anything is in the chat.
 */
export function startTroubleOf(status: string): string | null {
  return /^agent failed to start: (.*)$/s.exec(status)?.[1] ?? null;
}

/** Nothing answered, as reqwest or the host in front of the engine says it; else something did. */
export const hostWasSilent = (reason: string): boolean =>
  /error sending request|sidecar (unavailable|error)/i.test(reason);
