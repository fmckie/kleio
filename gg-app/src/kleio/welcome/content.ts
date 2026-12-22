// Every word in the sections' welcomes, in Kleio's own voice. Keep each claim to
// what the section does (kleio-capabilities.ts in the sidecar, VoiceGuide.tsx).

import { MOTION_STARTERS } from "../../motion-starters";
import type { WelcomeSection } from "../welcomeSeen";

export interface WelcomeExample {
  /** What the person reads. */
  readonly say: string;
  /** What goes in the composer or form, when that isn't `say`. */
  readonly fill?: string;
  /** A goal's name (15 characters at most, as its form allows). */
  readonly name?: string;
}

export interface WelcomeCopy {
  /** The section's name, as on its Home plate. */
  readonly plate: string;
  readonly title: string;
  readonly body: string;
  /** Said out loud in a call, so they can't be tapped. */
  readonly spoken?: true;
  readonly examples: readonly WelcomeExample[];
  readonly start: string;
  readonly note?: string;
}

export const WELCOMES: Record<WelcomeSection, WelcomeCopy> = {
  chat: {
    plate: "Chat",
    title: "Bring me your questions",
    body: "I can research it, write it or think it through with you. Drop in documents, or a whole trip’s worth of photos, and I’ll work from those.",
    examples: [
      { say: "Read these three quotes and pick the best value" },
      { say: "Turn my whiteboard photos into tidy meeting notes" },
      { say: "Plan a long weekend in Lisbon with two kids" },
    ],
    start: "Start a chat",
  },
  code: {
    plate: "Code",
    title: "Let’s build something",
    body: "Open a project and tell me what you want. I read the code, make the changes and run the checks, and you can watch every step.",
    examples: [
      { say: "Find out why sign-in fails on Safari and fix it" },
      { say: "Add a dark mode to the settings page" },
      { say: "Explain how this project fits together" },
    ],
    start: "Choose a project",
  },
  motion: {
    plate: "Motion",
    title: "Your idea, up on screen",
    body: "Tell me what the video is for. I ask a few questions, design every scene and hand you a finished MP4.",
    examples: [
      { say: "A launch video for something new", fill: MOTION_STARTERS[0].prompt },
      { say: "A walkthrough of my app, from screenshots", fill: MOTION_STARTERS[1].prompt },
      { say: "A video made from my real website", fill: MOTION_STARTERS[2].prompt },
    ],
    start: "Make a video",
  },
  goals: {
    plate: "Goals",
    title: "Give me something big",
    body: "Tell me where you want to end up. We agree the plan, you press start, and I see it through, calling in a team when the work splits up.",
    examples: [
      { say: "Get checkout loading in under a second on mobile", name: "Fast checkout" },
      { say: "Compare five competitors and find our opening", name: "Competitors" },
      { say: "Bring the docs in all my projects up to date", name: "Fresh docs" },
    ],
    start: "Set a goal",
  },
  specialists: {
    plate: "Specialists",
    title: "Meet your new team",
    body: "Give each specialist one job. It runs on a schedule or whenever you ask, and a few of them can share a group chat.",
    examples: [
      { say: "Every morning at 8, tell me what to wear" },
      { say: "Every weekday at 6pm, teach me some Spanish" },
      { say: "Every Friday at 4pm, find three films worth watching" },
    ],
    start: "Create a specialist",
  },
  voice: {
    plate: "Voice agent",
    title: "Let’s talk it through",
    body: "Call me and ask how your work is going. I can read you a report, put a document on screen, or send a prompt once you say yes.",
    spoken: true,
    examples: [
      { say: "Catch me up on my website project" },
      { say: "Read me the latest research report" },
      { say: "Ask my researcher to look into this" },
    ],
    start: "Start the call",
    note: "Voice uses your own OpenAI API key, saved on your host.",
  },
};
