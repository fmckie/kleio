// What is waiting for you, wherever it is: a specialist whose last run failed, a goal
// that was cut short, a project asking a question. Only what the host reports.

import { useEffect, useState } from "react";
import { listGoals, waitForReady, type GoalSummary } from "../../agent";
import { lookOf, type BlobLook } from "../blobLook";
import { listBlobs, listProjects, type Blob, type ProjectSummary } from "../kleioApi";

export interface Need {
  readonly key: string;
  readonly name: string;
  readonly why: string;
  readonly where:
    | { readonly section: "specialists"; readonly id: string }
    | { readonly section: "goals" | "code" };
  readonly look?: BlobLook;
}

export function needsFrom(
  blobs: readonly Blob[],
  goals: readonly GoalSummary[],
  projects: readonly ProjectSummary[],
): Need[] {
  return [
    ...projects
      .filter((project) => project.now?.state === "needs_you")
      .map((project) => ({
        key: `project ${project.name}`,
        name: project.name,
        why: project.now?.doing || "Asked you a question",
        where: { section: "code" as const },
      })),
    ...goals
      .filter((goal) => goal.status === "interrupted")
      .map((goal) => ({
        key: `goal ${goal.id}`,
        name: goal.name,
        why: "Stopped before it finished",
        where: { section: "goals" as const },
      })),
    ...blobs
      .filter((blob) => !blob.running && blob.lastRun?.endedAt && blob.lastRun.outcome === "error")
      .map((blob) => ({
        key: `specialist ${blob.id}`,
        name: blob.name,
        why: "Last run failed",
        where: { section: "specialists" as const, id: blob.id },
        look: lookOf(blob),
      })),
  ];
}

/** Read while `on`, and again whenever the window comes back or `signal` changes. */
export function useNeeds(on: boolean, signal: number): readonly Need[] {
  const [needs, setNeeds] = useState<readonly Need[]>([]);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const read = async (): Promise<void> => {
      await waitForReady().catch(() => {});
      // A list that can't be read adds nothing: this never guesses.
      const [blobs, goals, projects] = await Promise.all([
        listBlobs().catch(() => []),
        listGoals().catch(() => []),
        listProjects().then(
          (read) => read.projects ?? [],
          () => [],
        ),
      ]);
      if (!gone) setNeeds(needsFrom(blobs, goals, projects));
    };
    void read();
    const again = (): void => void read();
    window.addEventListener("focus", again);
    return () => {
      gone = true;
      window.removeEventListener("focus", again);
    };
  }, [on, signal]);
  return on ? needs : [];
}
