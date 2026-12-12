// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AddSubmissionSheet } from "./add-submission-sheet";

const EMPTY_CANDIDATE = {
  currentCtcPaise: null,
  expectedCtcPaise: null,
  noticePeriodDays: null,
  currentLocation: null,
  dateOfBirth: null,
  skills: null,
  resume: null,
};

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
  required: [] as string[],
  clientFields: [] as unknown[],
  outcome: "INTERESTED" as string,
  candidate: undefined as Record<string, unknown> | undefined,
  fieldsFor: [] as (string | null)[],
  clientIds: [] as (string | undefined)[],
  // `clients.view`: false for a Recruiter, whose `GET /clients` answers 403 (T-2395).
  canViewClients: true,
  can: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/api/errors", () => ({ errorMessage: (e: Error) => e.message, fieldMessage: () => null }));
vi.mock("@/lib/permissions", () => ({
  useCan: (module: string, action: string) => {
    mocks.can(module, action);
    return mocks.canViewClients;
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./queries", () => ({
  useCreateSubmission: () => ({ mutate: mocks.mutate, isPending: false }),
  useDuplicateCheck: (candidateId: string | null) => ({
    data: candidateId ? { lastContactOutcome: mocks.outcome, joined: false, alreadyOnThisJob: false, activeElsewhere: [], activeElsewhereHidden: 0 } : undefined,
  }),
  useCandidateOptions: () => ({ data: { items: [{ id: "cand1", name: "Deepa", code: 1, currentCompany: null }] }, error: null, isPending: false }),
  useCandidateFields: (id: string | null) => {
    mocks.fieldsFor.push(id);
    return { data: id ? mocks.candidate : undefined, error: null };
  },
}));
vi.mock("../../_components/queries", () => ({
  useUpdateCandidate: () => ({ mutateAsync: mocks.update, isPending: false }),
  useUploadResume: () => ({ mutateAsync: mocks.upload, isPending: false }),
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
vi.mock("@/components/patterns/client-picker", () => ({
  ClientPicker: ({ onSelect }: { onSelect: (o: unknown) => void }) => (
    <button type="button" onClick={() => onSelect({ id: "cl1", title: "Acme", detail: "" })}>
      Pick client
    </button>
  ),
}));
vi.mock("@/components/patterns/requirement-picker", () => ({
  RequirementPicker: ({ onSelect, clientId }: { onSelect: (o: unknown) => void; clientId?: string }) => {
    mocks.clientIds.push(clientId);
    return (
      <button type="button" onClick={() => onSelect({ id: "req1", title: "Cook", detail: "", requiredFields: mocks.required, clientFields: mocks.clientFields })}>
        Pick requirement
      </button>
    );
  },
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.mutate.mockReset();
  mocks.update.mockReset().mockResolvedValue({});
  mocks.upload.mockReset().mockResolvedValue({});
  mocks.required = [];
  mocks.clientFields = [];
  mocks.outcome = "INTERESTED";
  mocks.candidate = { ...EMPTY_CANDIDATE };
  mocks.fieldsFor = [];
  mocks.clientIds = [];
  mocks.canViewClients = true;
  mocks.can.mockReset();
});
afterEach(cleanup);

const show = () => render(<AddSubmissionSheet open onOpenChange={vi.fn()} onSaved={vi.fn()} />);
const showFor = () => render(<AddSubmissionSheet open onOpenChange={vi.fn()} onSaved={vi.fn()} candidate={{ id: "cand9", name: "Deepa K" }} />);

/** Candidate, client, requirement: the board's flow up to the details. */
async function pickAll(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
  await user.click(screen.getByRole("button", { name: "Pick client" }));
  await user.click(screen.getByRole("button", { name: "Pick requirement" }));
}

describe("AddSubmissionSheet required fields (T-2322)", () => {
  it("names what the chosen requirement's client requires, in allow-list order", async () => {
    mocks.required = ["resume", "currentCtc"];
    const user = userEvent.setup();
    show();
    expect(screen.queryByText(/This client requires/)).toBeNull();
    await pickAll(user);
    expect(screen.getByText(/This client requires/).parentElement?.textContent).toContain("current CTC, resume");
  });

  it("shows no note when the client requires nothing extra", async () => {
    const user = userEvent.setup();
    show();
    await pickAll(user);
    expect(screen.queryByText(/This client requires/)).toBeNull();
  });

  it("prints the API's one-sentence refusal beside the form", async () => {
    const sentence = "This client needs the candidate's resume before they can be put forward. Add it on the candidate first.";
    mocks.mutate.mockImplementation((_body: unknown, opts: { onError: (e: Error) => void }) => opts.onError(new Error(sentence)));
    const user = userEvent.setup();
    show();
    await pickAll(user);
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(screen.getByText(sentence)).toBeTruthy();
    expect(screen.getAllByRole("alert").some((a) => a.textContent === sentence)).toBe(true);
  });

  it("shows the client step only once the candidate's latest contact is Interested", async () => {
    mocks.outcome = "NOT_INTERESTED";
    const user = userEvent.setup();
    show();
    expect(screen.queryByRole("button", { name: "Pick client" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
    expect(screen.queryByRole("button", { name: "Pick client" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pick requirement" })).toBeNull();
  });
});

describe("AddSubmissionSheet without clients.view (a Recruiter, T-2395)", () => {
  beforeEach(() => {
    mocks.canViewClients = false;
  });

  it("asks clients.view, shows no client picker and lists the caller's requirements straight away", async () => {
    showFor();
    expect(mocks.can).toHaveBeenCalledWith("clients", "view");
    expect(screen.queryByRole("button", { name: "Pick client" })).toBeNull();
    expect(screen.getByRole("button", { name: "Pick requirement" })).toBeTruthy();
    // No client filter: the API lists the requirements this person works on.
    expect(mocks.clientIds.at(-1)).toBeUndefined();
    expect(screen.getByText(/Put Deepa K forward: pick the requirement\./)).toBeTruthy();
    expect(screen.queryByText(/pick the client/)).toBeNull();
  });

  it("adds the candidate to the picked requirement with no client chosen", async () => {
    const user = userEvent.setup();
    showFor();
    expect(screen.queryByLabelText("Interview date")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.getByLabelText("Interview date")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({ candidateId: "cand9", requirementId: "req1", answers: [] }, expect.anything());
    expect(screen.queryByText("Choose a client.")).toBeNull();
  });

  it("still asks for a requirement before it sends", async () => {
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("names the client's required fields from the requirement itself", async () => {
    mocks.required = ["resume", "currentCtc"];
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.getByText(/This client requires/).parentElement?.textContent).toContain("current CTC, resume");
  });

  it("keeps the requirement step behind the Interested gate on the board", async () => {
    mocks.outcome = "NOT_INTERESTED";
    const user = userEvent.setup();
    show();
    expect(screen.queryByRole("button", { name: "Pick requirement" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
    expect(screen.queryByRole("button", { name: "Pick requirement" })).toBeNull();
  });

  it("goes candidate, then requirement, on the board", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
    expect(screen.queryByRole("button", { name: "Pick client" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({ candidateId: "cand1", requirementId: "req1", answers: [] }, expect.anything());
  });
});

describe("AddSubmissionSheet guided Interested flow (T-2356)", () => {
  it("for a fixed candidate skips the candidate picker and names them", async () => {
    const user = userEvent.setup();
    showFor();
    expect(screen.getByRole("heading", { name: "Add to requirement" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pick Candidate Deepa" })).toBeNull();
    expect(screen.getByText("Deepa K")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.mutate).toHaveBeenCalledWith({ candidateId: "cand9", requirementId: "req1", answers: [] }, expect.anything());
  });

  it("asks for the client first, then lists only that client's requirements", async () => {
    const user = userEvent.setup();
    showFor();
    expect(screen.queryByRole("button", { name: "Pick requirement" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(screen.getByRole("button", { name: "Pick requirement" })).toBeTruthy();
    expect(mocks.clientIds.at(-1)).toBe("cl1");
    // The interview step waits for the requirement.
    expect(screen.queryByLabelText("Interview date")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.getByLabelText("Interview date")).toBeTruthy();
  });

  it("reads the candidate only once a requirement is chosen", async () => {
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(mocks.fieldsFor.every((id) => id === null)).toBe(true);
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(mocks.fieldsFor.at(-1)).toBe("cand9");
  });

  it("shows only the client fields the candidate lacks and saves them on the candidate before submitting", async () => {
    mocks.required = ["currentCtc", "skills", "currentLocation"];
    mocks.candidate = { ...EMPTY_CANDIDATE, skills: "Excel" };
    const order: string[] = [];
    mocks.update.mockImplementation(async () => order.push("update"));
    mocks.mutate.mockImplementation(() => order.push("create"));
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.getByLabelText(/Current CTC/)).toBeTruthy();
    expect(screen.getByLabelText(/Current location/)).toBeTruthy();
    expect(screen.queryByLabelText(/Skills/)).toBeNull();
    await user.type(screen.getByLabelText(/Current CTC/), "450000");
    await user.type(screen.getByLabelText(/Current location/), "Pune");
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.update).toHaveBeenCalledWith({ id: "cand9", body: { currentCtcPaise: 45000000, currentLocation: "Pune" } });
    expect(order).toEqual(["update", "create"]);
  });

  it("refuses an empty required field without saving anything", async () => {
    mocks.required = ["currentLocation"];
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(screen.getByText("Enter the current location.")).toBeTruthy();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("uploads a missing resume before submitting", async () => {
    mocks.required = ["resume"];
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    const file = new File(["%PDF"], "deepa.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText(/Resume/), file);
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.upload).toHaveBeenCalledWith({ id: "cand9", file });
    expect(mocks.mutate).toHaveBeenCalled();
  });

  it("stops with the API's sentence when saving the candidate fails", async () => {
    mocks.required = ["skills"];
    mocks.update.mockRejectedValue(new Error("You can only edit your own candidates."));
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    await user.type(screen.getByLabelText(/Skills/), "Tally");
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(await screen.findByText("You can only edit your own candidates.")).toBeTruthy();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("sends the interview time only when a date is given", async () => {
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    await user.type(screen.getByLabelText("Interview date"), "2099-12-01");
    await user.type(screen.getByLabelText("Time (India)"), "10:30");
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ interviewAt: "2099-12-01T05:00:00.000Z", interviewMode: null }),
      expect.anything(),
    );
  });

  it("sends a day-only interview when the time is left empty", async () => {
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    await user.type(screen.getByLabelText("Interview date"), "2099-12-31");
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ interviewAt: "2099-12-31" }), expect.anything());
  });

  it("refuses a time without a date", async () => {
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    await user.type(screen.getByLabelText("Time (India)"), "10:30");
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(screen.getByText("Give the interview date, or clear the time and mode.")).toBeTruthy();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("waits for the candidate before it can submit", async () => {
    mocks.candidate = undefined;
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.getByRole("button", { name: "Add to requirement" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("AddSubmissionSheet client's own submission fields (T-2457)", () => {
  const notice = { id: "f1", label: "Notice served", type: "TEXT", options: [], required: true };
  const years = { id: "f2", label: "Years in sales", type: "NUMBER", options: [], required: false };
  const free = { id: "f3", label: "Free from", type: "DATE", options: [], required: false };
  const shift = { id: "f4", label: "Shift", type: "CHOICE", options: ["Day", "Night"], required: false };

  it("shows the picked requirement's client fields with the required one marked, none before the pick", async () => {
    mocks.clientFields = [notice, years, free, shift];
    const user = userEvent.setup();
    show();
    expect(screen.queryByText("This client asks")).toBeNull();
    await pickAll(user);
    expect(screen.getByText("This client asks")).toBeTruthy();
    expect(screen.getByLabelText(/Notice served/)).toBeTruthy();
    expect(screen.getByLabelText(/Years in sales/)).toBeTruthy();
    expect((screen.getByLabelText(/Free from/) as HTMLInputElement).type).toBe("date");
    expect(screen.getByText("Shift")).toBeTruthy();
  });

  it("shows nothing when the client has no fields", async () => {
    const user = userEvent.setup();
    show();
    await pickAll(user);
    expect(screen.queryByText("This client asks")).toBeNull();
  });

  it("keeps Add off until the required field is answered, then sends the answers", async () => {
    mocks.clientFields = [notice, years];
    const user = userEvent.setup();
    show();
    await pickAll(user);
    const add = screen.getByRole("button", { name: "Add to pipeline" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Notice served/), "  30 days ");
    expect(add.disabled).toBe(false);
    await user.click(add);
    expect(mocks.mutate.mock.calls[0]?.[0]).toMatchObject({ requirementId: "req1", clientFieldAnswers: { f1: "30 days" } });
  });

  it("refuses an answer that does not fit its type, without sending", async () => {
    mocks.clientFields = [notice, years];
    const user = userEvent.setup();
    show();
    await pickAll(user);
    await user.type(screen.getByLabelText(/Notice served/), "Yes");
    await user.type(screen.getByLabelText(/Years in sales/), "ten");
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(screen.getByText('Enter a number for "Years in sales".')).toBeTruthy();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("sends no answers when the client has no fields", async () => {
    const user = userEvent.setup();
    show();
    await pickAll(user);
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(mocks.mutate.mock.calls[0]?.[0].clientFieldAnswers).toBeUndefined();
  });
});
