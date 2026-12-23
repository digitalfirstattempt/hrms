// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({ submission: {} as Record<string, unknown> }));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("./client-answers-dialog", () => ({ ClientAnswersDialog: () => null }));
vi.mock("./offer-letter-section", () => ({ OfferLetterSection: () => null }));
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
}));

import { SubmissionSheet } from "./submission-sheet";

const submission = (canMove: boolean) => ({
  id: "s1",
  stage: "INTERESTED",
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
});

const show = (canMove: boolean) => {
  mocks.submission = submission(canMove);
  render(<SubmissionSheet submissionId="s1" onOpenChange={vi.fn()} onMove={vi.fn()} />);
};
const ACTIONS = [/Move stage/, /Fill client form/, /Edit remark/];

beforeEach(installDomPolyfills);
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
