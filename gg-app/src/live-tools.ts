/** How many of a run's steps are kept. */
export const RUN_STEPS_KEPT = 40;

/** One tool call of the run in hand. */
export interface LiveToolEntry {
  toolCallId: string;
  name: string;
  args: Record<string, unknown>;
  status: "running" | "done";
  isError?: boolean;
  result?: string;
  details?: unknown;
}
