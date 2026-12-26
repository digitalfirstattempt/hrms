// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  submission: {} as Record<string, unknown>,
  letters: [] as Record<string, unknown>[],
  role: "RECRUITER",
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("./client-answers-dialog", () => ({ ClientAnswersDialog: ({ submission }: { submission: unknown }) => <span data-testid="form">{submission ? "open" : "closed"}</span> }));
vi.mock("./edit-remark-dialog", () => ({ EditRemarkDialog: () => null }));
vi.mock("./queries", () => ({
  useSubmission: () => ({ data: mocks.submission, error: null }),
  useStageChanges: () => ({
    data: {
      items: [
        {
          id: "h1",
          fromStage: null,
          toStage: "INTERESTED",
          fromStatus: null,
          toStatus: null,
          fromCustomStage: null,
          toCustomStage: null,
          note: "Called today.",
          editCount: 0,
          changedBy: { id: "u2", name: "Deepa" },
          createdAt: "2026-12-10T05:00:00Z",
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    },
    error: null,
    isPending: false,
  }),
  useEarlierAttempts: () => ({ data: undefined, error: null }),
  useStageRemarkEdits: () => ({ data: undefined, error: null }),
  OFFER_EMAILS_SHOWN: 20,
  useOfferLetters: () => ({ data: { items: mocks.letters, total: mocks.letters.length, page: 1, pageSize: 20 }, error: null, isPending: false }),
  useOfferLetterEmails: () => ({ data: { items: [], total: 0 }, error: null, isPending: false }),
  useCreateOfferLetter: () => ({ mutate: vi.fn(), error: null, isPending: false }),
  useDownloadOfferLetter: () => ({ mutate: vi.fn(), isPending: false }),
  useEmailOfferLetter: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { SubmissionSheet } from "./submission-sheet";

const submission = (canMove: boolean, stage: string) => ({
  id: "s1",
  stage,
  status: null,
  customStage: null,
  rejectionReason: null,
  pendingRequest: null,
  canMove,
  joiningDate: null,
  stageSince: "2026-12-10T05:00:00Z",
  createdAt: "2026-12-10T05:00:00Z",
  owner: { id: "u2", name: "Deepa" },
  candidate: { id: "c", code: 7, name: "Deepa Rao", currentCompany: null },
  requirement: { id: "q", code: 3, title: "Cook", client: { id: "cl", name: "Deepa Foods" } },
  clientFields: [{ id: "f1", label: "DOB", type: "TEXT", options: [], required: true, position: 0 }],
  clientFieldAnswers: [],
  missingCandidateDetails: [],
});

const show = (canMove: boolean, stage = "INTERESTED") => {
  mocks.submission = submission(canMove, stage);
  render(<SubmissionSheet submissionId="s1" onOpenChange={vi.fn()} onMove={vi.fn()} />);
};
const ACTIONS = [/Move stage/, /Fill client form/, /Edit remark/];

const letter = {
  id: "l1",
  submissionId: "s1",
  version: 1,
  designation: "Cook",
  joiningDate: "2026-12-28",
  annualCtcPaise: 60000000,
  body: "Dear Deepa",
  renderedBody: "Dear Deepa Rao",
  candidateName: "Deepa Rao",
  createdBy: { id: "u2", name: "Deepa" },
  createdAt: "2026-12-10T05:00:00Z",
};
const button = (name: string) => screen.queryByRole("button", { name });

beforeEach(() => {
  installDomPolyfills();
  mocks.letters = [];
  mocks.role = "RECRUITER";
});
afterEach(cleanup);

describe("SubmissionSheet write actions (T-2513)", () => {
  it("offers Move, Fill client form and Edit remark on a row the caller may move", () => {
    show(true);
    for (const name of ACTIONS) expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("hides them on a row the caller may only read, and still shows the history", () => {
    show(false);
    for (const name of ACTIONS) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByText("Called today.")).toBeTruthy();
  });
});

describe("SubmissionSheet offer letter (T-2513)", () => {
  it("prepares the first letter at Selected on a row the caller may move", () => {
    show(true, "SELECTED");
    fireEvent.click(screen.getByRole("button", { name: "Prepare offer letter" }));
    expect(screen.getByRole("form", { name: "Offer letter" })).toBeTruthy();
  });

  it("does not offer to prepare one on a row the caller may only read", () => {
    show(false, "SELECTED");
    expect(button("Prepare offer letter")).toBeNull();
    expect(screen.getByText("No offer letter yet.")).toBeTruthy();
  });

  it("edits and mails a saved letter on a row the caller may move", () => {
    mocks.letters = [letter];
    show(true, "SELECTED");
    expect(button("Edit letter")).toBeTruthy();
    expect(button("Email to candidate")).toBeTruthy();
  });

  it.each(["TL", "RECRUITER"])("lets a %s only read a saved letter on a read-only row", (role) => {
    mocks.role = role;
    mocks.letters = [letter];
    show(false, "SELECTED");
    expect(button("Edit letter")).toBeNull();
    expect(button("Email to candidate")).toBeNull();
    for (const name of ["Preview", "Download PDF", "Emails sent"]) expect(button(name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.getByText("Dear Deepa Rao")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Emails sent" }));
    expect(screen.getByText("Not emailed yet.")).toBeTruthy();
  });

  it("says when a letter can be prepared before Selected, only to someone who may prepare it", () => {
    show(true);
    expect(button("Prepare offer letter")).toBeNull();
    expect(screen.getByText(/can be prepared when the candidate is at SELECTED/)).toBeTruthy();
    cleanup();
    show(false);
    expect(screen.getByText("No offer letter yet.")).toBeTruthy();
  });

  it("closes an open letter form when the row becomes read-only", () => {
    mocks.submission = submission(true, "SELECTED");
    const sheet = () => <SubmissionSheet submissionId="s1" onOpenChange={vi.fn()} onMove={vi.fn()} />;
    const { rerender } = render(sheet());
    fireEvent.click(screen.getByRole("button", { name: "Prepare offer letter" }));
    mocks.submission = submission(false, "SELECTED");
    rerender(sheet());
    expect(screen.queryByRole("form", { name: "Offer letter" })).toBeNull();
  });

  it("has no offer letter section for Accounts", () => {
    mocks.role = "ACCOUNTS";
    show(false, "SELECTED");
    expect(screen.queryByRole("heading", { name: "Offer letter" })).toBeNull();
  });
});

describe("SubmissionSheet outside the board (T-2510)", () => {
  it("hands the submission to onMove on the board", () => {
    const onMove = vi.fn();
    mocks.submission = submission(true, "INTERESTED");
    render(<SubmissionSheet submissionId="s1" onOpenChange={vi.fn()} onMove={onMove} />);
    fireEvent.click(screen.getByRole("button", { name: "Move stage" }));
    expect(onMove).toHaveBeenCalledWith(mocks.submission);
  });

  it("without onMove has no Move stage and still opens the client form", () => {
    mocks.submission = submission(true, "INTERESTED");
    render(<SubmissionSheet submissionId="s1" onOpenChange={vi.fn()} />);
    expect(button("Move stage")).toBeNull();
    expect(screen.getByTestId("form").textContent).toBe("closed");
    fireEvent.click(screen.getByRole("button", { name: "Fill client form" }));
    expect(screen.getByTestId("form").textContent).toBe("open");
  });

  it("shows nothing while no submission is chosen", () => {
    render(<SubmissionSheet submissionId={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
