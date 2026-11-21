// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AddSubmissionSheet } from "./add-submission-sheet";

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), required: [] as string[], outcome: "INTERESTED" as string }));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/api/errors", () => ({ errorMessage: (e: Error) => e.message }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./queries", () => ({
  useCreateSubmission: () => ({ mutate: mocks.mutate, isPending: false }),
  useDuplicateCheck: (candidateId: string | null) => ({
    data: candidateId ? { lastContactOutcome: mocks.outcome, joined: false, alreadyOnThisJob: false, activeElsewhere: [], activeElsewhereHidden: 0 } : undefined,
  }),
  useCandidateOptions: () => ({ data: { items: [{ id: "cand1", name: "Deepa", code: 1, currentCompany: null }] }, error: null, isPending: false }),
}));
vi.mock("@/components/patterns/prescreen-answers", () => ({
  PrescreenAnswers: () => null,
  firstUnanswered: () => null,
  usePrescreenQuestions: (id: string | null) => ({ data: id ? { items: [] } : undefined }),
}));
vi.mock("@/components/patterns/option-picker", () => ({
  useSettledSearch: () => ({ q: "", typed: "", setTyped: vi.fn() }),
  OptionPicker: ({ label, options, onSelect }: { label: string; options?: { id: string; title: string }[]; onSelect: (o: unknown) => void }) => (
    <div>
      {options?.map((o) => (
        <button key={o.id} type="button" onClick={() => onSelect(o)}>
          {`Pick ${label} ${o.title}`}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("@/components/patterns/requirement-picker", () => ({
  RequirementPicker: ({ onSelect }: { onSelect: (o: unknown) => void }) => (
    <button type="button" onClick={() => onSelect({ id: "req1", title: "Cook", detail: "", requiredFields: mocks.required })}>
      Pick requirement
    </button>
  ),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.mutate.mockReset();
  mocks.required = [];
  mocks.outcome = "INTERESTED";
});
afterEach(cleanup);

const show = () => render(<AddSubmissionSheet open onOpenChange={vi.fn()} onSaved={vi.fn()} />);

describe("AddSubmissionSheet required fields (T-2322)", () => {
  it("names what the chosen requirement's client requires, in allow-list order", async () => {
    mocks.required = ["resume", "currentCtc"];
    const user = userEvent.setup();
    show();
    expect(screen.queryByText(/This client requires/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.getByText(/This client requires/).parentElement?.textContent).toContain("current CTC, resume");
  });

  it("shows no note when the client requires nothing extra", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.queryByText(/This client requires/)).toBeNull();
  });

  it("prints the API's one-sentence refusal beside the form", async () => {
    mocks.required = ["resume"];
    const sentence = "This client needs the candidate's resume before they can be put forward. Add it on the candidate first.";
    mocks.mutate.mockImplementation((_body: unknown, opts: { onError: (e: Error) => void }) => opts.onError(new Error(sentence)));
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(screen.getByText(sentence)).toBeTruthy();
    expect(screen.getAllByRole("alert").some((a) => a.textContent === sentence)).toBe(true);
  });

  it("shows the requirement step only once the candidate's latest contact is Interested", async () => {
    mocks.outcome = "NOT_INTERESTED";
    const user = userEvent.setup();
    show();
    expect(screen.queryByRole("button", { name: "Pick requirement" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
    expect(screen.queryByRole("button", { name: "Pick requirement" })).toBeNull();
  });
});
