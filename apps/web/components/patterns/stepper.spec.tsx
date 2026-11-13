// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Stepper } from "./stepper";

afterEach(cleanup);

const STEPS = [
  { key: "a", label: "Agency" },
  { key: "b", label: "Sourcing" },
  { key: "c", label: "Terms" },
];

describe("Stepper", () => {
  it("marks the current step and says which step of how many", () => {
    render(<Stepper label="Add vendor" steps={STEPS} current={1} id="progress" />);
    expect(screen.getByRole("list", { name: "Add vendor" })).toBeTruthy();
    const items = screen.getAllByRole("listitem");
    expect(items[1].getAttribute("aria-current")).toBe("step");
    expect(items[0].getAttribute("aria-current")).toBeNull();
    expect(screen.getByText("Step 2 of 3: Sourcing").id).toBe("progress");
  });

  it("tells screen readers which steps are done and current", () => {
    render(<Stepper label="Add vendor" steps={STEPS} current={1} />);
    expect(screen.getByText(/\(done\)/).textContent).toContain("Agency");
    expect(screen.getByText(/\(current\)/).textContent).toContain("Sourcing");
  });

  it("shows numbers for steps not done and a check for the done ones", () => {
    render(<Stepper label="Add vendor" steps={STEPS} current={2} />);
    expect(screen.queryByText("1")).toBeNull();
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("works on the first step", () => {
    render(<Stepper label="Add vendor" steps={STEPS} current={0} />);
    expect(screen.getByText("Step 1 of 3: Agency")).toBeTruthy();
    expect(screen.queryByText(/\(done\)/)).toBeNull();
  });
});
