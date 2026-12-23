import { z } from "zod";
import type { AgentTool } from "@kleio/agent";

/** Where a button in a reply can lead (gg-app/src/kleio/placeLinks.ts opens them). */
export const KLEIO_PLACES = ["code", "motion", "goals", "specialists", "voice", "apps"] as const;
export type KleioPlace = (typeof KLEIO_PLACES)[number];

interface KleioFeature {
  readonly id: string;
  /** In every General chat's prompt, so keep it to one short line. */
  readonly line: string;
  /** Read only when kleio_guide is called. */
  readonly more: string;
  /** The `.gg-feature-map.json` features this speaks for (checked by the test). */
  readonly covers: readonly string[];
}

export const KLEIO_FEATURES: readonly KleioFeature[] = [
  {
    id: "chat",
    line: "Chat (here): answers, sourced research, writing and plans, from documents and photos too. Makes files, and images with OpenAI connected.",
    more: "Chat has three kinds: General, Research (sourced reports) and Therapist. Attach files and up to 100 MB of images per message, dictate instead of typing, and queue follow-ups while a reply runs. Past chats can be found, resumed or exported. `/schedule <prompt> | 15m` repeats a prompt.",
    covers: ["chat", "prompts", "files"],
  },
  {
    id: "code",
    line: "Code: builds, fixes and explains apps and websites in a project folder, and runs its own checks.",
    more: "Create a project or open a folder on the host Mac. Kleio reads and edits files and runs commands there, and can write a plan for approval first. Start a message with @help to ask Helper a read-only question mid-build; Autopilot has Helper review the result. A project keeps its sessions, notes, tasks, health checklist and Git status together. Command checks are safeguards, not a sandbox.",
    covers: ["code", "projects", "planning", "helper", "checklist", "git"],
  },
  {
    id: "motion",
    line: "Motion: turns an idea, a website or screenshots into a finished MP4, such as a launch, walkthrough or social clip.",
    more: "Motion asks a few plain questions, designs every scene and delivers an MP4 with music. It works from their images, screenshots, website, brand or an example to match, or draws illustrations. They ask for changes in the same session. It makes animated videos; it doesn't film or edit footage.",
    covers: ["motion"],
  },
  {
    id: "goals",
    line: "Goals: takes on something too big for one sitting, with its own team of workers.",
    more: "They describe where they want to end up and can attach folders, files and standing instructions. Goals asks what it needs, then waits for them to start it. Workers then run in parallel, and it reports what finished and what was checked. They can pause it, or follow each worker.",
    covers: ["goals"],
  },
  {
    id: "specialists",
    line: "Specialists: helpers with one job each, run on a schedule or on request, alone or in a group chat.",
    more: "Say the job, with any timing in it (every weekday at 7:30), and Kleio suggests a name, a look and the schedule. Each can use its own AI model and connected apps, and keeps its own conversation and files. Groups take turns on one request and share results. Scheduled jobs run with the app closed, but the host Mac must be awake.",
    covers: ["specialists", "groups", "schedules"],
  },
  {
    id: "voice",
    line: "Voice agent: talk hands-free to hear how work is going, see documents and send prompts. Needs an OpenAI API key.",
    more: "Start a call from Home. It reads out progress and documents, shows files and web pages, searches the web, starts chats, and sends a prompt only after a yes. It can't edit files, or start Motion or Goals itself. The key goes in Settings → Kleio; OpenAI bills it separately from a ChatGPT plan and receives what is said and read.",
    covers: ["voice"],
  },
  {
    id: "apps",
    line: "Apps: lets Kleio and specialists act in Gmail, Notion and other services. Needs Composio set up, then a sign-in for each app.",
    more: "Settings → Apps lists Composio's catalogue. If it asks for setup, an admin saves the Composio API key there, never in chat. Then find the app, choose Connect, review its permissions and sign in. Settings → Tools adds other MCP servers.",
    covers: ["apps", "tools"],
  },
  {
    id: "brain",
    line: "Brain: what Kleio remembers about them and how they like it to work, on every device.",
    more: "Settings → Kleio opens Brain to review, add, edit or forget memories and instructions, and to forget which features they use. Chats, specialists and voice see all of it. Code, Motion and Goals see only a short version: who they are, projects and preferences. Memories filed under health or relationships are left out, but one filed wrongly could be sent.",
    covers: ["brain"],
  },
  {
    id: "models",
    line: "AI providers: their own plans, API keys or a private model on their Mac, chosen per chat or specialist.",
    more: "Settings → AI providers signs in to a provider, checks an API key or connects a local model. The model and how hard it thinks can change mid-conversation from the message box, which also shows context and plan usage.",
    covers: ["models", "providers"],
  },
  {
    id: "devices",
    line: "Devices: the same work from a paired iPhone or Mac, with notifications. It all runs on the host Mac.",
    more: "Settings → Devices pairs one by QR code or pasted text, approves it and can revoke it. An iPhone shows progress on the Lock Screen and can answer Kleio's questions. The host must be awake and online. Settings → Overview shows what is set up and what needs attention.",
    covers: ["devices", "connection", "notifications", "setup", "settings"],
  },
];

/** One line per feature: the whole of Kleio for about 300 tokens. Voice gets it too. */
export const KLEIO_FEATURE_LINES = KLEIO_FEATURES.map(({ line }) => `- ${line}`).join("\n");

export const KLEIO_GUIDE = `What Kleio can do:
${KLEIO_FEATURE_LINES}

When they ask what you can do or want ideas, answer for this person. From Brain and this conversation, pick the two or three that would help their work and goals most, and say what each would get them, in their words. List everything only if asked. If you know nothing about them, give three varied examples and ask what they do. Say what needs setting up first, and call kleio_guide before explaining how a feature works. Otherwise suggest one only when it clearly beats doing the job here.
A suggestion can carry a button on its own line: [Make the launch video](#kleio-motion "A 20-second launch video for my candle shop"). The link is #kleio- then ${KLEIO_PLACES.join(", ")}. The quoted request opens there unsent; leave it out for voice and apps, and never put double quotes inside it. A specialists button makes one specialist, so its request is one job and when to do it, never a team.`;

const guideParameters = z.object({
  feature: z.enum(KLEIO_FEATURES.map(({ id }) => id) as [string, ...string[]]),
});

export const kleioGuideTool: AgentTool<typeof guideParameters> = {
  name: "kleio_guide",
  description: "How a Kleio feature works, what it needs and its limits.",
  parameters: guideParameters,
  execute: ({ feature }) => KLEIO_FEATURES.find(({ id }) => id === feature)!.more,
};
