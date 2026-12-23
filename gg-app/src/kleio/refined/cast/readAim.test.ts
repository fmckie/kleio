import { describe, expect, it } from "vitest";
import type { Blob } from "../../kleioApi";
import { readAim } from "./readAim";

const who = (id: string, name: string, job: string): Blob => ({ id, name, job }) as Blob;
const CREW = [
  who("chef", "Chef", "Plan the week's dinners and write the shopping list."),
  who("ledger", "Ledger", "Find receipts in Gmail and add them to the books."),
  who("poet", "Poet", "When I ask, write a two-line poem about what I give you."),
  who("sea", "Helper", "Every weekday tell me one fact about the ocean."),
];

describe("what a group's purpose says", () => {
  it("calls for those whose jobs it is about, the best fit first", () => {
    const aim = "Plan dinners and meals, and keep the receipts";
    const heard = readAim(aim, CREW, []);
    expect(heard.who).toEqual(["chef", "ledger"]);
    expect(heard.said.map(([a, b]) => aim.slice(a, b))).toEqual(["dinners", "meals", "receipts"]);
  });

  it("goes by a job's own words, and never by everyday ones", () => {
    expect(readAim("Facts about the ocean", CREW, []).who).toEqual(["sea"]);
    expect(readAim("Tell every weekday about them", CREW, []).who).toEqual([]);
  });

  it("suggests a name nobody has", () => {
    expect(readAim("Plan the Lisbon trip", CREW, []).name).toBe("Argonauts");
    expect(readAim("Plan the Lisbon trip", CREW, ["argonauts"]).name).toBe("Argonauts 2");
    expect(readAim("Get it done", CREW, []).name).toBe("Council");
  });
});
