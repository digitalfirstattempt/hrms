// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SubmissionSheet } from "./submission-sheet";

const SUBMISSION = {
  id: "s1",
  stage: "INTERESTED",
  status: null,
  customStage: null,
  stageSince: "2026-12-01T06:30:00.000Z",
  createdAt: "2026-12-01T06:30:00.000Z",
  candidate: { id: "c1", code: 1, name: "Deepa", currentCompany: null },
  requirement: { id: "r1", code: 2, title: "Cook", client: { id: "cl1", name: "Deepa Foods" } },
  owner: { id: "u1", name: "Deepa Recruiter" },
  rejectionReason: null,
  pendingRequest: null,
  clientFields: [{ id: "f1", label: "Shift", type: "TEXT", options: [], required: true }],
  clientFieldAnswers: [],
};
const EMPTY = { data: { items: [], total: 0, page: 1, pageSize: 20 }, isPending: false, error: null };

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
vi.mock("./offer-letter-section", () => ({ OfferLetterSection: () => null }));
vi.mock("./edit-remark-dialog", () => ({ EditRemarkDialog: () => null }));
vi.mock("./client-answers-dialog", () => ({ ClientAnswersDialog: ({ submission }: { submission: unknown }) => <span data-testid="form">{submission ? "open" : "closed"}</span> }));
vi.mock("./queries", () => ({
  useSubmission: () => ({ data: SUBMISSION, error: null }),
  useStageChanges: () => EMPTY,
  useEarlierAttempts: () => EMPTY,
  useStageRemarkEdits: () => EMPTY,
}));

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("SubmissionSheet", () => {
  it("offers Move stage on the board", async () => {
    const onMove = vi.fn();
    render(<SubmissionSheet submissionId="s1" onOpenChange={vi.fn()} onMove={onMove} />);
    await userEvent.click(screen.getByRole("button", { name: "Move stage" }));
    expect(onMove).toHaveBeenCalledWith(SUBMISSION);
  });

  it("without onMove has no Move stage and still opens the client form (T-2510)", async () => {
    render(<SubmissionSheet submissionId="s1" onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Move stage" })).toBeNull();
    expect(screen.getByTestId("form").textContent).toBe("closed");
    await userEvent.click(screen.getByRole("button", { name: "Fill client form" }));
    expect(screen.getByTestId("form").textContent).toBe("open");
  });

  it("shows nothing while no submission is chosen", () => {
    render(<SubmissionSheet submissionId={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
