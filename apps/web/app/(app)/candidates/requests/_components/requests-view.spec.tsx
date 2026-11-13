// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE, STAGE_LABEL, STAGE_REQUEST_STATUS_LABEL } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RequestsView } from "./requests-view";

const queries = vi.hoisted(() => ({ useStageRequests: vi.fn(), useChangeStageRequest: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const nav = vi.hoisted(() => ({ replace: vi.fn(), params: new URLSearchParams() }));
const config = vi.hoisted(() => ({ useStageName: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/pipeline-config", () => config);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/candidates/requests",
  useSearchParams: () => nav.params,
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  status: "PENDING",
  fromStage: "SCREENING",
  toStage: "SELECTED",
  note: "Cleared the round",
  requestedBy: { id: "u1", name: "Deepa Recruiter" },
  requestedAt: "2026-11-06T10:00:00.000Z",
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  canDecide: false,
  canCancel: false,
  submission: {
    candidate: { id: "c1", name: "Deepa", code: 7 },
    requirement: { id: "q1", title: "Backend engineer", code: 3, client: { name: "Deepa Textiles" } },
  },
  ...over,
});

const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: DEFAULT_PAGE_SIZE, ...over });

function setup(role: string, state: { data?: unknown; error?: unknown; isPending?: boolean } = {}, search = "") {
  nav.params = new URLSearchParams(search);
  session.useCurrentUser.mockReturnValue({ id: "me", role });
  queries.useStageRequests.mockReturnValue({ data: state.data, error: state.error ?? null, isPending: state.isPending ?? false, isFetching: false });
  render(<RequestsView />);
  return userEvent.setup();
}

const lastQuery = () => queries.useStageRequests.mock.calls.at(-1)?.[0];

beforeEach(() => {
  installDomPolyfills();
  nav.replace.mockReset();
  queries.useStageRequests.mockReset();
  queries.useChangeStageRequest.mockReturnValue({ mutate: vi.fn(), isPending: false, isError: false });
  config.useStageName.mockReturnValue((s: keyof typeof STAGE_LABEL) => STAGE_LABEL[s]);
});
afterEach(cleanup);

describe("Stage requests access", () => {
  it("tells a role without Candidates it has no access and asks the API for nothing", () => {
    setup("ACCOUNTS");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(queries.useStageRequests).not.toHaveBeenCalled();
  });
});

describe("Stage requests as an approver", () => {
  it.each(["TL", "MANAGER", "BOSS"])("%s starts on 'To approve' and asks for requests to decide", (role) => {
    setup(role, { data: page([row()]) });
    expect(screen.getByRole("tab", { name: "To approve", selected: true })).toBeTruthy();
    expect(lastQuery()).toEqual({ toDecide: true, q: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.queryByLabelText("Filter by status")).toBeNull();
  });

  it("switches to All requests through the URL and resets status and page", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "page=3&status=APPROVED");
    await user.click(screen.getByRole("tab", { name: "All requests" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/requests?view=all", { scroll: false });
  });

  it("goes back to To approve by dropping the view key", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "view=all");
    expect(lastQuery()).toEqual({ status: undefined, q: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
    await user.click(screen.getByRole("tab", { name: "To approve" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/requests", { scroll: false });
  });

  it("filters by a status only in All requests and sends it in the query", () => {
    setup("MANAGER", { data: page([row()]) }, "view=all&status=APPROVED&q=deepa&page=2");
    expect(lastQuery()).toEqual({ status: "APPROVED", q: "deepa", page: 2, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.getByLabelText("Filter by status").textContent).toContain(STAGE_REQUEST_STATUS_LABEL.APPROVED);
  });

  it("ignores a status the app does not know", () => {
    setup("MANAGER", { data: page([row()]) }, "view=all&status=BOGUS");
    expect(lastQuery().status).toBeUndefined();
  });

  it("picks a status and clears the page", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "view=all&page=2");
    await user.click(screen.getByLabelText("Filter by status"));
    await user.click(screen.getByRole("option", { name: STAGE_REQUEST_STATUS_LABEL.REJECTED }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/requests?view=all&status=REJECTED", { scroll: false });
  });

  it("goes back to all statuses", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "view=all&status=REJECTED");
    await user.click(screen.getByLabelText("Filter by status"));
    await user.click(screen.getByRole("option", { name: "All statuses" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/requests?view=all", { scroll: false });
  });

  it("searches and resets the page", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "page=2");
    await user.type(screen.getByLabelText("Search requests"), " Deepa {Enter}");
    expect(nav.replace).toHaveBeenCalledWith("/candidates/requests?q=Deepa", { scroll: false });
  });
});

describe("Stage requests as a Recruiter", () => {
  it("sees only their own list: no tabs, a status filter, and no toDecide", () => {
    setup("RECRUITER", { data: page([row()]) }, "view=decide");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByLabelText("Filter by status")).toBeTruthy();
    expect(lastQuery()).toEqual({ status: undefined, q: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("explains how to ask when there are none", () => {
    setup("RECRUITER", { data: page([]) });
    expect(screen.getByText("No requests yet")).toBeTruthy();
    expect(screen.getByText(/use Move stage to ask for Selected, Joined or Dropped/)).toBeTruthy();
  });
});

describe("Stage requests list states", () => {
  it("shows a skeleton while loading, with no rows", () => {
    setup("MANAGER", { isPending: true });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Nothing to approve")).toBeNull();
  });

  it("shows the API's sentence when the read fails", () => {
    setup("MANAGER", { error: new ApiError(500, ["The list is unavailable."]) });
    expect(screen.getByText("The list is unavailable.")).toBeTruthy();
  });

  it("shows No access for a 403 read", () => {
    setup("MANAGER", { error: new ApiError(403, ["Forbidden"]) });
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("says nothing waits for the approver", () => {
    setup("TL", { data: page([]) });
    expect(screen.getByText("Nothing to approve")).toBeTruthy();
    expect(screen.getByText("Requests from the Recruiters who report to you show up here.")).toBeTruthy();
  });

  it("says nothing matches in All requests for a lead", () => {
    setup("TL", { data: page([]) }, "view=all");
    expect(screen.getByText("No requests yet")).toBeTruthy();
    expect(screen.getByText("Nothing matches. Requests from your team show up here.")).toBeTruthy();
  });

  it("sends a page past the end back to the last page", () => {
    setup("MANAGER", { data: page([], { page: 4, total: DEFAULT_PAGE_SIZE + 1 }) });
    expect(nav.replace).toHaveBeenCalledWith("/candidates/requests?page=2", { scroll: false });
  });

  it("moves to the next page through the pager", async () => {
    const user = setup("MANAGER", { data: page([row()], { total: DEFAULT_PAGE_SIZE * 2 }) });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/requests?page=2", { scroll: false });
  });

  it("goes back to page 1 without a page key", async () => {
    const user = setup("MANAGER", { data: page([row()], { page: 2, total: DEFAULT_PAGE_SIZE * 2 }) }, "page=2");
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/requests", { scroll: false });
  });
});

describe("Stage request rows", () => {
  it("prints the candidate, requirement, client, move, note, asker and status", () => {
    setup("MANAGER", { data: page([row()]) });
    const table = screen.getByRole("table");
    expect(within(table).getByText("CAND-0007")).toBeTruthy();
    expect(within(table).getByText(/Backend engineer/)).toBeTruthy();
    expect(within(table).getByText(/Deepa Textiles/)).toBeTruthy();
    expect(within(table).getAllByText("Screening → Selected").length).toBeGreaterThan(0);
    expect(within(table).getAllByText("“Cleared the round”").length).toBeGreaterThan(0);
    expect(within(table).getAllByText("Deepa Recruiter").length).toBeGreaterThan(0);
    expect(within(table).getAllByText("Pending").length).toBeGreaterThan(0);
  });

  it("leaves out the note when there is none", () => {
    setup("MANAGER", { data: page([row({ note: null })]) });
    expect(screen.queryByText(/Cleared the round/)).toBeNull();
  });

  it("shows who decided, when, and their note", () => {
    setup("MANAGER", {
      data: page([row({ status: "REJECTED", decidedBy: { id: "u2", name: "Deepa Lead" }, decidedAt: "2026-11-07T10:00:00.000Z", decisionNote: "Needs more time" })]),
    });
    expect(screen.getAllByText(/Deepa Lead ·/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("“Needs more time”").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Rejected").length).toBeGreaterThan(0);
  });

  it("lets an out-of-date decision note wrap instead of truncating", () => {
    setup("MANAGER", { data: page([row({ status: "OUT_OF_DATE", decisionNote: "The candidate moved on." })]) });
    const note = screen.getAllByText("“The candidate moved on.”")[0];
    expect(note?.className).toContain("whitespace-normal");
  });

  it("shows no buttons when the API allows nothing", () => {
    setup("MANAGER", { data: page([row()]) });
    expect(screen.queryByRole("button", { name: /Approve request/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel request/ })).toBeNull();
  });
});

describe("Deciding a request", () => {
  it("opens the approve dialog from a row the API says can be decided", async () => {
    const user = setup("MANAGER", { data: page([row({ canDecide: true })]) });
    await user.click(screen.getByRole("button", { name: "Approve request for Deepa" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Approve Deepa" })).toBeTruthy();
  });

  it("opens the reject dialog", async () => {
    const user = setup("MANAGER", { data: page([row({ canDecide: true })]) });
    await user.click(screen.getByRole("button", { name: "Reject request for Deepa" }));
    expect(screen.getByRole("heading", { name: "Reject Deepa" })).toBeTruthy();
  });

  it("opens the cancel dialog for a Recruiter's own request and closes it again", async () => {
    const user = setup("RECRUITER", { data: page([row({ canCancel: true })]) });
    await user.click(screen.getByRole("button", { name: "Cancel request for Deepa" }));
    expect(screen.getByRole("heading", { name: "Cancel Deepa" })).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
