// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MyLineups } from "./my-lineups-view";

const mocks = vi.hoisted(() => ({ params: "", setParams: vi.fn(), useLineups: vi.fn() }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(mocks.params), setParams: mocks.setParams, page: 1 }) }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => ({
  usePortalLineups: mocks.useLineups,
  useSetPortalReferenceRemark: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.params = "";
  mocks.useLineups.mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, isPending: false, isFetching: false, error: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("MyLineups stage filter (T-2508)", () => {
  it("asks for the stage in the link the dashboard card opens", () => {
    mocks.params = "stage=SELECTED_OR_JOINED";
    render(<MyLineups />);
    expect(mocks.useLineups).toHaveBeenCalledWith(expect.objectContaining({ stage: "SELECTED_OR_JOINED", page: 1 }));
    expect(screen.getByRole("combobox", { name: "Filter by stage" }).textContent).toBe("Selected or joined now");
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("asks for every stage without one, and for a stage it does not know", () => {
    render(<MyLineups />);
    expect(mocks.useLineups).toHaveBeenLastCalledWith(expect.objectContaining({ stage: undefined }));
    expect(screen.getByText("No lineups yet")).toBeTruthy();
    cleanup();
    mocks.params = "stage=HIRED";
    render(<MyLineups />);
    expect(mocks.useLineups).toHaveBeenLastCalledWith(expect.objectContaining({ stage: undefined }));
  });

  it("puts the chosen stage in the URL and goes back to page 1", async () => {
    render(<MyLineups />);
    await userEvent.setup().click(screen.getByRole("combobox", { name: "Filter by stage" }));
    await userEvent.setup().click(screen.getByRole("option", { name: "Joined now" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ stage: "JOINED", page: null });
  });
});

describe("MyLineups outcome and label filters (T-2515)", () => {
  it("asks for the outcome and label in the URL, and drops ones it does not know", () => {
    mocks.params = "outcome=REJECTED&label=REPLACEMENT";
    render(<MyLineups />);
    expect(mocks.useLineups).toHaveBeenLastCalledWith(expect.objectContaining({ postInterviewStatus: "REJECTED", label: "REPLACEMENT" }));
    expect(screen.getByText("No matches")).toBeTruthy();
    cleanup();
    mocks.params = "outcome=HIRED&label=BILLED";
    render(<MyLineups />);
    expect(mocks.useLineups).toHaveBeenLastCalledWith(expect.objectContaining({ postInterviewStatus: undefined, label: undefined }));
    expect(screen.getByText("No lineups yet")).toBeTruthy();
  });

  it.each([
    ["Filter by outcome", "HR select", { outcome: "HR_SELECT", page: null }],
    ["Filter by label", "Not interested", { label: "NOT_INTERESTED", page: null }],
  ])("puts %s in the URL and goes back to page 1", async (name, option, params) => {
    render(<MyLineups />);
    await userEvent.setup().click(screen.getByRole("combobox", { name }));
    await userEvent.setup().click(screen.getByRole("option", { name: option }));
    expect(mocks.setParams).toHaveBeenCalledWith(params);
  });
});

describe("MyLineups Reference column (T-2561)", () => {
  const row = {
    id: "sub-1",
    candidateId: "cand-1",
    name: "Deepa",
    phone: "9876543210",
    currentLocation: null,
    lineupDate: null,
    interviewAt: null,
    interviewTimeSet: true,
    job: null,
    stage: "JOINED",
    stageLabel: "Joined",
    status: null,
    postInterviewStatus: null,
    droppedAs: null,
    joiningDate: null,
    employeeCode: null,
    lastWorkingDay: null,
    replacement: false,
    vendorRemark: null,
    managerRemark: null,
    reference: "Deepa Seat",
    payoutAwaitsInvoice: true,
    payoutPaise: null,
    payoutBucket: null,
    payoutPayablePaise: null,
    payoutExpectedPaise: null,
    payoutWaitsFor: null,
    dueOn: null,
    dueInDays: null,
    paymentDays: 60,
  };

  it("shows the reference in its own column from lg, and under the name below that", () => {
    mocks.useLineups.mockReturnValue({ data: { items: [row], total: 1, page: 1, pageSize: 20 }, isPending: false, isFetching: false, error: null });
    render(<MyLineups />);
    const heads = screen.getAllByRole("columnheader");
    const at = heads.findIndex((head) => head.textContent === "Reference");
    expect(heads[at]?.className).toContain("lg:table-cell");
    const cell = screen.getAllByRole("cell")[at];
    expect(cell?.textContent).toBe("Deepa Seat");
    expect(cell?.className).toContain("lg:table-cell");
    expect(screen.getByText("Reference Deepa Seat").className).toContain("lg:hidden");
  });

  it("says the payout waits for the invoice in the cell and in the folded line", () => {
    mocks.useLineups.mockReturnValue({ data: { items: [row], total: 1, page: 1, pageSize: 20 }, isPending: false, isFetching: false, error: null });
    render(<MyLineups />);
    expect(screen.getByText("Amount set once the client is invoiced")).toBeTruthy();
    expect(screen.getByText("Payout: Amount set once the client is invoiced").className).toContain("sm:hidden");
    expect(screen.getByText("Payment 60 days")).toBeTruthy();
  });
});
