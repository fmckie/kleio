// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NotesView } from "./NotesView";

afterEach(cleanup);

it("shows the notes and hands on every change", () => {
  const onChange = vi.fn();
  render(<NotesView value="Ring the printer" onChange={onChange} />);
  const pad = screen.getByRole("textbox", { name: "Your notes" });
  expect(pad).toHaveProperty("value", "Ring the printer");
  expect(pad.getAttribute("spellcheck")).toBe("true");
  fireEvent.change(pad, { target: { value: "Ring the printer today" } });
  expect(onChange).toHaveBeenCalledWith("Ring the printer today");
  expect(screen.getByText("They stay on this device and save as you type.")).toBeTruthy();
});
