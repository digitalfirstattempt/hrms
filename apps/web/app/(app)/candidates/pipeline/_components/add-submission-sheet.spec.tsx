// @vitest-environment jsdom
import type { PermissionAction, PermissionModule } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AddSubmissionSheet } from "./add-submission-sheet";

const EMPTY_CANDIDATE = {
  name: "Deepa Kumari",
  phone: "9876543210",
  email: null,
  education: null,
  experienceMonths: null,
  owner: { id: "u1", name: "Deepa Recruiter" },
  vendor: null,
  vendorSeat: null,
  currentCtcPaise: null,
  expectedCtcPaise: null,
  noticePeriodDays: null,
  currentLocation: null,
  dateOfBirth: null,
  skills: null,
  resume: null,
};

/** What every client form carries (T-2540), so a booking asks for nothing more. */
const FORM_DETAILS = { email: "deepa@example.com", education: "B.Com", experienceMonths: 0, dateOfBirth: "2000-03-31" };

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
  required: [] as string[],
  clientFields: [] as unknown[],
  outcome: "INTERESTED" as string,
  fromVendor: false,
  candidate: undefined as Record<string, unknown> | undefined,
  fieldsFor: [] as (string | null)[],
  clientIds: [] as (string | undefined)[],
  // Permissions by `module.action`: a Recruiter has no `clients.view` (T-2395) and no create rights.
  grants: {} as Record<string, boolean>,
  can: vi.fn(),
  sources: [] as (string | undefined)[],
  // The signed-in role (T-2460: "Add question" is for the Owner and Managers) and the add-field mutation.
  role: "RECRUITER" as string,
  createField: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/components/patterns/client-custom-field-queries", () => ({
  useCreateClientCustomField: (clientId: string) => ({ mutate: (body: unknown, opts: unknown) => mocks.createField(clientId, body, opts), isPending: false, error: null }),
  useUpdateClientCustomField: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/api/errors", () => ({ errorMessage: (e: Error) => e.message, fieldMessage: () => null, unplacedMessages: () => [] }));
