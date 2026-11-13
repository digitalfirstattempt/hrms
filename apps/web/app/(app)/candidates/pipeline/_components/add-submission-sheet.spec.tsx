// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AddSubmissionSheet } from "./add-submission-sheet";

const queries = vi.hoisted(() => ({ useCandidateOptions: vi.fn(), useCreateSubmission: vi.fn() }));
const prescreen = vi.hoisted(() => ({ usePrescreenQuestions: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/patterns/requirement-picker", () => ({
  RequirementPicker: ({ selected, onSelect, error }: { selected: { id: string } | null; onSelect: (o: { id: string; title: string; detail: string }) => void; error?: string }) => (
    <div>
      <button type="button" onClick={() => onSelect({ id: "q1", title: "Backend engineer", detail: "REQ-0001 · Deepa Textiles" })}>
        Pick Backend engineer
      </button>
      <button type="button" onClick={() => onSelect({ id: "q2", title: "Analyst", detail: "REQ-0002 · Deepa Textiles" })}>
        Pick Analyst
      </button>
      <span>{selected ? `requirement ${selected.id} chosen` : "no requirement"}</span>
      {error && <span role="alert">{error}</span>}
    </div>
  ),
}));
vi.mock("@/components/patterns/prescreen-answers", () => ({
  usePrescreenQuestions: prescreen.usePrescreenQuestions,
  firstUnanswered: (qs: { id: string; mandatory: boolean }[], answers: Record<string, string>) => qs.find((q) => q.mandatory && !(answers[q.id] ?? "").trim()) ?? null,
  PrescreenAnswers: ({ requirementId, answers, onChange, showErrors }: { requirementId: string | null; answers: Record<string, string>; onChange: (a: Record<string, string>) => void; showErrors: boolean }) =>
    requirementId ? (
      <div>
        <label>
          Answer one
          <input value={answers.pq1 ?? ""} onChange={(e) => onChange({ ...answers, pq1: e.target.value })} />
        </label>
        <label>
          Stale answer
          <input value={answers.gone ?? ""} onChange={(e) => onChange({ ...answers, gone: e.target.value })} />
        </label>
        {showErrors && <span>errors shown</span>}
      </div>
    ) : null,
}));

const mutate = vi.fn();

const candidates = [
  { id: "c1", name: "Deepa", code: 5, currentCompany: "Deepa Textiles" },
  { id: "c2", name: "Deepa Two", code: 6, currentCompany: null },
];

type Opts = { candidates?: unknown; candidateError?: unknown; isPending?: boolean; questions?: unknown; create?: { isPending?: boolean } };

