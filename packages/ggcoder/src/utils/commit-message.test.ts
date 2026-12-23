import { describe, expect, it } from "vitest";
import { parseCommitMessage } from "./commit-message.js";

describe("parseCommitMessage", () => {
  it("unwraps an answer that came in a fence or quotes", () => {
    expect(parseCommitMessage("```\nAdd a list\n\nIt sorts.\n```")).toBe("Add a list\n\nIt sorts.");
    expect(parseCommitMessage('"Add a list"')).toBe("Add a list");
  });

  it("keeps an empty line under the first one", () => {
    expect(parseCommitMessage("Add a list\r\n- It sorts.")).toBe("Add a list\n\n- It sorts.");
  });

  it("keeps the first line under 72 characters, ending on a whole word", () => {
    const [first = ""] = parseCommitMessage("Make the list faster ".repeat(8)).split("\n");
    expect(first.length).toBeLessThan(72);
    expect(first).toMatch(/(Make|the|list|faster)$/);
    expect(parseCommitMessage("x".repeat(100))).toHaveLength(71);
    expect(parseCommitMessage("x".repeat(71))).toHaveLength(71);
  });
});