vi.mock("@/lib/permissions", async () => {
  const byRole = await import("@/lib/testing/permissions");
  return {
    useCan: (module: PermissionModule, action: PermissionAction) => {
      if (module === "client_submission_fields") return byRole.useCan(module, action);
      mocks.can(module, action);
      return mocks.grants[`${module}.${action}`] ?? false;
    },
  };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./queries", () => ({
  // `mutateThen` sends it (T-2543): the callbacks must run though the sheet is gone by then.
  useCreateSubmission: () => ({
    mutateAsync: (body: unknown) => new Promise((resolve, reject) => mocks.mutate(body, { onSuccess: resolve, onError: reject })),
    isPending: false,
  }),
  useDuplicateCheck: (candidateId: string | null) => ({
    data: candidateId ? { lastContactOutcome: mocks.outcome, needsInterested: !mocks.fromVendor, joined: false, alreadyOnThisJob: false, activeElsewhere: [], activeElsewhereHidden: 0 } : undefined,
  }),
  useCandidateOptions: () => ({ data: { pages: [{ items: [{ id: "cand1", name: "Deepa", code: 1, currentCompany: null }, { id: "cand2", name: "Kept by a colleague", code: 2, currentCompany: null, canEdit: false }] }] }, error: null, isPending: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn() }),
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
vi.mock("@/components/patterns/option-picker", async (original) => ({
  pagedPicker: (await original<typeof import("@/components/patterns/option-picker")>()).pagedPicker,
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
  ClientPicker: ({ onSelect, source, error }: { onSelect: (o: unknown) => void; source?: string; error?: string }) => {
    mocks.sources.push(source);
    return (
      <div>
        <button type="button" onClick={() => onSelect({ id: "cl1", title: "Acme", detail: "" })}>
          Pick client
        </button>
        {error && <p>{error}</p>}
      </div>
    );
  },
}));
vi.mock("./inline-client-form", () => ({
  InlineClientForm: ({ onCreated, onCancel }: { onCreated: (c: unknown) => void; onCancel: () => void }) => (
    <div>
      <button type="button" onClick={() => onCreated({ id: "cl9", title: "Deepa Foods", detail: "New client", approved: true })}>
        Save approved client
      </button>
      <button type="button" onClick={() => onCreated({ id: "cl8", title: "Deepa Mart", detail: "New client, waiting for approval", approved: false })}>
        Save pending client
      </button>
      <button type="button" onClick={onCancel}>
        Close client form
      </button>
    </div>
  ),
}));
vi.mock("./inline-requirement-form", () => ({
  InlineRequirementForm: ({ clientId, onCreated }: { clientId: string; onCreated: (r: unknown) => void }) => (
    <button type="button" onClick={() => onCreated({ id: "req7", title: "Baker", detail: "REQ-0007 · Acme", requiredFields: [] })}>
      {`Save requirement for ${clientId}`}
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
  mocks.grants = { "clients.view": true };
  mocks.can.mockReset();
  mocks.sources = [];
  mocks.role = "RECRUITER";
  mocks.createField.mockReset();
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

describe("AddSubmissionSheet without clients.view (a Recruiter, T-2459)", () => {
  beforeEach(() => {
    mocks.grants = {};
  });

  it("shows the client step fed by the clients of the caller's open requirements", async () => {
    showFor();
    expect(mocks.can).toHaveBeenCalledWith("clients", "view");
    expect(screen.getByRole("button", { name: "Pick client" })).toBeTruthy();
    expect(mocks.sources.at(-1)).toBe("requirements");
    expect(screen.queryByRole("button", { name: "Pick requirement" })).toBeNull();
    expect(screen.getByText(/Put Deepa K forward: pick the client, then the requirement\./)).toBeTruthy();
  });

  it("lists no candidate the person may only read: the API refuses to put them forward (T-2529)", () => {
    show();
    expect(screen.getByRole("button", { name: "Pick Candidate Deepa" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pick Candidate Kept by a colleague" })).toBeNull();
  });

  it("goes candidate, client, requirement on the board and sends the submission", async () => {
    const user = userEvent.setup();
    show();
    await pickAll(user);
    expect(mocks.clientIds.at(-1)).toBe("cl1");
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({ candidateId: "cand1", requirementId: "req1", answers: [] }, expect.anything());
  });

  it("asks for the client before it sends", async () => {
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(screen.getByText("Choose a client.")).toBeTruthy();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("offers neither Add client nor Add requirement", async () => {
    const user = userEvent.setup();
    showFor();
    expect(screen.queryByRole("button", { name: "Add client" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(screen.queryByRole("button", { name: "Add requirement" })).toBeNull();
  });

  it("keeps the client step behind the Interested gate on the board", async () => {
    mocks.outcome = "NOT_INTERESTED";
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
    expect(screen.queryByRole("button", { name: "Pick client" })).toBeNull();
  });
});

describe("AddSubmissionSheet inline Add client and Add requirement (T-2459)", () => {
  it("lists GET /clients for someone with clients.view", () => {
    showFor();
    expect(mocks.sources.at(-1)).toBe("clients");
  });

  it("offers Add client only with clients.create", () => {
    mocks.grants = { "clients.view": true, "clients.create": true };
    showFor();
    expect(mocks.can).toHaveBeenCalledWith("clients", "create");
    expect(screen.getByRole("button", { name: "Add client" })).toBeTruthy();
  });

  it("offers Add requirement only with requirements.create and after a client is picked", async () => {
    mocks.grants = { "clients.view": true, "requirements.create": true };
    const user = userEvent.setup();
    showFor();
    expect(mocks.can).toHaveBeenCalledWith("requirements", "create");
    expect(screen.queryByRole("button", { name: "Add requirement" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(screen.getByRole("button", { name: "Add requirement" })).toBeTruthy();
  });

  it("a new approved client is chosen and the requirement step follows with Add requirement", async () => {
    mocks.grants = { "clients.view": true, "clients.create": true, "requirements.create": true };
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Add client" }));
    await user.click(screen.getByRole("button", { name: "Save approved client" }));
    expect(screen.queryByRole("button", { name: "Save approved client" })).toBeNull();
    expect(mocks.clientIds.at(-1)).toBe("cl9");
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(screen.getByRole("button", { name: "Save requirement for cl9" })).toBeTruthy();
  });

  it("a new client waiting for approval shows the approval sentence instead of Add requirement", async () => {
    mocks.grants = { "clients.view": true, "clients.create": true, "requirements.create": true };
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Add client" }));
    await user.click(screen.getByRole("button", { name: "Save pending client" }));
    expect(screen.getByText(/This client is not approved yet\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add requirement" })).toBeNull();
    // Picking an existing approved client clears the note.
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(screen.queryByText(/This client is not approved yet\./)).toBeNull();
    expect(screen.getByRole("button", { name: "Add requirement" })).toBeTruthy();
  });

  it("Cancel closes the Add client form", async () => {
    mocks.grants = { "clients.view": true, "clients.create": true };
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Add client" }));
    await user.click(screen.getByRole("button", { name: "Close client form" }));
    expect(screen.getByRole("button", { name: "Add client" })).toBeTruthy();
  });

  it("a new requirement is chosen, the details step follows and it is sent", async () => {
    mocks.grants = { "clients.view": true, "requirements.create": true };
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    expect(screen.queryByLabelText("Interview date")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save requirement for cl1" }));
    expect(screen.getByLabelText("Interview date")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({ candidateId: "cand9", requirementId: "req7", answers: [] }, expect.anything());
  });

  it("shows the API's sentence when the submission is refused for a requirement not yet approved", async () => {
    const sentence = "This requirement is not approved yet.";
    mocks.grants = { "clients.view": true, "requirements.create": true };
    mocks.mutate.mockImplementation((_body: unknown, opts: { onError: (e: Error) => void }) => opts.onError(new Error(sentence)));
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Add requirement" }));
    await user.click(screen.getByRole("button", { name: "Save requirement for cl1" }));
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(screen.getByText(sentence)).toBeTruthy();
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

  it("asks for the client form's missing details once an interview day is given, and saves them first (T-2540)", async () => {
    const user = userEvent.setup();
    mocks.candidate = { ...EMPTY_CANDIDATE, ...FORM_DETAILS, email: null };
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.queryByText("Missing on the candidate")).toBeNull();
    await user.type(screen.getByLabelText("Interview date"), "2099-12-01");
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(screen.getByText("Enter the email.")).toBeTruthy();
    expect(mocks.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/^Email/), "deepa@example.com");
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.update).toHaveBeenCalledWith({ id: "cand9", body: { email: "deepa@example.com" } });
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("shows the client step for a vendor's candidate with no contact (T-2538)", () => {
    mocks.outcome = "";
    mocks.fromVendor = true;
    showFor();
    expect(screen.getByRole("button", { name: "Pick client" })).toBeTruthy();
    mocks.fromVendor = false;
  });

  it("sends the interview time only when a date is given", async () => {
    mocks.candidate = { ...EMPTY_CANDIDATE, ...FORM_DETAILS };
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
    mocks.candidate = { ...EMPTY_CANDIDATE, ...FORM_DETAILS };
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

  it("sends the interviewer with the date, and no place unless the round is in person (T-2458)", async () => {
    mocks.candidate = { ...EMPTY_CANDIDATE, ...FORM_DETAILS };
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.queryByLabelText(/Location/)).toBeNull();
    await user.type(screen.getByLabelText("Interview date"), "2099-12-01");
    await user.type(screen.getByLabelText(/Interviewer/), "  Deepa  ");
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ interviewAt: "2099-12-01", interviewerName: "Deepa", interviewLocation: null }),
      expect.anything(),
    );
  });

  it("refuses an interviewer without a date (T-2458)", async () => {
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    await user.type(screen.getByLabelText(/Interviewer/), "Deepa");
    await user.click(screen.getByRole("button", { name: "Add to requirement" }));
    expect(screen.getByText("Give the interview date, or clear the other interview details.")).toBeTruthy();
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

describe("AddSubmissionSheet inline Add question (T-2460)", () => {
  const notice = { id: "f1", label: "Notice served", type: "TEXT", options: [], required: true };
  const saved = { id: "f9", label: "Night shifts", type: "TEXT", options: [], required: true, position: 1 };

  it.each(["BOSS", "MANAGER"])("shows Add question to %s once a client and requirement are chosen", async (role) => {
    mocks.role = role;
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Pick Candidate Deepa" }));
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    expect(screen.queryByRole("button", { name: /Add question/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.getByRole("button", { name: /Add question/ })).toBeTruthy();
  });

  it.each(["TL", "RECRUITER", "ACCOUNTS"])("hides Add question from %s", async (role) => {
    mocks.role = role;
    const user = userEvent.setup();
    show();
    await pickAll(user);
    expect(screen.queryByRole("button", { name: /Add question/ })).toBeNull();
  });

  it("adds a required question for the chosen client; its input appears and Add stays off until it is answered", async () => {
    mocks.role = "BOSS";
    mocks.createField.mockImplementation((_clientId: string, _body: unknown, opts: { onSuccess: (f: unknown) => void }) => opts.onSuccess(saved));
    const user = userEvent.setup();
    show();
    await pickAll(user);
    const add = screen.getByRole("button", { name: "Add to pipeline" }) as HTMLButtonElement;
    expect(add.disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: /Add question/ }));
    await user.type(screen.getByLabelText(/^Name/), "Night shifts");
    await user.click(screen.getByRole("checkbox", { name: /Required/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.createField.mock.calls[0]?.[0]).toBe("cl1");
    expect(mocks.createField.mock.calls[0]?.[1]).toEqual({ label: "Night shifts", type: "TEXT", options: [], required: true });
    // The dialog's submit stays in the dialog: the sheet's own submit is not sent.
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Night shifts/)).toBeTruthy();
    expect(add.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Night shifts/), "Yes");
    expect(add.disabled).toBe(false);
    await user.click(add);
    expect(mocks.mutate.mock.calls[0]?.[0]).toMatchObject({ clientFieldAnswers: { f9: "Yes" } });
  });

  it("keeps the client's existing questions when one more is added", async () => {
    mocks.role = "MANAGER";
    mocks.clientFields = [notice];
    mocks.createField.mockImplementation((_clientId: string, _body: unknown, opts: { onSuccess: (f: unknown) => void }) => opts.onSuccess({ ...saved, required: false }));
    const user = userEvent.setup();
    show();
    await pickAll(user);
    await user.click(screen.getByRole("button", { name: /Add question/ }));
    await user.type(screen.getByLabelText(/^Name/), "Night shifts");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByLabelText(/Notice served/)).toBeTruthy();
    expect(screen.getByLabelText(/Night shifts/)).toBeTruthy();
  });

  it("a refused add (a Manager outside the client's scope) leaves the form as it was", async () => {
    mocks.role = "MANAGER";
    mocks.createField.mockImplementation((_clientId: string, _body: unknown, opts: { onError: (e: Error) => void }) => opts.onError(new Error("Client not found.")));
    const user = userEvent.setup();
    show();
    await pickAll(user);
    await user.click(screen.getByRole("button", { name: /Add question/ }));
    await user.type(screen.getByLabelText(/^Name/), "Night shifts");
    await user.click(screen.getByRole("button", { name: "Save" }));
    // The dialog stays open on the refusal; the put-forward gains no question.
    expect(screen.getByRole("dialog", { name: "Add submission field" })).toBeTruthy();
    expect(screen.queryByLabelText(/Night shifts/)).toBeNull();
    expect((screen.getByRole("button", { name: "Add to pipeline", hidden: true }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("AddSubmissionSheet client form summary (T-2467)", () => {
  const summary = () => screen.getByRole("region", { name: "Client form" });

  it("shows the known basics read-only above the missing-field inputs once a requirement is chosen", async () => {
    mocks.required = ["currentLocation"];
    mocks.candidate = { ...EMPTY_CANDIDATE, email: "deepa@example.test", education: "B.Com", dateOfBirth: "1998-04-09", experienceMonths: 30 };
    const user = userEvent.setup();
    showFor();
    expect(screen.queryByRole("region", { name: "Client form" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    const text = summary().textContent ?? "";
    for (const part of ["Deepa Kumari", "9876543210", "deepa@example.test", "B.Com", "9 Apr 1998", "2.5 yrs", "Recruiter: Deepa Recruiter", "Cook"]) expect(text).toContain(part);
    expect(summary().querySelector("input")).toBeNull();
    // The summary comes before the inputs for what is missing.
    const input = screen.getByLabelText(/Current location/);
    expect(summary().compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says Not given for unknown basics and Fresher for no experience", async () => {
    mocks.candidate = { ...EMPTY_CANDIDATE, experienceMonths: 0 };
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(summary().textContent).toContain("Fresher");
    // Email, qualification, birth date, location, company, industry, both CTCs and notice are unknown.
    expect(screen.getAllByText("Not given")).toHaveLength(9);
  });

  it("names the vendor and its seat as the reference for a vendor's candidate", async () => {
    mocks.candidate = { ...EMPTY_CANDIDATE, vendor: { id: "v1", code: 1, name: "Deepa Staffing" }, vendorSeat: { id: "s1", name: "Deepa Seat" } };
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(summary().textContent).toContain("Vendor: Deepa Staffing (Deepa Seat)");
    expect(summary().textContent).not.toContain("Recruiter:");
  });

  it("shows no summary while the candidate is loading", async () => {
    mocks.candidate = undefined;
    const user = userEvent.setup();
    showFor();
    await user.click(screen.getByRole("button", { name: "Pick client" }));
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.queryByRole("region", { name: "Client form" })).toBeNull();
  });
});
