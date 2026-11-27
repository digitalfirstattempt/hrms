// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { VendorSubmission } from "./queries";
import { SubmissionTimelineSheet } from "./submission-timeline-sheet";

const mocks = vi.hoisted(() => ({ history: undefined as unknown, useStatusHistory: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => ({ useStatusHistory: mocks.useStatusHistory }));

const submission = (extra: Partial<VendorSubmission> = {}) =>
  ({
    id: "c1",
    name: "Deepa",
    stage: "SELECTED",
    status: "SELECTED",
    statusLabel: "Selected",
    submittedAt: "2026-11-01T06:00:00.000Z",
    payout: null,
    rejection: null,
    remark: null,
    ...extra,
  }) as VendorSubmission;

const history = (items: { status: string; at: string }[]) => ({ data: { items, total: items.length, page: 1, pageSize: 20 }, error: null, refetch: vi.fn() });

beforeEach(() => {
  installDomPolyfills();
  mocks.history = history([
    { status: "SELECTED", at: "2026-11-12T06:00:00.000Z" },
    { status: "SCHEDULED", at: "2026-11-05T06:00:00.000Z" },
  ]);
  mocks.useStatusHistory.mockReset().mockImplementation(() => mocks.history);
});
afterEach(cleanup);

describe("SubmissionTimelineSheet (T-2375, spec V7, PT-13)", () => {
  it("shows the nine steps of the open candidate, with the current one marked", () => {
    render(<SubmissionTimelineSheet submission={submission()} onOpenChange={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Deepa" })).toBeTruthy();
    const steps = within(dialog).getAllByRole("listitem");
    expect(steps.map((step) => step.getAttribute("data-state"))).toEqual(["done", "done", "done", "done", "current", "upcoming", "upcoming", "upcoming", "upcoming"]);
    expect(steps[4]?.getAttribute("aria-current")).toBe("step");
    expect(steps[4]?.textContent).toContain("Selected");
    expect(within(dialog).getByText("The candidate is selected. First Attempt handles the offer and the joining date.")).toBeTruthy();
    expect(mocks.useStatusHistory).toHaveBeenCalledWith("c1", true);
  });

  it("is read-only: no button but the sheet's own Close", () => {
    render(<SubmissionTimelineSheet submission={submission()} onOpenChange={vi.fn()} />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Close"]);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the payout steps from the submission's payout", () => {
    mocks.history = history([{ status: "JOINING", at: "2026-11-20T06:00:00.000Z" }]);
    render(
      <SubmissionTimelineSheet
        submission={submission({ stage: "JOINED", status: "JOINING", payout: { status: "PAID", onHold: false, dueOn: "2026-12-03", paidOn: "2026-12-05" } })}
        onOpenChange={vi.fn()}
      />,
    );
    const steps = screen.getAllByRole("listitem");
    expect(steps[8]?.getAttribute("data-state")).toBe("current");
    expect(screen.getByText("The payout was paid on 5 Dec 2026. The amount is on the Payouts page.")).toBeTruthy();
  });

  it("shows the remark and the reason First Attempt left", () => {
    mocks.history = history([]);
    render(
      <SubmissionTimelineSheet
        submission={submission({ stage: "DROPPED", status: "REJECTED", statusLabel: "Rejected", rejection: { vendorFeedback: "Not a match for the role." }, remark: "Send more like the last one." })}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Not a match for the role.")).toBeTruthy();
    expect(screen.getByText("Send more like the last one.")).toBeTruthy();
    expect(screen.getByText("Rejected")).toBeTruthy();
  });

  it("shows a skeleton while the history loads and no steps yet", () => {
    mocks.history = { data: undefined, error: null, refetch: vi.fn() };
    render(<SubmissionTimelineSheet submission={submission()} onOpenChange={vi.fn()} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("heading", { name: "Deepa" })).toBeTruthy();
  });

  it("shows the API's sentence with Try again when the history fails", () => {
    mocks.history = { data: undefined, error: new Error("boom"), refetch: vi.fn() };
    render(<SubmissionTimelineSheet submission={submission()} onOpenChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("renders nothing and reads no history while no candidate is open", () => {
    render(<SubmissionTimelineSheet submission={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.useStatusHistory).not.toHaveBeenCalled();
  });
});
