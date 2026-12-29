// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { StageRequest } from "./queries";
import { RequestsView } from "./requests-view";

const mocks = vi.hoisted(() => ({
  role: "MANAGER",
  params: {} as Record<string, string>,
  page: 1,
  setParams: vi.fn(),
  clampPage: vi.fn(),
  useStageRequests: vi.fn(),
  query: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
}));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: (key: string) => mocks.params[key] ?? "", page: mocks.page, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: mocks.clampPage }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("../../_components/view-switch", () => ({ ViewSwitch: () => null }));
vi.mock("./queries", () => ({
  useStageRequests: (params: unknown) => {
    mocks.useStageRequests(params);
    return mocks.query;
  },
}));
vi.mock("./decision-dialog", () => ({
  DecisionDialog: ({ decision }: { decision: { request: { id: string }; action: string } | null }) => (
    <div data-testid="decision-dialog">{decision ? `${decision.action}:${decision.request.id}` : "closed"}</div>
  ),
}));

function request(over: Partial<StageRequest> = {}): StageRequest {
  return {
    id: "r1",
    rejectionReason: null,
    submission: {
      id: "s1",
      stage: "INTERVIEW_COMPLETED",
      candidate: { id: "c1", code: 7, name: "Deepa", currentCompany: null },
      requirement: { id: "q1", code: 3, title: "Sales lead", client: { id: "cl1", code: 1, name: "Deepa Textiles" } },
    },
    fromStage: "INTERVIEW_COMPLETED",
    toStage: "SELECTED",
    toStatus: null,
    droppedOn: null,
    status: "PENDING",
    requestedBy: { id: "u9", name: "Deepa Recruiter", role: "RECRUITER" },
    approver: { id: "u2", name: "Deepa Lead" },
    requestedAt: "2026-11-06T10:00:00.000Z",
    note: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    canDecide: false,
    canCancel: false,
    ...over,
  } as StageRequest;
}

function loaded(items: StageRequest[], page = { page: 1, pageSize: 25, total: items.length }) {
  mocks.query = { data: { items, ...page }, isPending: false, error: null, isFetching: false };
}

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "MANAGER";
  mocks.params = {};
  mocks.page = 1;
  mocks.setParams.mockReset();
  mocks.clampPage.mockReset();
  mocks.useStageRequests.mockReset();
  loaded([]);
});
afterEach(cleanup);

