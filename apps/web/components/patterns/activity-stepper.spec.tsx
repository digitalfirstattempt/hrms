// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ActivityStepper, type ActivityStep } from "./activity-stepper";

afterEach(cleanup);

const STEPS: ActivityStep[] = [
  // 19:00 UTC on the 9th is already the 10th in India.
  { key: "submitted", label: "Application submitted", state: "done", at: "2026-10-09T19:00:00Z" },
  { key: "documents", label: "Documents uploaded", state: "done", at: "2026-10-10T05:30:00Z" },
  { key: "review", label: "Under review", state: "current" },
  { key: "approved", label: "Approved", state: "upcoming" },
];

describe("ActivityStepper", () => {
  it("renders an ordered list named after its label", () => {
    render(<ActivityStepper steps={STEPS} label="Registration activity" />);
    expect(screen.getByRole("list", { name: "Registration activity" }).tagName).toBe("OL");
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  it("defaults the label to Activity", () => {
    render(<ActivityStepper steps={STEPS} />);
    expect(screen.getByRole("list", { name: "Activity" })).toBeTruthy();
  });

  it("marks each step's state and the current step", () => {
    render(<ActivityStepper steps={STEPS} />);
    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("data-state"))).toEqual(["done", "done", "current", "upcoming"]);
    expect(items.map((item) => item.getAttribute("aria-current"))).toEqual([null, null, "step", null]);
    expect(items[0]?.textContent).toContain("(done)");
    expect(items[2]?.textContent).toContain("(current)");
    expect(items[3]?.textContent).toContain("(upcoming)");
  });

  it("shows the India date and time of a step", () => {
    render(<ActivityStepper steps={STEPS} />);
    const items = screen.getAllByRole("listitem");
    expect(items[0]?.textContent).toMatch(/10 Oct 2026, 12:30\s?am/i);
    expect(items[1]?.textContent).toMatch(/10 Oct 2026, 11:00\s?am/i);
  });

  it("says In progress for a current step without a time and — for an upcoming one", () => {
    render(<ActivityStepper steps={STEPS} />);
    const items = screen.getAllByRole("listitem");
    expect(items[2]?.textContent).toContain("In progress");
    expect(items[3]?.textContent).toContain("—");
  });

  it("shows a current step's time when it has one", () => {
    render(<ActivityStepper steps={[{ key: "review", label: "Under review", state: "current", at: "2026-10-10T05:30:00Z" }]} />);
    expect(screen.getByRole("listitem").textContent).not.toContain("In progress");
    expect(screen.getByRole("listitem").textContent).toMatch(/10 Oct 2026/);
  });

  it("shows a check on done steps and the number on the others", () => {
    render(<ActivityStepper steps={STEPS} />);
    const items = screen.getAllByRole("listitem");
    expect(items[0]?.querySelector("svg")).toBeTruthy();
    expect(items[2]?.querySelector("svg")).toBeNull();
    expect(items[2]?.textContent?.startsWith("3")).toBe(true);
  });

  it("is vertical on a phone and horizontal from sm", () => {
    render(<ActivityStepper steps={STEPS} />);
    const list = screen.getByRole("list");
    expect(list.className).toContain("flex-col");
    expect(list.className).toContain("sm:flex-row");
  });

  it("renders nothing without steps", () => {
    const { container } = render(<ActivityStepper steps={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
