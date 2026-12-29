// @vitest-environment jsdom
import { DROPPED_CLIENT_FORM_MESSAGE, STAGES, STAGE_LABEL, defaultStageRule, type PipelineStageRule, type Stage } from "@fa/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { ApiError } from "@/lib/api/errors";
import { todayInIndia } from "@/lib/datetime";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  role: "MANAGER" as string,
  rules: undefined as unknown,
  custom: [] as unknown[],
  move: { mutate: vi.fn(), isPending: false, isError: false, error: null },
  ask: { mutate: vi.fn(), isPending: false, isError: false, error: null },
  update: { mutate: vi.fn(), isPending: false, isError: false, error: null },
}));

// The dialog's imports reach the API client, which needs NEXT_PUBLIC_API_URL; the hooks are mocked below.
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/pipeline-config", () => ({
  usePipelineConfig: () => ({ data: mocks.rules ? { items: mocks.rules } : undefined }),
  useCustomStages: () => ({ data: { items: mocks.custom } }),
  useStageName: () => (stage: Stage) => STAGE_LABEL[stage],
}));
vi.mock("@/app/(app)/settings/_components/rejection-reason-queries", () => ({ useRejectionReasons: () => ({ data: { items: [] } }) }));
vi.mock("./queries", () => ({
  useMoveSubmission: () => mocks.move,
  useAskStageChange: () => mocks.ask,
  useClientFormBasics: () => ({ data: undefined, error: null, refetch: vi.fn() }),
  useUpdateClientAnswers: () => mocks.update,
}));

import { MoveDialog, type MoveRequest } from "./move-dialog";

const custom = (id: string, kind: Stage, label: string, position = 0) => ({ id, kind, label, position });

const sub = (stage: Stage, extra: Record<string, unknown> = {}) =>
  ({
    id: "s1",
    stage,
    status: null,
    customStage: null,
    confirmsJoined: false,
    decidesStage: mocks.role === "MANAGER",
    stageApprover: { id: "u8", name: "Deepa Manager" },
    hasInterviewRound: true,
    joiningDate: null,
    hasJoined: false,
    clientFields: [],
    clientFieldAnswers: [],
    missingCandidateDetails: [],
    pendingRequest: null,
    joiningConfirmer: { id: "u9", name: "Deepa" },
    candidate: { id: "c", name: "Deepa Rao" },
    requirement: { title: "Cook", client: { name: "Deepa Foods" } },
    ...extra,
  }) as unknown as MoveRequest["submission"];

const open = (request: MoveRequest) => render(<MoveDialog request={request} onOpenChange={vi.fn()} />);
const submit = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name }));
const sentBody = () => mocks.move.mutate.mock.calls[0][0].body as Record<string, unknown>;
const stageBox = () => screen.getByRole("combobox", { name: /New stage/ });