describe("RequestsView access", () => {
  it("shows No access to a role that cannot open Candidates and never reads the list", () => {
    mocks.role = "ACCOUNTS";
    render(<RequestsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Accounts can't open Candidates/)).toBeTruthy();
    expect(mocks.useStageRequests).not.toHaveBeenCalled();
    expect(mocks.clampPage).not.toHaveBeenCalled();
  });

  it.each(["BOSS", "MANAGER", "TL", "RECRUITER"])("opens the page for %s", (role) => {
    mocks.role = role;
    render(<RequestsView />);
    expect(screen.getByRole("heading", { name: "Stage requests" })).toBeTruthy();
    expect(mocks.useStageRequests).toHaveBeenCalled();
  });
});

describe("RequestsView query params and tabs", () => {
  it("opens a Manager on the To approve view and asks only for requests to decide", () => {
    render(<RequestsView />);
    expect(mocks.useStageRequests).toHaveBeenLastCalledWith({ toDecide: true, q: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.getByRole("tab", { name: "To approve" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("combobox", { name: "Filter by status" })).toBeNull();
  });

  it("passes the search text and page in the decide view", () => {
    mocks.params = { q: "deepa" };
    mocks.page = 3;
    render(<RequestsView />);
    expect(mocks.useStageRequests).toHaveBeenLastCalledWith({ toDecide: true, q: "deepa", page: 3, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("shows the all view to a Manager with ?view=all, with the status filter and no toDecide", () => {
    mocks.params = { view: "all", status: "REJECTED", q: "x" };
    render(<RequestsView />);
    expect(mocks.useStageRequests).toHaveBeenLastCalledWith({ status: "REJECTED", q: "x", page: 1, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.getByRole("tab", { name: "All requests" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("combobox", { name: "Filter by status" })).toBeTruthy();
  });

  it("ignores an unknown status in the URL", () => {
    mocks.params = { view: "all", status: "BOGUS" };
    render(<RequestsView />);
    expect(mocks.useStageRequests).toHaveBeenLastCalledWith({ status: undefined, q: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("gives a Recruiter no tabs, always the all view, the status filter and no toDecide, even with ?view=decide", () => {
    mocks.role = "RECRUITER";
    mocks.params = { view: "decide" };
    render(<RequestsView />);
    expect(screen.queryByRole("tab", { name: "To approve" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "All requests" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Filter by status" })).toBeTruthy();
    expect(mocks.useStageRequests).toHaveBeenLastCalledWith({ status: undefined, q: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("switching to All requests clears the status and page and sets the view", async () => {
    const user = userEvent.setup();
    render(<RequestsView />);
    await user.click(screen.getByRole("tab", { name: "All requests" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ view: "all", status: null, page: null });
  });

  it("switching back to To approve removes the view key", async () => {
    const user = userEvent.setup();
    mocks.params = { view: "all" };
    render(<RequestsView />);
    await user.click(screen.getByRole("tab", { name: "To approve" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ view: null, status: null, page: null });
  });

  it("choosing a status sets it and resets the page", async () => {
    const user = userEvent.setup();
    mocks.params = { view: "all" };
    render(<RequestsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "Approved" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "APPROVED", page: null });
  });

  it("choosing All statuses clears the status", async () => {
    const user = userEvent.setup();
    mocks.params = { view: "all", status: "APPROVED" };
    render(<RequestsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
  });

  it("searching sets q and resets the page", async () => {
    const user = userEvent.setup();
    render(<RequestsView />);
    await user.type(screen.getByRole("textbox", { name: "Search requests" }), "  deepa  {Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
  });
});

describe("RequestsView states", () => {
  it("shows skeletons and neither a table nor an empty state while loading", () => {
    mocks.query = { data: undefined, isPending: true, error: null, isFetching: true };
    const { container } = render(<RequestsView />);
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(3);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Nothing to approve")).toBeNull();
  });

  it("shows the API's sentence when the read fails", () => {
    mocks.query = { data: undefined, isPending: false, error: new ApiError(500, ["Could not load requests."]), isFetching: false };
    render(<RequestsView />);
    expect(screen.getByRole("alert").textContent).toContain("Could not load requests.");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows No access for a refused read (403)", () => {
    mocks.query = { data: undefined, isPending: false, error: new ApiError(403, ["Forbidden."]), isFetching: false };
    render(<RequestsView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("an error wins over data still held from an earlier page", () => {
    mocks.query = { data: { items: [request()], page: 1, pageSize: 25, total: 1 }, isPending: false, error: new ApiError(500, ["Down."]), isFetching: false };
    render(<RequestsView />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("empty decide view says Nothing to approve", () => {
    render(<RequestsView />);
    expect(screen.getByText("Nothing to approve")).toBeTruthy();
    expect(screen.getByText(/Selected and Dropped requests for the clients you manage/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("empty all view for a deciding role says Nothing matches", () => {
    mocks.params = { view: "all" };
    render(<RequestsView />);
    expect(screen.getByText("No requests yet")).toBeTruthy();
    expect(screen.getByText("Nothing matches. Requests from your team show up here.")).toBeTruthy();
  });

  it("empty list for a Recruiter points to Move stage", () => {
    mocks.role = "RECRUITER";
    render(<RequestsView />);
    expect(screen.getByText("No requests yet")).toBeTruthy();
    expect(screen.getByText(/use Move stage to ask for Selected, Joined or Dropped/)).toBeTruthy();
  });

  it("marks the table busy only while a refetch runs", () => {
    loaded([request()]);
    const { rerender } = render(<RequestsView />);
    expect(screen.getByRole("table").getAttribute("aria-busy")).toBe("false");
    mocks.query = { ...mocks.query, isFetching: true };
    rerender(<RequestsView />);
    expect(screen.getByRole("table").getAttribute("aria-busy")).toBe("true");
  });
});

describe("RequestsView rows", () => {
  it("prints the candidate, the codes, the requirement, the client, the move and who asked", () => {
    loaded([request({ note: "Client confirmed." })]);
    render(<RequestsView />);
    expect(screen.getAllByText("Deepa").length).toBeGreaterThan(0);
    expect(screen.getAllByText("CAND-0007").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Sales lead/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Deepa Textiles/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/INTERVIEW_COMPLETED → SELECTED/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Deepa Recruiter").length).toBeGreaterThan(0);
    expect(screen.getAllByText("“Client confirmed.”").length).toBeGreaterThan(0);
  });

  it("adds the target status label to the move", () => {
    loaded([request({ toStage: "INTERVIEW_COMPLETED", toStatus: "SELECTED_HOLD" })]);
    render(<RequestsView />);
    expect(screen.getAllByText(/\(Selected hold\)/).length).toBeGreaterThan(0);
  });

  it("shows no quote when the request has no note", () => {
    loaded([request()]);
    render(<RequestsView />);
    expect(screen.queryByText(/“/)).toBeNull();
  });

  it("a pending request shows the Pending badge and who it is with", () => {
    loaded([request()]);
    render(<RequestsView />);
    expect(screen.getAllByText("Pending").length).toBeGreaterThan(0);
    expect(screen.getAllByText("With Deepa Lead").length).toBeGreaterThan(0);
  });

  it("a pending request with no approver is with the Owner (T-2516)", () => {
    loaded([request({ approver: null })]);
    render(<RequestsView />);
    expect(screen.getAllByText("Pending").length).toBeGreaterThan(0);
    expect(screen.getAllByText("With the Owner").length).toBeGreaterThan(0);
  });

  it.each([
    ["APPROVED", "Approved"],
    ["REJECTED", "Rejected"],
  ] as const)("a %s request shows the badge, who decided and the decision note, not 'With'", (status, label) => {
    loaded([request({ status, decidedBy: { id: "u2", name: "Deepa Lead", role: "TL" }, decidedAt: "2026-11-07T10:00:00.000Z", decisionNote: "Fine by me." })]);
    render(<RequestsView />);
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Deepa Lead · /).length).toBeGreaterThan(0);
    expect(screen.getAllByText("“Fine by me.”").length).toBeGreaterThan(0);
    expect(screen.queryByText(/^With /)).toBeNull();
  });

  it("shows the decider only when both who and when are known", () => {
    loaded([request({ status: "APPROVED", decidedBy: { id: "u2", name: "Deepa Lead", role: "TL" }, decidedAt: null })]);
    render(<RequestsView />);
    expect(screen.queryByText(/^Deepa Lead · /)).toBeNull();
  });

  it.each([
    ["CANCELLED", "Cancelled"],
    ["OUT_OF_DATE", "Out of date"],
  ] as const)("a %s request shows a neutral label", (status, label) => {
    loaded([request({ status })]);
    render(<RequestsView />);
    const badge = screen.getAllByText(label)[0]!;
    expect(badge.className).toContain("bg-muted");
  });

  it("lets an out-of-date decision note wrap and a decided one truncate", () => {
    loaded([request({ status: "OUT_OF_DATE", decisionNote: "Stage moved on." })]);
    const { unmount } = render(<RequestsView />);
    expect(screen.getAllByText("“Stage moved on.”")[0]!.className).toContain("whitespace-normal");
    unmount();
    loaded([request({ status: "REJECTED", decisionNote: "Too long." })]);
    render(<RequestsView />);
    expect(screen.getAllByText("“Too long.”")[0]!.className).toContain("truncate");
  });

  it("colours the badge by status", () => {
    loaded([request({ status: "PENDING" }), request({ id: "r2", status: "APPROVED" }), request({ id: "r3", status: "REJECTED" })]);
    render(<RequestsView />);
    expect(screen.getAllByText("Pending")[0]!.className).toContain("bg-warning-soft");
    expect(screen.getAllByText("Approved")[0]!.className).toContain("bg-success-soft");
    expect(screen.getAllByText("Rejected")[0]!.className).toContain("bg-danger-soft");
  });
});

describe("RequestsView actions", () => {
  it("shows Reject and Approve when the API says the caller can decide, and no Cancel", () => {
    loaded([request({ canDecide: true })]);
    render(<RequestsView />);
    expect(screen.getByRole("button", { name: "Reject request for Deepa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve request for Deepa" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Cancel request/ })).toBeNull();
  });

  it("shows only Cancel when the caller can cancel but not decide", () => {
    loaded([request({ canCancel: true })]);
    render(<RequestsView />);
    expect(screen.getByRole("button", { name: "Cancel request for Deepa" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reject request/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve request/ })).toBeNull();
  });

  it("shows all three buttons when the caller can both decide and cancel", () => {
    loaded([request({ canDecide: true, canCancel: true })]);
    render(<RequestsView />);
    expect(screen.getAllByRole("button", { name: /request for Deepa/ })).toHaveLength(3);
  });

  it("shows no action button when the caller can do neither", () => {
    loaded([request()]);
    render(<RequestsView />);
    expect(screen.queryByRole("button", { name: /request for Deepa/ })).toBeNull();
  });

  it("decides per row: only the rows the API flags get buttons", () => {
    loaded([
      request({ id: "r1", canDecide: true }),
      request({ id: "r2", canCancel: true, submission: { ...request().submission, candidate: { id: "c2", code: 8, name: "Deepa Two", currentCompany: null } } }),
      request({ id: "r3", status: "APPROVED", submission: { ...request().submission, candidate: { id: "c3", code: 9, name: "Deepa Three", currentCompany: null } } }),
    ]);
    render(<RequestsView />);
    expect(screen.getByRole("button", { name: "Approve request for Deepa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel request for Deepa Two" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /for Deepa Three/ })).toBeNull();
  });

  it("the dialog starts closed", () => {
    loaded([request({ canDecide: true })]);
    render(<RequestsView />);
    expect(screen.getByTestId("decision-dialog").textContent).toBe("closed");
  });

  it.each([
    ["Reject request for Deepa", "reject:r1"],
    ["Approve request for Deepa", "approve:r1"],
    ["Cancel request for Deepa", "cancel:r1"],
  ])("clicking %s opens the dialog for it", async (name, expected) => {
    const user = userEvent.setup();
    loaded([request({ canDecide: true, canCancel: true })]);
    render(<RequestsView />);
    await user.click(screen.getByRole("button", { name }));
    expect(screen.getByTestId("decision-dialog").textContent).toBe(expected);
  });
});

describe("RequestsView paging", () => {
  it("shows the range and total in the pager", () => {
    loaded([request()], { page: 2, pageSize: 25, total: 60 });
    render(<RequestsView />);
    expect(screen.getByText("Showing 26–50 of 60")).toBeTruthy();
  });

  it("Next goes to the next page in the URL", async () => {
    const user = userEvent.setup();
    loaded([request()], { page: 1, pageSize: 25, total: 60 });
    render(<RequestsView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("Previous back to page 1 removes the page key", async () => {
    const user = userEvent.setup();
    loaded([request()], { page: 2, pageSize: 25, total: 60 });
    render(<RequestsView />);
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });

  it("hands the data to useClampPage, whose callback sets the page, or clears page 1", () => {
    const items = [request()];
    loaded(items, { page: 1, pageSize: 25, total: 1 });
    render(<RequestsView />);
    expect(mocks.clampPage).toHaveBeenCalled();
    const [data, onPage] = mocks.clampPage.mock.calls.at(-1)! as [unknown, (p: number) => void];
    expect(data).toBe((mocks.query as { data: unknown }).data);
    onPage(3);
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
    onPage(1);
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });

  it("calls useClampPage with undefined while loading", () => {
    mocks.query = { data: undefined, isPending: true, error: null, isFetching: true };
    render(<RequestsView />);
    expect(mocks.clampPage.mock.calls.at(-1)![0]).toBeUndefined();
  });
});

describe("RequestsView table", () => {
  it("has the five columns, the last one labelled for screen readers", () => {
    loaded([request()]);
    render(<RequestsView />);
    const header = within(screen.getByRole("table")).getAllByRole("columnheader");
    expect(header.map((h) => h.textContent)).toEqual(["Candidate", "Move and reason", "Asked by", "Status", "Actions"]);
  });
});

describe("RequestsView drop day (T-2513)", () => {
  it("shows the day on a drop request and none on another move", () => {
    loaded([request({ toStage: "DROPPED", fromStage: "JOINED", droppedOn: "2026-11-29" })]);
    render(<RequestsView />);
    expect(screen.getAllByText("Drop day 29 Nov 2026").length).toBeGreaterThan(0);
    cleanup();
    loaded([request()]);
    render(<RequestsView />);
    expect(screen.queryByText(/Drop day/)).toBeNull();
  });
});
