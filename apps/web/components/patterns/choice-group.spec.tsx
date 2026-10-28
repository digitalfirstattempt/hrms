// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChoiceGroup } from "./choice-group";

const LABELS = { A: "Alpha", B: "Bravo", C: "Charlie" } as const;
const OPTIONS = ["A", "B", "C"] as const;

afterEach(cleanup);

function setup(chosen: ("A" | "B" | "C")[] = []) {
  const onChange = vi.fn();
  render(<ChoiceGroup legend="Applies to" hint="Tick none for every type." options={OPTIONS} labels={LABELS} chosen={chosen} onChange={onChange} />);
  return { onChange, user: userEvent.setup() };
}

describe("ChoiceGroup", () => {
  it("names the group, lists every option with its label and shows the hint", () => {
    setup();
    expect(screen.getByRole("group", { name: "Applies to" })).toBeTruthy();
    expect(screen.getAllByRole("checkbox").map((box) => (box.parentElement?.textContent ?? "").trim())).toEqual(["Alpha", "Bravo", "Charlie"]);
    expect(screen.getByText("Tick none for every type.")).toBeTruthy();
  });

  it("shows the chosen options ticked and the rest not", () => {
    setup(["B"]);
    expect((screen.getByLabelText("Alpha") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("Bravo") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Charlie") as HTMLInputElement).checked).toBe(false);
  });

  it("adds a ticked option after the ones already chosen", async () => {
    const { onChange, user } = setup(["B"]);
    await user.click(screen.getByLabelText("Alpha"));
    expect(onChange).toHaveBeenCalledWith(["B", "A"]);
  });

  it("removes an unticked option and keeps the others", async () => {
    const { onChange, user } = setup(["A", "B"]);
    await user.click(screen.getByLabelText("Alpha"));
    expect(onChange).toHaveBeenCalledWith(["B"]);
  });

  it("can untick the last one: none ticked means all", async () => {
    const { onChange, user } = setup(["C"]);
    await user.click(screen.getByLabelText("Charlie"));
    expect(onChange).toHaveBeenCalledWith([]);
  });
});