describe("MoveDialog with custom stages (T-2456a)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.role = "MANAGER";
    mocks.rules = undefined;
    mocks.custom = [custom("c1", "INTERVIEW_SCHEDULED", "Client round 2"), custom("c3", "SCREENING", "HR call"), custom("c9", "SELECTED", "Offer made")];
  });
  afterEach(cleanup);

  it("a drop on a custom column of another stage moves there with its id", () => {
    open({ submission: sub("SCREENING"), to: "INTERVIEW_SCHEDULED", customStageId: "c1" });
    expect(stageBox().textContent).toBe("Interview scheduled · Client round 2");
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "INTERVIEW_SCHEDULED", customStageId: "c1", status: null });
  });

  it("a drop on a base column sends customStageId null", () => {
    open({ submission: sub("INTERVIEW_SCHEDULED", { customStage: { id: "c1", label: "Client round 2" } }), to: "SELECTED", customStageId: null });
    expect(stageBox().textContent).toBe("Selected");
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "SELECTED", customStageId: null });
  });

  it("a move from the menu without a column lands in the base column", () => {
    open({ submission: sub("INTERESTED"), to: "SCREENING" });
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "SCREENING", customStageId: null });
  });

  it("a column change within a stage with statuses keeps the status (no status sent)", () => {
    open({ submission: sub("SCREENING", { status: "TELEPHONIC_DONE" }), to: "SCREENING", customStageId: "c3" });
    expect(screen.getByRole("heading", { name: /^Move Deepa Rao/ })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Status/ }).textContent).toBe("Keep the current status");
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "SCREENING", customStageId: "c3" });
    expect("status" in sentBody()).toBe(false);
  });

  it("back to the base column of the own stage sends null and keeps the status", () => {
    open({ submission: sub("SCREENING", { status: "TELEPHONIC_DONE", customStage: { id: "c3", label: "HR call" } }), to: "SCREENING", customStageId: null });
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "SCREENING", customStageId: null });
    expect("status" in sentBody()).toBe(false);
  });

  it("a status change in a custom column stays in that column", () => {
    open({ submission: sub("SCREENING", { customStage: { id: "c3", label: "HR call" } }), to: "SCREENING" });
    expect(screen.getByRole("heading", { name: /Change status of/ })).toBeTruthy();
    expect(screen.getByText(/Now at Screening · HR call/)).toBeTruthy();
    submit("Change status");
    expect(sentBody()).toMatchObject({ stage: "SCREENING", customStageId: "c3", status: "TELEPHONIC_DONE" });
  });

  it("a stage without statuses opened on itself starts on another of its columns", () => {
    mocks.custom = [custom("v1", "CV_SUBMITTED", "Sent to HR")];
    open({ submission: sub("CV_SUBMITTED"), to: "CV_SUBMITTED" });
    expect(stageBox().textContent).toBe("CV submitted · Sent to HR");
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "CV_SUBMITTED", customStageId: "v1" });
  });

  it("a column change does not ask for the stage's note rule", () => {
    mocks.rules = STAGES.map((stage): PipelineStageRule => ({ ...defaultStageRule(stage), requiredChecks: stage === "SCREENING" ? ["NOTE", "RESUME"] : [] }));
    const first = open({ submission: sub("SCREENING", { status: "TELEPHONIC_DONE" }), to: "SCREENING", customStageId: "c3" });
    expect(screen.getByLabelText(/Note/).getAttribute("aria-required")).toBe("false");
    expect(screen.queryByText(/needs:/)).toBeNull();
    first.unmount();
    open({ submission: sub("INTERESTED"), to: "SCREENING", customStageId: "c3" });
    expect(screen.getByLabelText(/Note/).getAttribute("aria-required")).toBe("true");
    expect(screen.getByText(/needs:/)).toBeTruthy();
  });

  it("a switched-off stage's custom column is not offered; the pick falls back", () => {
    mocks.rules = STAGES.map((stage): PipelineStageRule => ({ ...defaultStageRule(stage), enabled: stage !== "INTERVIEW_SCHEDULED" }));
    open({ submission: sub("SCREENING"), to: "INTERVIEW_SCHEDULED", customStageId: "c1" });
    expect(stageBox().textContent).not.toContain("Client round 2");
  });

  it("a Recruiter's request to a custom column of Selected asks for the base stage, with no custom stage", () => {
    mocks.role = "RECRUITER";
    open({ submission: sub("INTERVIEW_COMPLETED"), to: "SELECTED", customStageId: "c9" });
    expect(stageBox().textContent).toBe("Selected");
    submit("Ask for approval");
    expect(mocks.ask.mutate.mock.calls[0][0]).toMatchObject({ submissionId: "s1", stage: "SELECTED", status: null });
    expect("customStageId" in mocks.ask.mutate.mock.calls[0][0]).toBe(false);
    expect(mocks.move.mutate).not.toHaveBeenCalled();
  });
});