function setup(opts: Opts = {}) {
  queries.useCandidateOptions.mockReturnValue({ data: opts.candidates === undefined ? { items: candidates } : opts.candidates, error: opts.candidateError ?? null, isPending: opts.isPending ?? false });
  queries.useCreateSubmission.mockReturnValue({ mutate, isPending: opts.create?.isPending ?? false });
  prescreen.usePrescreenQuestions.mockReturnValue({ data: opts.questions === undefined ? { items: [] } : opts.questions });
  const onOpenChange = vi.fn();
  const onSaved = vi.fn();
  const view = render(<AddSubmissionSheet open onOpenChange={onOpenChange} onSaved={onSaved} />);
  return { user: userEvent.setup(), onOpenChange, onSaved, view };
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(cleanup);

describe("AddSubmissionSheet", () => {
  it("renders nothing while closed", () => {
    queries.useCreateSubmission.mockReturnValue({ mutate, isPending: false });
    render(<AddSubmissionSheet open={false} onOpenChange={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists the caller's candidates with code and company", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Add to pipeline" })).toBeTruthy();
    expect(screen.getByText("CAND-0005 · Deepa Textiles")).toBeTruthy();
    expect(screen.getByText("CAND-0006")).toBeTruthy();
  });

  it("says when none of the caller's candidates match", () => {
    setup({ candidates: { items: [] } });
    expect(screen.getByText("No candidates of yours match. Add the candidate in Candidates first.")).toBeTruthy();
  });

  it("shows the API's sentence when the candidates cannot load", () => {
    setup({ candidateError: new ApiError(500, ["Candidates are unavailable."]) });
    expect(screen.getByText("Candidates are unavailable.")).toBeTruthy();
  });

  it("asks for both choices and sends nothing when the form is empty", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(screen.getByText("Choose a candidate.")).toBeTruthy();
    expect(screen.getByText("Choose a requirement.")).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("asks only for the requirement when only the candidate is chosen", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /Deepa Two/ }));
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(screen.queryByText("Choose a candidate.")).toBeNull();
    expect(screen.getByText("Choose a requirement.")).toBeTruthy();
  });

  it("puts the candidate forward with no answers when the requirement has no questions", async () => {
    const { user, onSaved } = setup();
    await user.click(screen.getByRole("button", { name: /^DeepaCAND-0005/ }));
    await user.click(screen.getByRole("button", { name: "Pick Backend engineer" }));
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(mutate).toHaveBeenCalledWith({ candidateId: "c1", requirementId: "q1", answers: [] }, expect.anything());
    const saved = { id: "s9", candidate: { name: "Deepa" }, requirement: { title: "Backend engineer" } };
    (mutate.mock.calls[0]?.[1] as { onSuccess: (s: unknown) => void }).onSuccess(saved);
    expect(toast.success).toHaveBeenCalledWith("Deepa added to the pipeline for Backend engineer.");
    expect(onSaved).toHaveBeenCalledWith(saved);
  });

  it("toasts the API's sentence when adding is refused", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /^DeepaCAND-0005/ }));
    await user.click(screen.getByRole("button", { name: "Pick Backend engineer" }));
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    (mutate.mock.calls[0]?.[1] as { onError: (e: unknown) => void }).onError(new ApiError(409, ["Already in the pipeline for this requirement."]));
    expect(toast.error).toHaveBeenCalledWith("Already in the pipeline for this requirement.");
  });

  it("closes on Cancel", async () => {
    const { user, onOpenChange } = setup();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("disables the button while the requirement's questions load and while saving", async () => {
    const { user, view } = setup({ questions: undefined });
    prescreen.usePrescreenQuestions.mockReturnValue({ data: undefined });
    await user.click(screen.getByRole("button", { name: "Pick Backend engineer" }));
    expect(screen.getByRole("button", { name: "Add to pipeline" })).toHaveProperty("disabled", true);
    view.unmount();
    cleanup();
    setup({ create: { isPending: true } });
    expect(screen.getByRole("button", { name: "Adding…" })).toHaveProperty("disabled", true);
  });
});

describe("AddSubmissionSheet pre-screening answers", () => {
  const questions = { items: [{ id: "pq1", mandatory: true, text: "Can you relocate?" }] };

  it("sends nothing while a mandatory question is unanswered and marks it", async () => {
    const { user } = setup({ questions });
    await user.click(screen.getByRole("button", { name: /^DeepaCAND-0005/ }));
    await user.click(screen.getByRole("button", { name: "Pick Backend engineer" }));
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByText("errors shown")).toBeTruthy();
  });

  it("sends the answers keyed by question id and skips blank and unknown ones", async () => {
    const { user } = setup({ questions: { items: [{ id: "pq1", mandatory: false, text: "Notice?" }] } });
    await user.click(screen.getByRole("button", { name: /^DeepaCAND-0005/ }));
    await user.click(screen.getByRole("button", { name: "Pick Backend engineer" }));
    await user.type(screen.getByLabelText("Answer one"), "Yes");
    await user.type(screen.getByLabelText("Stale answer"), "left over");
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(mutate).toHaveBeenCalledWith({ candidateId: "c1", requirementId: "q1", answers: [{ questionId: "pq1", answer: "Yes" }] }, expect.anything());
  });

  it("drops a blank optional answer", async () => {
    const { user } = setup({ questions: { items: [{ id: "pq1", mandatory: false, text: "Notice?" }] } });
    await user.click(screen.getByRole("button", { name: /^DeepaCAND-0005/ }));
    await user.click(screen.getByRole("button", { name: "Pick Backend engineer" }));
    await user.type(screen.getByLabelText("Answer one"), "   ");
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(mutate).toHaveBeenCalledWith({ candidateId: "c1", requirementId: "q1", answers: [] }, expect.anything());
  });

  it("clears the answers and the error marks when another requirement is picked", async () => {
    const { user } = setup({ questions });
    await user.click(screen.getByRole("button", { name: "Pick Backend engineer" }));
    await user.type(screen.getByLabelText("Answer one"), "Yes");
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(screen.getByText("errors shown")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Pick Analyst" }));
    expect((screen.getByLabelText("Answer one") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText("errors shown")).toBeNull();
  });
});
