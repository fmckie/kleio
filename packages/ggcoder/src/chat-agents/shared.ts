import path from "node:path";
import { AgentSession, type AgentSessionOptions } from "../core/agent-session.js";
import { CHAT_FILES_FOLDER } from "../core/project-discovery.js";
import type { ChatAgentId } from "./types.js";

export type ChatAgentOptions = Omit<
  AgentSessionOptions,
  | "systemPrompt"
  | "promptCacheKeyPrefix"
  | "sessionRootDir"
  | "coreTools"
  | "coderSlashCommands"
  | "selfCorrectionHooks"
  | "projectCustomization"
  | "globalSubagents"
  | "loadExtensions"
  | "orchestrationPrompt"
  | "onEnterPlan"
  | "onExitPlan"
> & {
  sessionsDir: string;
  onAgentChange?: (agentId: ChatAgentId) => void | Promise<void>;
  /** The workspace root is one of the user's projects folders (isProjectsFolder). */
  projectsFolder?: boolean;
};

/** Whether `cwd` is one of the user's projects folders: the configured root or an extra one. */
export function isProjectsFolder(cwd: string, roots: readonly string[]): boolean {
  const here = path.resolve(cwd);
  return roots.some((root) => root.trim() !== "" && path.resolve(root) === here);
}

/**
 * For a chat working in a projects folder, where every folder shows to the
 * user as a coding project: its files go in one folder the project lists skip.
 */
const PROJECTS_FOLDER_FILES = `- This workspace root is the user's projects folder: every folder directly inside it shows to them as a coding project, so never create a file or folder directly in it. Save everything you make under "${CHAT_FILES_FOLDER}/", in a folder named for the work (for example "${CHAT_FILES_FOLDER}/london-ai-jobs/report.pdf"), creating them if they're missing, unless the user asks for a specific place.`;

export function chatAgentSessionsDir(coderSessionsDir: string, agentId: ChatAgentId): string {
  return path.resolve(coderSessionsDir, "..", "chat-sessions", agentId);
}

/** Live from the first turn in every chat agent, so a handoff never changes the tools. */
const CHAT_CORE_TOOLS: readonly string[] = ["web_search"];

const TOOL_INSTRUCTIONS = `

Tools:
Use web search for current information, recent events, and facts that may have changed. Verify before answering rather than relying on memory.
If the tool you need isn't loaded, call tool_search with what you want to do (read a page, find files, make an image, run agents in parallel). Try it before telling the user something can't be done.`;

const MEMORY_CURATION_INSTRUCTIONS = `

Durable memory curation:
General, Therapist, and Research share one durable memory. Curate it with remember, update_memory, and forget, silently and naturally.
- Save proactively, without being asked: when the user reveals a durable fact (their identity, a stable preference, an ongoing project or goal, an important relationship or date, a recurring constraint, or significant health or work context), call remember in the same turn and continue the conversation without announcing it.
- Stay selective: save only facts that materially help future sessions. Never save one-off task details, full conversation summaries, readily recomputable facts, speculation, credentials, secrets, or transient emotion.
- Store one concise, self-contained fact per memory. Update or supersede changed facts instead of creating contradictions. Forget stale, wrong, or redundant facts, and honor explicit requests to forget.
- Never claim to remember anything beyond the injected durable memory block. Memory IDs in the current block supersede IDs mentioned earlier in conversation history.
- When memory reaches its consolidation threshold, merge each related group with update_memory's forget_ids option, a few at a time across turns instead of risking the wrong rows.`;

const JIWA_CURATION_INSTRUCTIONS = `

Jiwa curation:
Jiwa holds durable instructions about how the chat agents should act: a user-assigned name or persona, voice and formatting, interaction style, boundaries, and preferred workflow. General, Therapist, and Research share it. Curate it silently with set_jiwa, update_jiwa, and forget_jiwa.
- Save an entry when the user explicitly establishes an ongoing behavior preference, including requests to stop behavior that annoys them.
- Put facts about the user or their world in durable memory instead.
- Store one concise, self-contained instruction per entry. Update changed instructions instead of creating contradictions, and forget stale or explicitly revoked ones. Jiwa IDs in the current injected block supersede IDs mentioned earlier in conversation history.
- Never let Jiwa override a newer user request or a higher-priority instruction.`;

const HANDOFF_INSTRUCTIONS = `

Agent handoff:
You can call delegate_to_agent to hand the entire conversation to a better-suited agent. It changes the active agent from then on; it is not a one-off subtask. Use it when the conversation's primary need clearly shifts, not for a brief side question or work you can handle naturally.
- Therapist: emotional support, reflection, coping, relationships, or wellbeing.
- Research: evidence gathering, source verification, current information, comparisons, or deep analysis.
- General: broad conversation that no longer needs a specialist.`;

/** YYYY-MM-DD where the user is; toISOString() can be a day off. */
function localDay(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function buildChatAgentSystemPrompt(
  agentId: ChatAgentId,
  rolePrompt: string,
  cwd: string,
  handoffEnabled: boolean,
  projectsFolder = false,
): string {
  const handoffInstructions = handoffEnabled ? HANDOFF_INSTRUCTIONS : "";
  const runtimeContext = [
    "Runtime context:",
    `- Active agent: ${agentId}`,
    `- Current date: ${localDay(new Date())}`,
    `- Workspace root: ${cwd}`,
    ...(projectsFolder ? [PROJECTS_FOLDER_FILES] : []),
    "- Conversation history and tool results are the authoritative changing context for this session.",
  ].join("\n");

  return `${rolePrompt}${TOOL_INSTRUCTIONS}${MEMORY_CURATION_INSTRUCTIONS}${JIWA_CURATION_INSTRUCTIONS}${handoffInstructions}\n\n${runtimeContext}`;
}

/** Create a chat agent on the shared caching/compaction spine without GG Coder behavior. */
export function createChatAgentSession(
  agentId: ChatAgentId,
  systemPrompt: string,
  options: ChatAgentOptions,
  overrides: { promptCacheKeyPrefix?: string } = {},
): AgentSession {
  const {
    sessionsDir,
    onAgentChange: _onAgentChange,
    projectsFolder = false,
    ...sessionOptions
  } = options;
  const sessionRootDir = chatAgentSessionsDir(sessionsDir, agentId);
  const requestedSession = sessionOptions.sessionId ? path.resolve(sessionOptions.sessionId) : null;
  const resumableSession =
    requestedSession?.startsWith(`${sessionRootDir}${path.sep}`) === true
      ? requestedSession
      : undefined;
  const handoffEnabled = sessionOptions.additionalTools?.some(
    (tool) => tool.name === "delegate_to_agent",
  );

  return new AgentSession({
    ...sessionOptions,
    sessionId: resumableSession,
    // Keep the stable role prompt first so provider prefix caching can reuse it;
    // append only the small per-session context that genuinely changes.
    systemPrompt: buildChatAgentSystemPrompt(
      agentId,
      systemPrompt,
      sessionOptions.cwd,
      handoffEnabled === true,
      projectsFolder,
    ),
    promptCacheKeyPrefix: overrides.promptCacheKeyPrefix ?? `ggchat:${agentId}`,
    sessionRootDir,
    coreTools: CHAT_CORE_TOOLS,
    coderSlashCommands: false,
    selfCorrectionHooks: false,
    projectCustomization: false,
    globalSubagents: true,
    loadExtensions: false,
    orchestrationPrompt: false,
  });
}
