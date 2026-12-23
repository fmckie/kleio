import { describe, expect, it } from "vitest";
import type { Asset } from "../../AssetsPanel";
import type { AgentFileEntry } from "../../kleioApi";
import { madeFiles } from "./madeFiles";

const file = (path: string, more: Partial<AgentFileEntry> = {}): AgentFileEntry => ({
  path,
  name: path.split("/").pop() ?? path,
  kind: "text",
  size: 10,
  modified: "2026-12-23T02:00:00Z",
  readable: true,
  ...more,
});

describe("what they made", () => {
  it("lists a file no reply linked, and a linked one once", () => {
    const owner = { kind: "blob", blobId: "b_1" } as const;
    const linked: Asset[] = [
      { owner, path: "plan.md", label: "The plan", by: "Chef" },
      { owner, path: "site/index.html", label: "The site", by: "Chef" },
    ];
    const made = madeFiles("specialist", "b_1", [file("out/fact.md"), file("plan.md")], linked);
    expect(made.map((a) => a.path)).toEqual(["out/fact.md", "plan.md", "site/index.html"]);
    expect(made[0]).toMatchObject({ owner, label: "fact.md" });
    // An older host lists nothing.
    expect(madeFiles("specialist", "b_1", [], linked)).toEqual(linked);
  });

  it("keeps each member's file its own, and skips one nobody owns", () => {
    const made = madeFiles(
      "group",
      "g_1",
      [file("a.md", { member: "b_1", by: "Chef" }), file("a.md", { member: "b_2" }), file("b.md")],
      [],
    );
    expect(made).toEqual([
      {
        owner: { kind: "group", groupId: "g_1", blobId: "b_1" },
        path: "a.md",
        label: "a.md",
        by: "Chef",
      },
      {
        owner: { kind: "group", groupId: "g_1", blobId: "b_2" },
        path: "a.md",
        label: "a.md",
        by: "someone who has left",
      },
    ]);
  });
});