describe("MoveDialog drop day of a request (T-2513)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.role = "RECRUITER";
    mocks.rules = undefined;
    mocks.custom = [];
  });
  afterEach(cleanup);
  const asked = () => mocks.ask.mutate.mock.calls[0][0] as Record<string, unknown>;

  it("asks the day a joined candidate left, today by default and never later, and sends the day picked", () => {
    open({ submission: sub("JOINED", { joiningDate: "2026-11-01" }), to: "DROPPED" });
    const day = screen.getByLabelText(/Day they left/) as HTMLInputElement;
    expect(day.value).toBe(todayInIndia());
    expect(day.max).toBe(todayInIndia());
    expect(day.required).toBe(true);
    expect(screen.getByText(/The move to Dropped needs approval from Deepa Manager, the client's Manager\./)).toBeTruthy();
    fireEvent.change(day, { target: { value: "2026-11-29" } });
    submit("Ask for approval");
    expect(asked()).toMatchObject({ stage: "DROPPED", droppedOn: "2026-11-29" });
  });

  it("asks the day a candidate with a joining date did not join, and names who decides", () => {
    open({ submission: sub("SELECTED", { joiningDate: "2026-12-01" }), to: "DROPPED" });
    expect(screen.getByLabelText(/Day they did not join/)).toBeTruthy();
    expect(screen.getByText(/Deepa, the onboarding owner, or the client's Manager\./)).toBeTruthy();
    submit("Ask for approval");
    expect(asked()).toMatchObject({ stage: "DROPPED", droppedOn: todayInIndia() });
  });

  it("asks no day for a candidate with no joining date, or for Selected", () => {
    open({ submission: sub("SCREENING"), to: "DROPPED" });
    expect(screen.queryByLabelText(/Day they/)).toBeNull();
    submit("Ask for approval");
    expect("droppedOn" in asked()).toBe(false);
    cleanup();
    open({ submission: sub("SCREENING", { joiningDate: "2026-12-01" }), to: "SELECTED" });
    expect(screen.queryByLabelText(/Day they/)).toBeNull();
  });

  it("a Team Lead's move to Selected is a request that names the client's Manager, or the Owner when there is none (T-2516)", () => {
    mocks.role = "TL";
    open({ submission: sub("INTERVIEW_COMPLETED"), to: "SELECTED" });
    expect(screen.getByRole("heading", { name: /^Ask to move/ })).toBeTruthy();
    submit("Ask for approval");
    expect(asked()).toMatchObject({ stage: "SELECTED" });
    expect(mocks.move.mutate).not.toHaveBeenCalled();
    const { onSuccess } = mocks.ask.mutate.mock.calls[0][1] as { onSuccess: (saved: unknown) => void };
    const saved = { toStage: "SELECTED", submission: { candidate: { name: "Deepa Rao" } } };
    act(() => onSuccess({ ...saved, approver: { id: "u8", name: "Deepa Manager" } }));
    expect(toast.success).toHaveBeenLastCalledWith("Asked Deepa Manager to move Deepa Rao to Selected. Waiting for approval.");
    act(() => onSuccess({ ...saved, approver: null }));
    expect(toast.success).toHaveBeenLastCalledWith("Asked the Owner to move Deepa Rao to Selected. Waiting for approval.");
    cleanup();
    open({ submission: sub("INTERVIEW_COMPLETED", { stageApprover: null }), to: "SELECTED" });
    expect(screen.getByText(/needs approval from the Owner\./)).toBeTruthy();
  });

  it("asks no day on a direct move", () => {
    mocks.role = "MANAGER";
    open({ submission: sub("JOINED", { joiningDate: "2026-11-01" }), to: "DROPPED" });
    expect(screen.queryByLabelText(/Day they/)).toBeNull();
  });
});

describe("MoveDialog client form prompt (T-2465)", () => {
  const field = (id: string, label: string, required: boolean) => ({ id, label, type: "TEXT", options: [], required, position: 0 });
  const answer = (fieldId: string, label: string, value: string) => ({ fieldId, label, type: "TEXT", value });
  const fields = [field("f1", "Qualification", true), field("f2", "Reference by", false), field("f3", "DOB", true)];

  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.role = "MANAGER";
    mocks.rules = undefined;
    mocks.custom = [];
  });
  afterEach(cleanup);

  it("names the required fields the stored answers lack when an interview is booked, and sends the move for the API to decide", () => {
    open({
      submission: sub("INTERVIEW_SCHEDULED", { clientFields: fields, clientFieldAnswers: [answer("f1", "Qualification", "B.Com")] }),
      to: "INTERVIEW_SCHEDULED",
    });
    expect(screen.getByText(/The client form is missing DOB\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fill client form" })).toBeTruthy();
    submit("Change status");
    expect(sentBody()).toMatchObject({ stage: "INTERVIEW_SCHEDULED", status: "PROCEED_FOR_INTERVIEW" });
    expect(mocks.update.mutate).not.toHaveBeenCalled();
  });

  it("opens the client form from the prompt", () => {
    open({ submission: sub("INTERVIEW_SCHEDULED", { clientFields: fields, clientFieldAnswers: [] }), to: "INTERVIEW_SCHEDULED" });
    expect(screen.getByText(/The client form is missing Qualification, DOB\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fill client form" }));
    expect(screen.getByRole("heading", { name: "Fill client form" })).toBeTruthy();
    expect(screen.getByLabelText(/Qualification/)).toBeTruthy();
  });

  it("does not prompt when every required field is answered, or the client asks nothing", () => {
    open({
      submission: sub("INTERVIEW_SCHEDULED", {
        clientFields: fields,
        clientFieldAnswers: [answer("f1", "Qualification", "B.Com"), answer("f3", "DOB", "2000-01-01")],
      }),
      to: "INTERVIEW_SCHEDULED",
    });
    expect(screen.queryByText(/The client form is missing/)).toBeNull();
    cleanup();
    open({ submission: sub("INTERVIEW_SCHEDULED", { clientFields: [], clientFieldAnswers: [] }), to: "INTERVIEW_SCHEDULED" });
    expect(screen.queryByText(/The client form is missing/)).toBeNull();
  });

  it("opens the client form when the API refuses the booking for missing answers, with the API sentence (T-2479)", () => {
    open({
      submission: sub("INTERVIEW_SCHEDULED", { clientFields: fields, clientFieldAnswers: [answer("f1", "Qualification", "B.Com")] }),
      to: "INTERVIEW_SCHEDULED",
    });
    submit("Change status");
    const sentence = 'This client needs "DOB" before an interview can be booked. Fill in the client form.';
    const { onError } = mocks.move.mutate.mock.calls[0][1] as { onError: (e: unknown) => void };
    act(() => onError(new ApiError(409, [sentence], "CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW")));
    expect(toast.error).toHaveBeenCalledWith(sentence);
    expect(screen.getByRole("heading", { name: "Fill client form" })).toBeTruthy();
  });

  it("only toasts any other refusal", () => {
    open({ submission: sub("INTERVIEW_SCHEDULED", { clientFields: fields, clientFieldAnswers: [] }), to: "INTERVIEW_SCHEDULED" });
    submit("Change status");
    const { onError } = mocks.move.mutate.mock.calls[0][1] as { onError: (e: unknown) => void };
    act(() => onError(new ApiError(409, ["Someone else moved it."])));
    expect(toast.error).toHaveBeenCalledWith("Someone else moved it.");
    expect(screen.queryByRole("heading", { name: "Fill client form" })).toBeNull();
  });

  it("does not prompt on a move that books no interview", () => {
    open({ submission: sub("INTERESTED", { clientFields: fields, clientFieldAnswers: [] }), to: "SCREENING" });
    expect(screen.queryByText(/The client form is missing/)).toBeNull();
  });

  it("prompts on a move that skips the booking, from before Interview scheduled past the interview (T-2535)", () => {
    const gap = { clientFields: fields, clientFieldAnswers: [], missingCandidateDetails: ["email"] };
    open({ submission: sub("INTERESTED", gap), to: "INTERVIEW_COMPLETED" });
    expect(screen.getByText(/missing Qualification, DOB\. The client form needs the candidate's email\. Fill it in before this move\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fill client form" })).toBeTruthy();
    cleanup();
    open({ submission: sub("INTERVIEW_SCHEDULED", gap), to: "INTERVIEW_COMPLETED" });
    expect(screen.queryByRole("button", { name: "Fill client form" })).toBeNull();
  });

  it("tells to move a dropped candidate with no interview back first, with no form to open (T-2535)", () => {
    const dropped = { hasInterviewRound: false, clientFields: fields };
    open({ submission: sub("DROPPED", dropped), to: "SELECTED" });
    expect(screen.getByText(DROPPED_CLIENT_FORM_MESSAGE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Fill client form" })).toBeNull();
    cleanup();
    open({ submission: sub("DROPPED", { ...dropped, hasInterviewRound: true }), to: "SELECTED" });
    expect(screen.queryByText(DROPPED_CLIENT_FORM_MESSAGE)).toBeNull();
  });

  it("opens the client form when a request is refused for it (T-2535)", () => {
    mocks.role = "RECRUITER";
    open({ submission: sub("INTERESTED", { clientFields: fields }), to: "SELECTED" });
    expect(screen.getByText(/Fill it in before this move/)).toBeTruthy();
    submit("Ask for approval");
    const { onError } = mocks.ask.mutate.mock.calls[0][1] as { onError: (e: unknown) => void };
    act(() => onError(new ApiError(409, ["Fill in the client form."], "CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW")));
    expect(screen.getByRole("heading", { name: "Fill client form" })).toBeTruthy();
  });
});

describe("MoveDialog into Interview scheduled with no round booked (T-2509)", () => {
  const unbooked = (stage: Stage, extra: Record<string, unknown> = {}) => sub(stage, { hasInterviewRound: false, clientFields: [], clientFieldAnswers: [], ...extra });
  const statusBox = () => screen.getByRole("combobox", { name: /Status/ });

  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.role = "RECRUITER";
    mocks.rules = undefined;
    mocks.custom = [custom("c1", "INTERVIEW_SCHEDULED", "Client round 2")];
  });
  afterEach(cleanup);

  it.each([null, "c1"])("presets Proceed for interview, asks for the date and the client form, and books (custom stage %s)", (customStageId) => {
    const clientFields = [{ id: "f1", label: "Qualification", type: "TEXT", options: [], required: true, position: 0 }];
    open({ submission: unbooked("SCREENING", { clientFields }), to: "INTERVIEW_SCHEDULED", customStageId });
    expect(statusBox().textContent).toBe("Proceed for interview");
    expect(screen.getByText("No interview is booked yet, so this move books one.")).toBeTruthy();
    expect(screen.getByText(/The client form is missing Qualification\./)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Interview date/), { target: { value: "2026-12-30" } });
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "INTERVIEW_SCHEDULED", customStageId, status: "PROCEED_FOR_INTERVIEW" });
    // 10:00 in India.
    expect(sentBody().interviewAt).toBe("2026-12-30T04:30:00.000Z");
  });

  it("offers no other status", () => {
    open({ submission: unbooked("DROPPED"), to: "INTERVIEW_SCHEDULED" });
    fireEvent.click(statusBox());
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Proceed for interview"]);
  });

  it("presets nothing when a round stands, or for another stage", () => {
    open({ submission: sub("DROPPED"), to: "INTERVIEW_SCHEDULED" });
    expect(statusBox().textContent).toBe("No status");
    expect(screen.queryByLabelText(/Interview date/)).toBeNull();
    submit("Move");
    expect(sentBody()).toMatchObject({ status: null });
    expect("interviewAt" in sentBody()).toBe(false);
    cleanup();
    open({ submission: unbooked("INTERESTED"), to: "SCREENING" });
    expect(statusBox().textContent).toBe("No status");
  });
});

describe("MoveDialog back to Joined after a drop (T-2541, D-22541)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.rules = undefined;
    mocks.custom = [];
  });
  afterEach(cleanup);
  const dropped = (extra: Record<string, unknown> = {}) => sub("DROPPED", { joiningDate: "2026-11-01", hasJoined: true, ...extra });

  it("a Team Lead asks the onboarding owner or the client's Manager, with no drop day", () => {
    mocks.role = "TL";
    open({ submission: dropped(), to: "JOINED" });
    expect(screen.getByRole("heading", { name: /^Ask to move/ })).toBeTruthy();
    expect(screen.getByText(/The move to Joined needs approval from Deepa, the onboarding owner, or the client's Manager\./)).toBeTruthy();
    expect(screen.queryByLabelText(/Day they/)).toBeNull();
    submit("Ask for approval");
    expect(mocks.ask.mutate.mock.calls[0][0]).toMatchObject({ submissionId: "s1", stage: "JOINED" });
    expect(mocks.move.mutate).not.toHaveBeenCalled();
  });

  it("the client's Manager and a Team Lead who owns the onboarding move directly", () => {
    mocks.role = "MANAGER";
    open({ submission: dropped(), to: "JOINED" });
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "JOINED" });
    cleanup();
    mocks.role = "TL";
    open({ submission: dropped({ confirmsJoined: true }), to: "JOINED" });
    submit("Move");
    expect(mocks.move.mutate).toHaveBeenCalledTimes(2);
    expect(mocks.ask.mutate).not.toHaveBeenCalled();
  });
});

