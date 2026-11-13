// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { STAGES, STAGE_LABEL } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateHistory } from "./candidate-history";

const queries = vi.hoisted(() => ({ useCandidateHistory: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const pipeline = vi.hoisted(() => ({ useStageName: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/pipeline-config", () => pipeline);

const item = (over: Record<string, unknown> = {}) => ({
  id: "h1",
  fromStage: STAGES[0],
  toStage: STAGES[1],
  note: null,
  createdAt: "2026-11-06T10:00:00.000Z",
  changedBy: { id: "u2", name: "Deepa Recruiter" },
  approvedRequest: null,
  requirement: { id: "r1", code: 4, title: "Sales executive", client: { id: "cl", name: "Deepa Traders" } },
  ...over,
});

const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 10, ...over },
  error: null,
  isPending: false,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  session.useCurrentUser.mockReturnValue({ id: "me", role: "RECRUITER" });
  pipeline.useStageName.mockReturnValue((stage: keyof typeof STAGE_LABEL) => STAGE_LABEL[stage]);
});
afterEach(cleanup);

describe("CandidateHistory", () => {
  it("shows the API's sentence when the history cannot load", () => {
    queries.useCandidateHistory.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["You cannot see this candidate."]) });
    render(<CandidateHistory candidateId="c1" />);
    expect(screen.getByText("You cannot see this candidate.")).toBeTruthy();
  });

  it("shows a placeholder while loading", () => {
    queries.useCandidateHistory.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = render(<CandidateHistory candidateId="c1" />);
    expect(container.querySelector("[data-slot=skeleton]")).toBeTruthy();
  });

  it("says there are no stage moves yet", () => {
    queries.useCandidateHistory.mockReturnValue(page([]));
    render(<CandidateHistory candidateId="c1" />);
    expect(screen.getByText("No stage moves yet.")).toBeTruthy();
  });

  it("lists a move from one stage to another with who made it, and no pager for one page", () => {
    queries.useCandidateHistory.mockReturnValue(page([item({ note: "Phone screen done." })]));
    render(<CandidateHistory candidateId="c1" />);
    expect(screen.getByText("REQ-0004")).toBeTruthy();
    expect(screen.getByText(/Sales executive · Deepa Traders/)).toBeTruthy();
    expect(screen.getByText(STAGE_LABEL[STAGES[0]])).toBeTruthy();
    expect(screen.getByText(STAGE_LABEL[STAGES[1]])).toBeTruthy();
    expect(screen.getByText("Phone screen done.")).toBeTruthy();
    expect(screen.getByText(/^Deepa Recruiter · /)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });

  it("says Put forward at when there is no earlier stage, and calls your own move You", () => {
    queries.useCandidateHistory.mockReturnValue(page([item({ fromStage: null, changedBy: { id: "me", name: "Deepa Me" } })]));
    render(<CandidateHistory candidateId="c1" />);
    expect(screen.getByText("Put forward at")).toBeTruthy();
    expect(screen.getByText(/^You · /)).toBeTruthy();
  });

  it("marks a move an approved request made, naming who asked", () => {
    queries.useCandidateHistory.mockReturnValue(
      page([item({ approvedRequest: { requestedAt: "2026-11-05T09:00:00.000Z", requestedBy: { id: "u3", name: "Deepa Asker" } } })]),
    );
    render(<CandidateHistory candidateId="c1" />);
    expect(screen.getByText("Approved request")).toBeTruthy();
    expect(screen.getByText(/Asked by Deepa Asker,/)).toBeTruthy();
  });

  it("says you when you asked for the approved move", () => {
    queries.useCandidateHistory.mockReturnValue(
      page([item({ approvedRequest: { requestedAt: "2026-11-05T09:00:00.000Z", requestedBy: { id: "me", name: "Deepa Me" } } })]),
    );
    render(<CandidateHistory candidateId="c1" />);
    expect(screen.getByText(/Asked by you,/)).toBeTruthy();
  });

  it("pages through a long history", async () => {
    const user = userEvent.setup();
    queries.useCandidateHistory.mockReturnValue(page([item()], { total: 25 }));
    render(<CandidateHistory candidateId="c1" />);
    expect(queries.useCandidateHistory).toHaveBeenLastCalledWith("c1", 1);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useCandidateHistory).toHaveBeenLastCalledWith("c1", 2);
  });
});
