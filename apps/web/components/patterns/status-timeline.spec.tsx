// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDateTime } from "@/lib/datetime";
import { StatusTimeline, timelineStepMeta, type TimelineStep } from "./status-timeline";

// A date of another year prints its year (T-2508), so these 2026 dates need a 2026 clock.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T06:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

afterEach(cleanup);

// 19:00 UTC is 12:30 am the next day in India, so a UTC display would fail.
const STEPS: TimelineStep[] = [
  { id: "submitted", label: "Registration submitted", state: "done", at: "2026-11-24T19:00:00Z", by: "Deepa" },
  { id: "review", label: "Documents under review", state: "current", at: "2026-11-25T05:30:00Z" },
  { id: "approved", label: "Approved", state: "upcoming" },
];

describe("timelineStepMeta", () => {
  it("joins the India date-time and who", () => {
    expect(timelineStepMeta({ at: "2026-11-24T19:00:00Z", by: "Deepa" })).toBe(`${formatDateTime("2026-11-24T19:00:00Z")} · by Deepa`);
    expect(formatDateTime("2026-11-24T19:00:00Z")).toMatch(/^25 Nov, 12:30\sam$/);
  });
  it("shows only the part it has, and nothing for neither", () => {
    expect(timelineStepMeta({ at: "2026-11-25T05:30:00Z" })).toBe(formatDateTime("2026-11-25T05:30:00Z"));
    expect(timelineStepMeta({ by: "Deepa" })).toBe("by Deepa");
    expect(timelineStepMeta({ at: null, by: null })).toBe("");
    expect(timelineStepMeta({ by: "" })).toBe("");
  });
});

describe("StatusTimeline (PT-13)", () => {
  it("shows the current status pill and each step with its state", () => {
    render(<StatusTimeline status={{ label: "Under review", tone: "warning" }} steps={STEPS} />);
    expect(screen.getByRole("heading", { name: "Current status" })).toBeTruthy();
    expect(screen.getByText("Under review").className).toContain("bg-warning-soft");
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.getAttribute("data-state"))).toEqual(["done", "current", "upcoming"]);
    expect(items.map((li) => li.getAttribute("aria-current"))).toEqual([null, "step", null]);
    expect(within(items[0]!).getByText("(Done)", { exact: false })).toBeTruthy();
    expect(within(items[1]!).getByText("(Current step)", { exact: false })).toBeTruthy();
    expect(within(items[2]!).getByText("(Upcoming)", { exact: false })).toBeTruthy();
  });

  it("prints date, time and who under a step that has them, nothing under an upcoming step", () => {
    render(<StatusTimeline status={{ label: "Under review" }} steps={STEPS} />);
    const items = screen.getAllByRole("listitem");
    expect(within(items[0]!).getByText(/25 Nov, 12:30\sam · by Deepa/)).toBeTruthy();
    expect(within(items[1]!).getByText(formatDateTime("2026-11-25T05:30:00Z"))).toBeTruthy();
    expect(items[2]!.querySelectorAll("p")).toHaveLength(1);
  });

  it("renders the note and next steps only when given", () => {
    const { rerender } = render(<StatusTimeline status={{ label: "Under review" }} steps={STEPS} />);
    expect(screen.queryByRole("heading", { name: "Next steps" })).toBeNull();
    rerender(
      <StatusTimeline
        status={{ label: "Under review" }}
        steps={STEPS}
        note="You get an email when the status changes."
        nextSteps="We check your documents within two working days."
      />,
    );
    expect(screen.getByText("You get an email when the status changes.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Next steps" })).toBeTruthy();
    expect(screen.getByText("We check your documents within two working days.")).toBeTruthy();
  });

  it("renders an empty list with no steps, and the neutral pill by default", () => {
    render(<StatusTimeline status={{ label: "Not started" }} steps={[]} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByText("Not started").className).toContain("bg-muted");
  });
});
