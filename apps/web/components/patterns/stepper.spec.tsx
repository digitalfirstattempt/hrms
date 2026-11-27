// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { Briefcase, ClipboardCheck, UserRound } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";
import { Stepper, type StepperStep } from "./stepper";

afterEach(cleanup);

const STEPS: StepperStep[] = [
  { key: "job", label: "Select job", subtitle: "Which job", icon: Briefcase, value: "Support executive" },
  { key: "candidate", label: "Candidate details", subtitle: "Who they are", icon: UserRound },
  { key: "review", label: "Review", subtitle: "Check and submit", icon: ClipboardCheck },
];

const items = () => within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem");
const number = (item: HTMLElement | undefined) => item?.querySelector('[data-slot="step-number"]')?.textContent ?? null;

describe("Stepper tabs", () => {
  it("shows the step number on the icon of the current and the coming steps", () => {
    render(<Stepper variant="tabs" label="Steps" steps={STEPS} current={1} />);
    const tabs = items();
    expect(number(tabs[1])).toBe("2");
    expect(number(tabs[2])).toBe("3");
    expect(tabs[1]?.querySelector("svg")).not.toBeNull();
    expect(tabs[2]?.querySelector("svg")).not.toBeNull();
  });

  it("shows a check and the value chosen on a done step, without the number", () => {
    render(<Stepper variant="tabs" label="Steps" steps={STEPS} current={1} />);
    const done = items()[0];
    expect(number(done)).toBeNull();
    expect(done?.querySelector("svg.lucide-check")).not.toBeNull();
    expect(done?.textContent).toContain("(done)");
    expect(done?.textContent).toContain("Support executive");
  });

  it("numbers every tab from 1 on the first step", () => {
    render(<Stepper variant="tabs" label="Steps" steps={STEPS} current={0} />);
    expect(items().map(number)).toEqual(["1", "2", "3"]);
  });

  it("shows the number alone when a step has no icon", () => {
    render(<Stepper variant="tabs" label="Steps" steps={STEPS.map((step) => ({ key: step.key, label: step.label, subtitle: step.subtitle }))} current={0} />);
    const tabs = items();
    expect(tabs.map(number)).toEqual(["1", "2", "3"]);
    expect(tabs[0]?.querySelector("svg")).toBeNull();
  });

  it("shows title and subtitle, and a step's value only once it is done", () => {
    render(<Stepper variant="tabs" label="Steps" steps={STEPS} current={0} />);
    const first = items()[0];
    expect(first?.textContent).toContain("Select job");
    expect(first?.textContent).toContain("Which job");
    expect(first?.textContent).not.toContain("Support executive");
  });

  it("follows `done` over the position", () => {
    render(<Stepper variant="tabs" label="Steps" steps={STEPS} current={0} done={(index) => index === 2} />);
    const tabs = items();
    expect(number(tabs[2])).toBeNull();
    expect(number(tabs[1])).toBe("2");
  });
});

describe("Stepper line", () => {
  it("shows the number, never the icon, and a check on a done step", () => {
    render(<Stepper label="Steps" steps={STEPS} current={1} />);
    const steps = items();
    expect(number(steps[1])).toBe("2");
    expect(number(steps[0])).toBeNull();
    expect(steps[1]?.querySelector("svg")).toBeNull();
    expect(steps[0]?.querySelector("svg.lucide-check")).not.toBeNull();
    expect(screen.getByText("Step 2 of 3: Candidate details")).toBeTruthy();
  });
});
