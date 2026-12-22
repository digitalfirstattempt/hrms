// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateSubmissions } from "./candidate-submissions";

const queries = vi.hoisted(() => ({ useCandidateSubmissions: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

type Submission = components["schemas"]["SubmissionResponse"];
const submission = (id: string, over: Partial<Submission> = {}) =>
  ({
    id,
    stage: "INTERVIEW_SCHEDULED",
    requirement: { id: `req-${id}`, title: `Job ${id}`, client: { id: "cli-1", name: "Acme" } },
    status: null,
    postInterviewStatus: null,
    postInterviewNote: null,
    ...over,
  }) as Submission;

function setup(items: Submission[], total = items.length) {
  queries.useCandidateSubmissions.mockImplementation((_id: string, page: number) => ({ data: { items, total, page, pageSize: 5 }, error: null }));
  return render(<CandidateSubmissions candidateId="c1" />);
}

beforeEach(() => {
  installDomPolyfills();
  queries.useCandidateSubmissions.mockReset();
});
afterEach(cleanup);

describe("Candidate submissions", () => {
  it("shows each submission's own outcome and reason, and none where there is none (T-2504)", () => {
    setup([
      submission("a", { postInterviewStatus: "SHORTLISTED", postInterviewNote: "Good with customers." }),
      submission("b", { postInterviewStatus: "REJECTED" }),
      submission("c"),
    ]);
    const [a, b, c] = screen.getAllByRole("listitem");
    expect(within(a!).getByText("Shortlisted")).toBeTruthy();
    expect(within(a!).getByText("Good with customers.")).toBeTruthy();
    expect(within(b!).getByText("Rejected")).toBeTruthy();
    expect(within(b!).queryByText("Good with customers.")).toBeNull();
    expect(within(c!).getByText("Job c")).toBeTruthy();
    expect(within(c!).queryByText("After interview")).toBeNull();
  });

  it("shows the status beside the stage, as the board does, and nothing where there is none (T-2508)", () => {
    setup([submission("a", { stage: "DROPPED", status: "NO_SHOW" }), submission("b", { stage: "SCREENING", status: null })]);
    const [a, b] = screen.getAllByRole("listitem");
    expect(within(a!).getByText("DROPPED")).toBeTruthy();
    expect(within(a!).getByText("Not attended")).toBeTruthy();
    expect(within(b!).queryByText("Not attended")).toBeNull();
  });

  it("hides a Rejected outcome once the candidate was selected or joined after all (T-2507)", () => {
    setup([
      submission("a", { stage: "SELECTED", postInterviewStatus: "REJECTED" }),
      submission("b", { stage: "JOINED", postInterviewStatus: "HR_SELECT" }),
    ]);
    const [a, b] = screen.getAllByRole("listitem");
    expect(within(a!).queryByText("After interview")).toBeNull();
    expect(within(b!).getByText("After interview")).toBeTruthy();
  });

  it("links to the board and shows no pager for a single full page", () => {
    setup(["a", "b", "c", "d", "e"].map((id) => submission(id)));
    expect(screen.getByRole("link", { name: "View on the board" }).getAttribute("href")).toBe("/candidates/pipeline?candidate=c1");
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });

  it("pages past the first five", async () => {
    setup(["a", "b", "c", "d", "e"].map((id) => submission(id)), 6);
    expect(queries.useCandidateSubmissions).toHaveBeenLastCalledWith("c1", 1);
    expect(screen.getByText("Showing 1–5 of 6")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(queries.useCandidateSubmissions).toHaveBeenLastCalledWith("c1", 2);
  });

  it("says so when the candidate was never put forward", () => {
    setup([]);
    expect(screen.getByText("Not put forward for any requirement yet.")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows the error, and no rows while loading", () => {
    queries.useCandidateSubmissions.mockReturnValue({ data: undefined, error: new Error("x") });
    const { rerender } = render(<CandidateSubmissions candidateId="c1" />);
    expect(screen.getByRole("alert")).toBeTruthy();
    queries.useCandidateSubmissions.mockReturnValue({ data: undefined, error: null });
    rerender(<CandidateSubmissions candidateId="c1" />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("listitem")).toBeNull();
  });
});
