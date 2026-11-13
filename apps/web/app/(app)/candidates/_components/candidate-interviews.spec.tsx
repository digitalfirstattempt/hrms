// @vitest-environment jsdom
import { INTERVIEW_STATUS_LABEL } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateInterviews } from "./candidate-interviews";

const queries = vi.hoisted(() => ({ useCandidateInterviews: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

const interview = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  round: 2,
  scheduledAt: "2026-11-08T10:30:00.000Z",
  status: "SCHEDULED",
  interviewerName: null,
  location: null,
  notes: null,
  submission: { requirement: { id: "r1", code: 9, title: "Field sales", client: { id: "c", name: "Deepa Traders" } } },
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
});
afterEach(cleanup);

describe("CandidateInterviews", () => {
  it("shows the API's sentence when the interviews cannot load", () => {
    queries.useCandidateInterviews.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(404, ["Candidate not found."]) });
    render(<CandidateInterviews candidateId="c1" />);
    expect(screen.getByText("Candidate not found.")).toBeTruthy();
  });

  it("shows a placeholder while loading", () => {
    queries.useCandidateInterviews.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = render(<CandidateInterviews candidateId="c1" />);
    expect(container.querySelector("[data-slot=skeleton]")).toBeTruthy();
  });

  it("says there are no interviews yet", () => {
    queries.useCandidateInterviews.mockReturnValue(page([]));
    render(<CandidateInterviews candidateId="c1" />);
    expect(screen.getByText("No interviews yet.")).toBeTruthy();
  });

  it("lists a round with its requirement and status, and no pager for one page", () => {
    queries.useCandidateInterviews.mockReturnValue(page([interview()]));
    const { container } = render(<CandidateInterviews candidateId="c1" />);
    expect(screen.getByText("REQ-0009")).toBeTruthy();
    expect(screen.getByText(/Field sales · Deepa Traders/)).toBeTruthy();
    expect(screen.getByText(INTERVIEW_STATUS_LABEL.SCHEDULED)).toBeTruthy();
    expect(container.textContent).toContain("Round 2");
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });

  it("shows interviewer, location and notes when they are there", () => {
    queries.useCandidateInterviews.mockReturnValue(
      page([
        interview({ status: "COMPLETED", interviewerName: "Deepa Panel", location: "Pune office", notes: "Strong on pricing." }),
        interview({ id: "i2", location: "Video call" }),
      ]),
    );
    render(<CandidateInterviews candidateId="c1" />);
    expect(screen.getByText("Deepa Panel · Pune office")).toBeTruthy();
    expect(screen.getByText("Video call")).toBeTruthy();
    expect(screen.getByText("Strong on pricing.")).toBeTruthy();
    expect(screen.getByText(INTERVIEW_STATUS_LABEL.COMPLETED)).toBeTruthy();
  });

  it("pages through a long list", async () => {
    const user = userEvent.setup();
    queries.useCandidateInterviews.mockReturnValue(page([interview()], { total: 30 }));
    render(<CandidateInterviews candidateId="c1" />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useCandidateInterviews).toHaveBeenLastCalledWith("c1", 2);
  });
});
