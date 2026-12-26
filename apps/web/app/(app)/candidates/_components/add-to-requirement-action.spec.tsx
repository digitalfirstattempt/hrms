// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AddToRequirementAction } from "./add-to-requirement-action";

const mocks = vi.hoisted(() => ({
  role: "RECRUITER" as string,
  outcome: "INTERESTED" as string | null | undefined,
  duplicateCheck: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("../pipeline/_components/queries", () => ({
  useDuplicateCheck: (candidateId: string | null, requirementId: string | null) => {
    mocks.duplicateCheck(candidateId, requirementId);
    return { data: candidateId && mocks.outcome !== undefined ? { lastContactOutcome: mocks.outcome, needsInterested: true } : undefined };
  },
}));
// The sheet itself is tested in add-submission-sheet.spec.tsx; here only whether it opens and for whom.
vi.mock("../pipeline/_components/add-submission-sheet", () => ({
  AddSubmissionSheet: ({
    open,
    candidate,
    onOpenChange,
    onSaved,
  }: {
    open: boolean;
    candidate: { id: string; name: string };
    onOpenChange: (open: boolean) => void;
    onSaved: () => void;
  }) =>
    open ? (
      <div>
        <p>{`Add to requirement for ${candidate.name} (${candidate.id})`}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          Close sheet
        </button>
        <button type="button" onClick={onSaved}>
          Save sheet
        </button>
      </div>
    ) : null,
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "RECRUITER";
  mocks.outcome = "INTERESTED";
  mocks.duplicateCheck.mockReset();
});
afterEach(cleanup);

const renderAction = (archived = false) => render(<AddToRequirementAction candidate={{ id: "cand1", name: "Deepa" }} archived={archived} />);
const button = () => screen.queryByRole("button", { name: "Add to requirement" });

describe("AddToRequirementAction (T-2356a)", () => {
  it("shows when the newest contact is Interested and opens the guided sheet with the candidate fixed", async () => {
    const user = userEvent.setup();
    renderAction();
    expect(mocks.duplicateCheck).toHaveBeenCalledWith("cand1", null);
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
    await user.click(button()!);
    expect(screen.getByText("Add to requirement for Deepa (cand1)")).toBeTruthy();
  });

  it("closes the sheet on dismiss and on save, and can open it again", async () => {
    const user = userEvent.setup();
    renderAction();
    await user.click(button()!);
    await user.click(screen.getByRole("button", { name: "Close sheet" }));
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
    await user.click(button()!);
    await user.click(screen.getByRole("button", { name: "Save sheet" }));
    expect(screen.queryByText(/Add to requirement for/)).toBeNull();
    expect(button()).toBeTruthy();
  });

  it("is hidden for any other newest outcome", () => {
    for (const outcome of ["CONTACTED", "CALL_BACK_LATER", "NOT_INTERESTED", "DO_NOT_CONTACT", "NO_RESPONSE", "NOT_CONNECTED"]) {
      mocks.outcome = outcome;
      renderAction();
      expect(button()).toBeNull();
      cleanup();
    }
  });

  it("is hidden when the candidate has no contact, and while the gate loads", () => {
    mocks.outcome = null;
    renderAction();
    expect(button()).toBeNull();
    cleanup();
    mocks.outcome = undefined;
    renderAction();
    expect(button()).toBeNull();
  });

  it("is hidden and never asks for the gate when the person may not add submissions", () => {
    mocks.role = "ACCOUNTS";
    renderAction();
    expect(button()).toBeNull();
    expect(mocks.duplicateCheck).toHaveBeenCalledWith(null, null);
    expect(mocks.duplicateCheck).not.toHaveBeenCalledWith("cand1", null);
  });

  it("is hidden and never asks for the gate on an archived candidate", () => {
    renderAction(true);
    expect(button()).toBeNull();
    expect(mocks.duplicateCheck).not.toHaveBeenCalledWith("cand1", null);
  });
});
