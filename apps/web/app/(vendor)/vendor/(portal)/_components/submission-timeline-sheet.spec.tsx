// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { VendorSubmission } from "./queries";
import { SubmissionTimelineSheet } from "./submission-timeline-sheet";

const mocks = vi.hoisted(() => ({ history: undefined as unknown, useStatusHistory: vi.fn() }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));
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
    callStatus: null,
    job: { title: "Cook", code: 12, clientName: "Deepa Textiles" },
    resume: { fileName: "deepa.pdf", mimeType: "application/pdf", sizeBytes: 1000, uploadedAt: "2026-11-01T06:00:00.000Z" },
    experienceMonths: 30,
    currentLocation: "Pune",
    currentCtcPaise: 24_000_000,
    expectedCtcPaise: 30_000_000,
    noticePeriodDays: 30,
    education: null,
    sector: null,
    currentCompany: null,
    customFields: [],
    payoutAwaitsInvoice: false,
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
    expect(within(dialog).getByText("The candidate is selected. Kumar Staffing handles the offer and the joining date.")).toBeTruthy();
    expect(mocks.useStatusHistory).toHaveBeenCalledWith("c1", true);
  });

  it("shows the call status, Not called before a call, with no job too (T-2561), and none for an overtaken answer (T-2528)", () => {
    const { rerender } = render(<SubmissionTimelineSheet submission={submission({ callStatus: "CONTACTED" })} onOpenChange={vi.fn()} />);
    expect(screen.getByLabelText("Call status").textContent).toContain("Connected");
    rerender(<SubmissionTimelineSheet submission={submission()} onOpenChange={vi.fn()} />);
    expect(screen.getByLabelText("Call status").textContent).toContain("Not called");
    rerender(<SubmissionTimelineSheet submission={submission({ callStatus: "NOT_INTERESTED" })} onOpenChange={vi.fn()} />);
    expect(screen.queryByLabelText("Call status")).toBeNull();
    rerender(<SubmissionTimelineSheet submission={submission({ stage: null, status: null, statusLabel: null, job: null })} onOpenChange={vi.fn()} />);
    expect(screen.getByLabelText("Call status").textContent).toContain("Not called");
    rerender(<SubmissionTimelineSheet submission={submission({ stage: null, status: null, statusLabel: null, job: null, callStatus: "INTERESTED" })} onOpenChange={vi.fn()} />);
    expect(screen.getByLabelText("Call status").textContent).toContain("Interested");
  });

  it("shows the candidate's details and each question of the vendor form, a dash for no answer (T-2561)", () => {
    const field = (id: string, label: string, type: string, value: unknown) => ({ id, label, type, options: [], value });
    render(
      <SubmissionTimelineSheet
        submission={submission({
          education: "B.Com",
          currentCompany: "Deepa Foods",
          customFields: [field("f1", "Product", "SELECT", "Cards"), field("f2", "Own bike", "BOOLEAN", false), field("f3", "Industry", "TEXT", null)] as VendorSubmission["customFields"],
        })}
        onOpenChange={vi.fn()}
      />,
    );
    const details = screen.getByLabelText("Candidate details");
    const pairs = within(details)
      .getAllByRole("term")
      .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`);
    expect(pairs).toEqual(["Qualification: B.Com", "Industry: —", "Current company: Deepa Foods", "Product: Cards", "Own bike: No", "Industry: —"]);
  });

  it("says the payout amount is set once the client is invoiced (T-2561)", () => {
    render(<SubmissionTimelineSheet submission={submission({ stage: "JOINED", status: "JOINING", payoutAwaitsInvoice: true })} onOpenChange={vi.fn()} />);
    expect(screen.getByText("The candidate has joined. The payout amount is set once the client is invoiced. It then shows on the Payouts page.")).toBeTruthy();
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
        submission={submission({ stage: "JOINED", status: "JOINING", payout: { status: "PAID", onHold: false, dueOn: "2026-12-03", paidOn: "2026-12-05", eligible: false, waitsFor: null } })}
        onOpenChange={vi.fn()}
      />,
    );
    const steps = screen.getAllByRole("listitem");
    expect(steps[8]?.getAttribute("data-state")).toBe("current");
    expect(screen.getByText("The payout was paid on 5 Dec 2026. The amount is on the Payouts page.")).toBeTruthy();
  });

  it("keeps Payout eligible upcoming for a payout the client has not paid for, past its own due day (T-2396: Expected on the Payouts page)", () => {
    mocks.history = history([{ status: "JOINING", at: "2026-11-20T06:00:00.000Z" }]);
    render(
      <SubmissionTimelineSheet
        submission={submission({ stage: "JOINED", status: "JOINING", payout: { status: "DUE", onHold: false, dueOn: "2020-01-01", paidOn: null, eligible: false, waitsFor: null } })}
        onOpenChange={vi.fn()}
      />,
    );
    const steps = screen.getAllByRole("listitem");
    expect(steps[6]?.getAttribute("data-state")).toBe("current");
    expect(steps[7]?.getAttribute("data-state")).toBe("upcoming");
    expect(screen.queryByText(/due since/)).toBeNull();
    expect(screen.getByText(/under Expected on the Payouts page/)).toBeTruthy();
  });

  describe("the job and the client (T-2396)", () => {
    const facts = () => within(screen.getByRole("dialog")).getByLabelText("Job and client");

    it("shows the job's title and code and the client's name", () => {
      render(<SubmissionTimelineSheet submission={submission()} onOpenChange={vi.fn()} />);
      expect(facts().textContent).toContain("Cook");
      expect(facts().textContent).toContain("REQ-0012");
      expect(within(facts()).getByText("Deepa Textiles")).toBeTruthy();
    });

    it("says Confidential Client when the API sends no client name", () => {
      render(<SubmissionTimelineSheet submission={submission({ job: { title: "Driver", code: 7, clientName: null } })} onOpenChange={vi.fn()} />);
      expect(within(facts()).getByText("Confidential Client")).toBeTruthy();
      expect(facts().textContent).toContain("REQ-0007");
    });

    it("shows no job for a candidate that was not put forward for one", () => {
      mocks.history = history([]);
      render(<SubmissionTimelineSheet submission={submission({ stage: null, status: null, statusLabel: null, job: null })} onOpenChange={vi.fn()} />);
      expect(within(screen.getByRole("dialog")).queryByLabelText("Job and client")).toBeNull();
    });
  });

  describe("a candidate saved but not put forward (T-2396)", () => {
    const saved = (extra: Partial<VendorSubmission> = {}) => submission({ stage: null, status: null, statusLabel: null, job: null, ...extra });

    it("marks no step done or current, shows the Not put forward pill and no Submitted pill or date", () => {
      mocks.history = history([]);
      render(<SubmissionTimelineSheet submission={saved()} onOpenChange={vi.fn()} />);
      const steps = screen.getAllByRole("listitem");
      expect(steps.map((step) => step.getAttribute("data-state"))).toEqual(Array.from({ length: 9 }, () => "upcoming"));
      expect(steps.some((step) => step.getAttribute("aria-current"))).toBe(false);
      expect(screen.getByText("Not put forward")).toBeTruthy();
      // "Submitted" is only the first step's label now, with no time under it.
      expect(screen.getAllByText(/Submitted/)).toHaveLength(1);
      expect(steps[0]?.querySelector("time")).toBeNull();
      expect(steps[0]?.textContent).not.toMatch(/2026/);
    });

    it("tells the vendor what is missing and who can add it", () => {
      mocks.history = history([]);
      render(<SubmissionTimelineSheet submission={saved({ expectedCtcPaise: null })} onOpenChange={vi.fn()} />);
      expect(screen.getByText(/It cannot be put forward until these details are filled in: expected CTC\. You cannot change a saved candidate's details here, so ask Kumar Staffing/)).toBeTruthy();
    });

    it("stays read-only: the next step is Put forward in My submissions, not a button here", () => {
      mocks.history = history([]);
      render(<SubmissionTimelineSheet submission={saved()} onOpenChange={vi.fn()} />);
      expect(screen.getByText(/Use Put forward in My submissions/)).toBeTruthy();
      expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Close"]);
    });
  });

  it("shows the remark and the reason Kumar Staffing left", () => {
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