describe("MoveDialog back from Dropped before Selected (T-2547, D-22547)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.rules = undefined;
    mocks.custom = [];
  });
  afterEach(cleanup);
  const dropped = (hasJoined: boolean) => sub("DROPPED", { joiningDate: "2026-11-01", hasJoined });

  it.each(["RECRUITER", "TL"])("a %s asks the client's Manager for someone who had joined, and moves anyone else", (role) => {
    mocks.role = role;
    const first = open({ submission: dropped(true), to: "SCREENING" });
    expect(screen.getByText(/needs approval from Deepa Manager, the client's Manager/)).toBeTruthy();
    expect(screen.queryByLabelText(/Day they/)).toBeNull();
    submit("Ask for approval");
    expect(mocks.ask.mutate.mock.calls[0][0]).toMatchObject({ submissionId: "s1", stage: "SCREENING" });
    expect(mocks.move.mutate).not.toHaveBeenCalled();
    first.unmount();
    open({ submission: dropped(false), to: "SCREENING" });
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "SCREENING" });
  });

  it("the client's Manager moves directly", () => {
    mocks.role = "MANAGER";
    open({ submission: dropped(true), to: "SCREENING" });
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "SCREENING" });
  });
});

describe("MoveDialog back from Selected or Joined (T-2526, D-22523)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.rules = undefined;
    mocks.custom = [];
  });
  afterEach(cleanup);
  const askBody = () => mocks.ask.mutate.mock.calls[0][0] as Record<string, unknown>;

  it.each(["RECRUITER", "TL"])("a %s asks the client's Manager for it", (role) => {
    mocks.role = role;
    open({ submission: sub("JOINED", { joiningDate: "2026-12-01" }), to: "CV_SUBMITTED" });
    expect(screen.getByText(/needs approval from Deepa Manager, the client's Manager/)).toBeTruthy();
    expect(screen.queryByLabelText(/Day they/)).toBeNull();
    submit("Ask for approval");
    expect(askBody()).toMatchObject({ submissionId: "s1", stage: "CV_SUBMITTED" });
    expect(mocks.move.mutate).not.toHaveBeenCalled();
  });

  it("the client's Manager moves directly", () => {
    mocks.role = "MANAGER";
    open({ submission: sub("SELECTED"), to: "CV_SUBMITTED" });
    submit("Move");
    expect(sentBody()).toMatchObject({ stage: "CV_SUBMITTED" });
  });

  it("a request to Interview scheduled books nothing: it needs a round that stands", () => {
    mocks.role = "RECRUITER";
    const first = open({ submission: sub("SELECTED"), to: "INTERVIEW_SCHEDULED" });
    expect(screen.queryByLabelText(/Interview date/)).toBeNull();
    submit("Ask for approval");
    expect(askBody()).toMatchObject({ stage: "INTERVIEW_SCHEDULED", status: null });
    first.unmount();
    open({ submission: sub("SELECTED", { hasInterviewRound: false }), to: "INTERVIEW_SCHEDULED" });
    expect(screen.getByText(/No interview is booked/)).toBeTruthy();
    expect(screen.queryByLabelText(/Interview date/)).toBeNull();
    expect((screen.getByRole("button", { name: "Ask for approval" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
