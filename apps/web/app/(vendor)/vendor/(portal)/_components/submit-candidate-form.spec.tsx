// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  job: null as string | null,
  items: undefined as { id: string; title: string; location: string | null; prescreenQuestions: unknown[]; requiredSubmissionFields: string[] }[] | undefined,
}));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.job ? { job: mocks.job } : {}) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => ({
  NotPutForward: class extends Error {},
  ResumeNotUploaded: class extends Error {},
  useSubmitCandidate: () => ({ mutate: vi.fn(), isPending: false }),
  usePutForward: () => ({ mutate: vi.fn(), isPending: false }),
  useRequirementChoices: () => ({ data: mocks.items ? { items: mocks.items, total: mocks.items.length } : undefined }),
}));
// The picker itself is covered elsewhere: here only what the form hands it.
vi.mock("./requirement-answers", async (importActual) => ({
  ...(await importActual<typeof import("./requirement-answers")>()),
  RequirementAnswers: ({ value }: { value: { id: string; label: string } | null }) => <p data-testid="chosen">{value ? `${value.id} ${value.label}` : "none"}</p>,
}));

import { SubmitCandidateForm } from "./submit-candidate-form";

const job = (id: string, title: string) => ({ id, title, location: "Pune", prescreenQuestions: [], requiredSubmissionFields: [] });

beforeEach(() => {
  mocks.job = null;
  mocks.items = [job("r1", "Cook"), job("r2", "Driver")];
});
afterEach(cleanup);

describe("SubmitCandidateForm job from the link (T-2372)", () => {
  it("chooses the job named by ?job", () => {
    mocks.job = "r2";
    render(<SubmitCandidateForm />);
    expect(screen.getByTestId("chosen").textContent).toBe("r2 Driver · Pune");
  });

  it("chooses nothing without ?job", () => {
    render(<SubmitCandidateForm />);
    expect(screen.getByTestId("chosen").textContent).toBe("none");
  });

  it("chooses nothing for a job that is not one of the vendor's", () => {
    mocks.job = "other";
    render(<SubmitCandidateForm />);
    expect(screen.getByTestId("chosen").textContent).toBe("none");
  });

  it("chooses the job once the list arrives", () => {
    mocks.job = "r1";
    mocks.items = undefined;
    const { rerender } = render(<SubmitCandidateForm />);
    expect(screen.getByTestId("chosen").textContent).toBe("none");
    mocks.items = [job("r1", "Cook")];
    rerender(<SubmitCandidateForm />);
    expect(screen.getByTestId("chosen").textContent).toBe("r1 Cook · Pune");
  });
});

describe("SubmitCandidateForm empty submit (PT-7)", () => {
  it("moves focus to the first field it marked", async () => {
    render(<SubmitCandidateForm />);
    fireEvent.click(screen.getByRole("button", { name: "Submit candidate" }));
    await waitFor(() => expect(document.activeElement?.id).toBe("name"));
  });
});
