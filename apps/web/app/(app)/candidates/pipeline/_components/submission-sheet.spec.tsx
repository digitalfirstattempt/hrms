// @vitest-environment jsdom
import { STAGES, STAGE_LABEL } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SubmissionSheet } from "./submission-sheet";

const queries = vi.hoisted(() => ({ useSubmission: vi.fn(), useStageChanges: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const config = vi.hoisted(() => ({ useStageName: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/pipeline-config", () => config);
vi.mock("./offer-letter-section", () => ({ OfferLetterSection: ({ submission }: { submission: { id: string } }) => <p>{`offer letters of ${submission.id}`}</p> }));

const sub = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  stage: STAGES[2],
  stageSince: "2026-11-01T10:00:00.000Z",
  createdAt: "2026-10-20T10:00:00.000Z",
  owner: { id: "o1", name: "Deepa Owner" },
  candidate: { id: "c1", name: "Deepa", code: 9, currentCompany: "Deepa Textiles" },
  requirement: { id: "q1", title: "Backend engineer", code: 4, client: { name: "Deepa Clients" } },
  rejectionReason: null,
  pendingRequest: null,
  ...over,
});

const change = (over: Record<string, unknown> = {}) => ({
  id: "ch1",
  fromStage: STAGES[1],
  toStage: STAGES[2],
  note: null,
  changedBy: { id: "u1", name: "Deepa Recruiter" },
  createdAt: "2026-11-01T10:00:00.000Z",
  ...over,
});

type Opts = { role?: string; sub?: unknown; subError?: unknown; changes?: unknown; changesError?: unknown; changesPending?: boolean };

function setup(opts: Opts = {}, id: string | null = "s1") {
  session.useCurrentUser.mockReturnValue({ id: "me", role: opts.role ?? "MANAGER" });
  queries.useSubmission.mockReturnValue({ data: "sub" in opts ? opts.sub : sub(), error: opts.subError ?? null });
  queries.useStageChanges.mockReturnValue({
    data: "changes" in opts ? opts.changes : { items: [change()], total: 1, page: 1, pageSize: 25 },
    error: opts.changesError ?? null,
    isPending: opts.changesPending ?? false,
  });
  const onOpenChange = vi.fn();
  const onMove = vi.fn();
  render(<SubmissionSheet submissionId={id} onOpenChange={onOpenChange} onMove={onMove} />);
  return { user: userEvent.setup(), onOpenChange, onMove };
}

beforeEach(() => {
  installDomPolyfills();
  queries.useSubmission.mockReset();
  queries.useStageChanges.mockReset();
  config.useStageName.mockReturnValue((s: keyof typeof STAGE_LABEL) => STAGE_LABEL[s]);
});
afterEach(cleanup);

describe("SubmissionSheet", () => {
  it("stays closed without an id", () => {
    setup({}, null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a loading state until the submission arrives", () => {
    setup({ sub: undefined });
    expect(screen.getByRole("heading", { name: "Loading candidate" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Move stage/ })).toBeNull();
  });

  it("shows the API's sentence when the submission cannot load", () => {
    setup({ subError: new ApiError(500, ["Could not load the candidate."]) });
    expect(screen.getByRole("heading", { name: "Candidate" })).toBeTruthy();
    expect(screen.getByText("Could not load the candidate.")).toBeTruthy();
  });

  it("shows No access for a 403", () => {
    setup({ subError: new ApiError(403, ["Forbidden"]) });
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("prints the candidate, stage, requirement, client, company and owner", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Deepa" })).toBeTruthy();
    expect(screen.getByText("CAND-0009")).toBeTruthy();
    expect(screen.getByText(STAGE_LABEL[STAGES[2]])).toBeTruthy();
    expect(screen.getByText("Backend engineer · Deepa Clients")).toBeTruthy();
    expect(screen.getByText("Deepa Textiles")).toBeTruthy();
    expect(screen.getByText("Deepa Owner")).toBeTruthy();
    expect(screen.getByText("REQ-0004")).toBeTruthy();
    expect(screen.queryByText("Dropped because")).toBeNull();
    expect(screen.queryByText("Pending approval")).toBeNull();
  });

  it("shows a dash when the candidate has no current company", () => {
    setup({ sub: sub({ candidate: { id: "c1", name: "Deepa", code: 9, currentCompany: null } }) });
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("says why a candidate was dropped", () => {
    setup({ sub: sub({ rejectionReason: { id: "rr1", label: "Salary too high" } }) });
    expect(screen.getByText("Dropped because")).toBeTruthy();
    expect(screen.getByText("Salary too high")).toBeTruthy();
  });

  it("hands the submission to Move stage", async () => {
    const { user, onMove } = setup();
    await user.click(screen.getByRole("button", { name: /Move stage/ }));
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }));
  });

  it("shows a waiting request with who asked, the target stage and a link to the requests", () => {
    setup({ sub: sub({ pendingRequest: { toStage: "SELECTED", createdAt: "2026-11-05T10:00:00.000Z", requestedBy: { id: "u1", name: "Deepa Recruiter" } } }) });
    expect(screen.getByText("Pending approval")).toBeTruthy();
    expect(screen.getByText(/Deepa Recruiter asked on .* to move this candidate to\s+Selected\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open requests" }).getAttribute("href")).toBe("/candidates/requests");
  });
});

describe("SubmissionSheet offer letter section", () => {
  it.each(["BOSS", "MANAGER", "TL", "RECRUITER"])("is shown to %s", (role) => {
    setup({ role });
    expect(screen.getByText("offer letters of s1")).toBeTruthy();
  });

  it("is hidden from Accounts", () => {
    setup({ role: "ACCOUNTS" });
    expect(screen.queryByText("offer letters of s1")).toBeNull();
  });
});

describe("SubmissionSheet stage history", () => {
  it("lists a move with who, when and its note", () => {
    setup({ changes: { items: [change({ note: "Cleared round one" })], total: 1, page: 1, pageSize: 25 } });
    expect(screen.getByText(`${STAGE_LABEL[STAGES[1]]} → ${STAGE_LABEL[STAGES[2]]}`)).toBeTruthy();
    expect(screen.getByText(/Deepa Recruiter · /)).toBeTruthy();
    expect(screen.getByText("Cleared round one")).toBeTruthy();
  });

  it("words the first entry as put forward", () => {
    setup({ changes: { items: [change({ fromStage: null, toStage: STAGES[0] })], total: 1, page: 1, pageSize: 25 } });
    expect(screen.getByText(`Put forward at ${STAGE_LABEL[STAGES[0]]}`)).toBeTruthy();
  });

  it("shows a skeleton while loading", () => {
    setup({ changes: undefined, changesPending: true });
    expect(screen.getByRole("heading", { name: "Stage history" })).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows the API's sentence when the history cannot load", () => {
    setup({ changes: undefined, changesError: new ApiError(500, ["History is unavailable."]) });
    expect(screen.getByText("History is unavailable.")).toBeTruthy();
  });

  it("has no pager for one page", () => {
    setup();
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });

  it("pages through a long history and asks the API for that page", async () => {
    const { user } = setup({ changes: { items: [change()], total: 60, page: 1, pageSize: 25 } });
    expect(queries.useStageChanges).toHaveBeenLastCalledWith("s1", 1);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useStageChanges).toHaveBeenLastCalledWith("s1", 2);
  });
});
