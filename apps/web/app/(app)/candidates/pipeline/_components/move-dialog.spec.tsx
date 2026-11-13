// @vitest-environment jsdom
import { MAX_PAGE_SIZE, PIPELINE_CHECK_LABEL, STAGE_LABEL, STAGES, type Stage } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MoveDialog, type MoveRequest } from "./move-dialog";

const queries = vi.hoisted(() => ({ useMoveSubmission: vi.fn(), useAskStageChange: vi.fn() }));
const reasons = vi.hoisted(() => ({ useRejectionReasons: vi.fn() }));
const config = vi.hoisted(() => ({ usePipelineConfig: vi.fn(), useStageName: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/app/(app)/settings/_components/rejection-reason-queries", () => reasons);
vi.mock("@/lib/pipeline-config", () => config);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

const [INTERESTED, CV_SUBMITTED, SCREENING] = STAGES;

const submission = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  stage: SCREENING,
  candidate: { id: "c1", name: "Deepa" },
  requirement: { id: "q1", title: "Backend engineer", client: { name: "Deepa Textiles" } },
  pendingRequest: null,
  ...over,
});

const rule = (stage: Stage, over: Record<string, unknown> = {}) => ({ stage, label: STAGE_LABEL[stage], enabled: true, allowedFrom: [], requiredChecks: [], ...over });

const move = { mutate: vi.fn(), isPending: false, isError: false, error: null as unknown };
const ask = { mutate: vi.fn(), isPending: false, isError: false, error: null as unknown };

type Opts = { role?: string; rules?: unknown[]; move?: Partial<typeof move>; ask?: Partial<typeof ask> };

function setup(request: MoveRequest | null, opts: Opts = {}) {
  session.useCurrentUser.mockReturnValue({ id: "me", role: opts.role ?? "MANAGER" });
  config.usePipelineConfig.mockReturnValue({ data: opts.rules ? { items: opts.rules } : undefined });
  queries.useMoveSubmission.mockReturnValue({ ...move, ...opts.move });
  queries.useAskStageChange.mockReturnValue({ ...ask, ...opts.ask });
  const onOpenChange = vi.fn();
  render(<MoveDialog request={request} onOpenChange={onOpenChange} />);
  return { user: userEvent.setup(), onOpenChange };
}

const req = (to: Stage, over: Record<string, unknown> = {}) => ({ submission: submission(over), to }) as unknown as MoveRequest;
const options = (call: unknown[][]) => call[0]?.[1] as { onSuccess: (saved: unknown) => void; onError?: (e: unknown) => void };

beforeEach(() => {
  installDomPolyfills();
  move.mutate = vi.fn();
  ask.mutate = vi.fn();
  reasons.useRejectionReasons.mockReset();
  reasons.useRejectionReasons.mockReturnValue({ data: { items: [{ id: "rr1", label: "Salary too high" }, { id: "rr2", label: "No show" }] } });
  toast.success.mockReset();
  toast.error.mockReset();
  config.useStageName.mockReturnValue((s: Stage) => STAGE_LABEL[s]);
});
afterEach(cleanup);

describe("MoveDialog, a direct move", () => {
  it("renders nothing without a request", () => {
    setup(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the candidate, the requirement, the client and the current stage", () => {
    setup(req(CV_SUBMITTED));
    expect(screen.getByRole("heading", { name: "Move Deepa" })).toBeTruthy();
    expect(screen.getByText(/Backend engineer · Deepa Textiles\. Now at Screening\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move" })).toBeTruthy();
  });

  it("moves with a trimmed note, toasts the new stage and closes", async () => {
    const { user, onOpenChange } = setup(req(CV_SUBMITTED));
    await user.type(screen.getByLabelText("Note"), "  Good fit  ");
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(move.mutate).toHaveBeenCalledWith({ id: "s1", body: { stage: CV_SUBMITTED, note: "Good fit", rejectionReasonId: null } }, expect.anything());
    options(move.mutate.mock.calls).onSuccess({ candidate: { name: "Deepa" }, stage: CV_SUBMITTED });
    expect(toast.success).toHaveBeenCalledWith(`Deepa moved to ${STAGE_LABEL[CV_SUBMITTED]}.`);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends a null note when none is typed", async () => {
    const { user } = setup(req(CV_SUBMITTED));
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(move.mutate).toHaveBeenCalledWith({ id: "s1", body: { stage: CV_SUBMITTED, note: null, rejectionReasonId: null } }, expect.anything());
    expect(ask.mutate).not.toHaveBeenCalled();
  });

  it("toasts the API's sentence when the move is refused", async () => {
    const { user } = setup(req(CV_SUBMITTED));
    await user.click(screen.getByRole("button", { name: "Move" }));
    options(move.mutate.mock.calls).onError?.(new ApiError(409, ["Already moved by someone else."]));
    expect(toast.error).toHaveBeenCalledWith("Already moved by someone else.");
  });

  it("shows the API's refusal in the dialog and a busy button while moving", () => {
    setup(req(CV_SUBMITTED), { move: { isPending: true, isError: true, error: new ApiError(400, ["Add a note."]) } });
    expect(screen.getByText("Add a note.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Moving…" })).toHaveProperty("disabled", true);
  });

  it("closes on Cancel without sending", async () => {
    const { user, onOpenChange } = setup(req(CV_SUBMITTED));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(move.mutate).not.toHaveBeenCalled();
  });

  it("changes the stage from the New stage select, and never lists the current stage", async () => {
    const { user } = setup(req(CV_SUBMITTED));
    await user.click(screen.getByRole("combobox", { name: /New stage/ }));
    const names = screen.getAllByRole("option").map((o) => o.textContent);
    expect(names).toEqual(STAGES.filter((s) => s !== SCREENING).map((s) => STAGE_LABEL[s]));
    await user.click(screen.getByRole("option", { name: STAGE_LABEL[INTERESTED] }));
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(move.mutate).toHaveBeenCalledWith({ id: "s1", body: { stage: INTERESTED, note: null, rejectionReasonId: null } }, expect.anything());
  });

  it("does not ask for rejection reasons unless the target is Dropped", () => {
    setup(req(CV_SUBMITTED));
    expect(reasons.useRejectionReasons).toHaveBeenCalledWith(1, MAX_PAGE_SIZE, false);
    expect(screen.queryByLabelText(/Rejection reason/)).toBeNull();
  });
});

describe("MoveDialog, dropping a candidate", () => {
  it("offers the rejection reasons and sends the chosen one", async () => {
    const { user } = setup(req("DROPPED"));
    expect(reasons.useRejectionReasons).toHaveBeenCalledWith(1, MAX_PAGE_SIZE, true);
    await user.click(screen.getByRole("combobox", { name: /Rejection reason/ }));
    await user.click(screen.getByRole("option", { name: "Salary too high" }));
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(move.mutate).toHaveBeenCalledWith({ id: "s1", body: { stage: "DROPPED", note: null, rejectionReasonId: "rr1" } }, expect.anything());
  });

  it("sends no reason when 'No reason given' stays chosen", async () => {
    const { user } = setup(req("DROPPED"));
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(move.mutate).toHaveBeenCalledWith({ id: "s1", body: { stage: "DROPPED", note: null, rejectionReasonId: null } }, expect.anything());
  });

  it("shows only 'No reason given' while the reasons have not loaded", async () => {
    reasons.useRejectionReasons.mockReturnValue({ data: undefined });
    const { user } = setup(req("DROPPED"));
    await user.click(screen.getByRole("combobox", { name: /Rejection reason/ }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["No reason given"]);
  });

  it("drops the chosen reason when the stage is changed away from Dropped", async () => {
    const { user } = setup(req("DROPPED"));
    await user.click(screen.getByRole("combobox", { name: /Rejection reason/ }));
    await user.click(screen.getByRole("option", { name: "No show" }));
    await user.click(screen.getByRole("combobox", { name: /New stage/ }));
    await user.click(screen.getByRole("option", { name: STAGE_LABEL[INTERESTED] }));
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(move.mutate).toHaveBeenCalledWith({ id: "s1", body: { stage: INTERESTED, note: null, rejectionReasonId: null } }, expect.anything());
  });
});

describe("MoveDialog, a Recruiter's request for approval", () => {
  it.each(["SELECTED", "JOINED", "DROPPED"] as const)("asks to move to %s instead of moving", async (to) => {
    const { user, onOpenChange } = setup(req(to), { role: "RECRUITER" });
    expect(screen.getByRole("heading", { name: "Ask to move Deepa" })).toBeTruthy();
    expect(screen.getByText(new RegExp(`Your Team Lead or Manager approves a move to ${STAGE_LABEL[to]}`))).toBeTruthy();
    await user.type(screen.getByLabelText("Reason"), " Ready ");
    await user.click(screen.getByRole("button", { name: "Ask for approval" }));
    expect(ask.mutate).toHaveBeenCalledWith({ submissionId: "s1", stage: to, note: "Ready", rejectionReasonId: null }, expect.anything());
    expect(move.mutate).not.toHaveBeenCalled();
    options(ask.mutate.mock.calls).onSuccess({ submission: { candidate: { name: "Deepa" } }, toStage: to });
    expect(toast.success).toHaveBeenCalledWith(`Asked to move Deepa to ${STAGE_LABEL[to]}. Waiting for approval.`);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends a null note and the chosen reason when asking to drop", async () => {
    const { user } = setup(req("DROPPED"), { role: "RECRUITER" });
    await user.click(screen.getByRole("combobox", { name: /Rejection reason/ }));
    await user.click(screen.getByRole("option", { name: "No show" }));
    await user.click(screen.getByRole("button", { name: "Ask for approval" }));
    expect(ask.mutate).toHaveBeenCalledWith({ submissionId: "s1", stage: "DROPPED", note: null, rejectionReasonId: "rr2" }, expect.anything());
  });

  it("still moves directly to a stage that needs no approval", async () => {
    const { user } = setup(req(CV_SUBMITTED), { role: "RECRUITER" });
    expect(screen.getByRole("heading", { name: "Move Deepa" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(move.mutate).toHaveBeenCalled();
    expect(ask.mutate).not.toHaveBeenCalled();
  });

  it("lets a Team Lead, Manager and Owner move to Selected directly", () => {
    for (const role of ["TL", "MANAGER", "BOSS"]) {
      setup(req("SELECTED"), { role });
      expect(screen.getByRole("heading", { name: "Move Deepa" })).toBeTruthy();
      cleanup();
    }
  });

  it("blocks a second request while one is already waiting", () => {
    setup(req("SELECTED", { pendingRequest: { toStage: "SELECTED" } }), { role: "RECRUITER" });
    expect(screen.getByText(`A request to move this candidate to ${STAGE_LABEL.SELECTED} is already waiting for approval.`)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ask for approval" })).toHaveProperty("disabled", true);
  });

  it("does not block a direct move because a request is waiting", () => {
    setup(req(CV_SUBMITTED, { pendingRequest: { toStage: "SELECTED" } }), { role: "RECRUITER" });
    expect(screen.queryByText(/already waiting for approval/)).toBeNull();
    expect(screen.getByRole("button", { name: "Move" })).toHaveProperty("disabled", false);
  });

  it("shows the API's refusal and a busy button while asking", () => {
    setup(req("SELECTED"), { role: "RECRUITER", ask: { isPending: true, isError: true, error: new ApiError(409, ["A request is already open."]) } });
    expect(screen.getByText("A request is already open.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Asking…" })).toHaveProperty("disabled", true);
  });
});

describe("MoveDialog under the agency's pipeline rules", () => {
  it("uses the agency's names for the stage", () => {
    setup(req(CV_SUBMITTED), { rules: [rule(SCREENING, { label: "Phone screen" })] });
    expect(screen.getByText(/Now at Phone screen\./)).toBeTruthy();
  });

  it("leaves out switched-off stages and stages not reachable from here", async () => {
    const { user } = setup(req(CV_SUBMITTED), {
      rules: [rule(INTERESTED, { enabled: false }), rule("JOINED", { allowedFrom: ["INTERESTED"] }), rule("SELECTED", { allowedFrom: [SCREENING] })],
    });
    await user.click(screen.getByRole("combobox", { name: /New stage/ }));
    const names = screen.getAllByRole("option").map((o) => o.textContent);
    expect(names).not.toContain(STAGE_LABEL[INTERESTED]);
    expect(names).not.toContain(STAGE_LABEL.JOINED);
    expect(names).toContain(STAGE_LABEL.SELECTED);
  });

  it("falls back to the first reachable stage when the dropped-on stage is off", async () => {
    const { user } = setup(req(INTERESTED), { rules: [rule(INTERESTED, { enabled: false })] });
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(move.mutate).toHaveBeenCalledWith({ id: "s1", body: { stage: CV_SUBMITTED, note: null, rejectionReasonId: null } }, expect.anything());
  });

  it("marks the note required when the stage's rule needs one", () => {
    setup(req(CV_SUBMITTED), { rules: [rule(CV_SUBMITTED, { requiredChecks: ["NOTE"] })] });
    expect(screen.getByLabelText(/Note/).getAttribute("aria-required")).toBe("true");
    expect(screen.queryByText(/needs:/)).toBeNull();
  });

  it("lists the other required checks as a warning", () => {
    setup(req(CV_SUBMITTED), { rules: [rule(CV_SUBMITTED, { requiredChecks: ["NOTE", "RESUME", "INTERVIEW"] })] });
    expect(screen.getByText(`${STAGE_LABEL[CV_SUBMITTED]} needs: ${PIPELINE_CHECK_LABEL.RESUME.toLowerCase()}, ${PIPELINE_CHECK_LABEL.INTERVIEW.toLowerCase()}.`)).toBeTruthy();
  });

  it("does not mark the note required without the rule", () => {
    setup(req(CV_SUBMITTED), { rules: [rule(CV_SUBMITTED)] });
    expect(screen.getByLabelText(/Note/).getAttribute("aria-required")).toBe("false");
  });
});
