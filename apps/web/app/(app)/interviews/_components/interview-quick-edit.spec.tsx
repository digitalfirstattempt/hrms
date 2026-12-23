// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InterviewQuickEdit } from "./interview-quick-edit";
import type { Interview } from "./queries";

const mocks = vi.hoisted(() => ({
  role: "MANAGER",
  mobile: false,
  mutate: vi.fn(),
  update: { isPending: false, isError: false, error: null as unknown },
  toast: { success: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", async () => {
  const { STAGE_LABEL } = await import("@fa/shared");
  return { useStageName: () => (stage: keyof typeof STAGE_LABEL) => STAGE_LABEL[stage] };
});
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mocks.mobile }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("./queries", () => ({ useUpdateInterview: () => ({ mutate: mocks.mutate, ...mocks.update }) }));

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "MANAGER";
  mocks.mobile = false;
  mocks.update = { isPending: false, isError: false, error: null };
  mocks.mutate.mockReset();
  mocks.mutate.mockImplementation((_vars: unknown, options?: { onSuccess?: () => void }) => options?.onSuccess?.());
  mocks.toast.success.mockReset();
});
afterEach(cleanup);

const interview = (over: Partial<Interview> = {}): Interview =>
  ({
    id: "i1",
    round: 2,
    status: "SCHEDULED",
    result: null,
    notes: null,
    submission: {
      id: "s1",
      stage: "INTERVIEW_SCHEDULED",
      candidate: { id: "c1", code: 7, name: "Deepa Rao" },
      confirmsJoined: false,
      decidesStage: mocks.role === "MANAGER",
      joiningDate: null,
      joiningConfirmer: { id: "u8", name: "Deepa Manager" },
      stageApprover: { id: "u8", name: "Deepa Manager" },
    },
    ...over,
  }) as unknown as Interview;

const triggerName = "Quick edit round 2 for Deepa Rao";
const trigger = () => screen.getByRole("button", { name: triggerName });
const status = () => screen.getByRole("combobox", { name: "Status" });
const remark = () => screen.getByRole("textbox", { name: "Remark" });
const reason = () => screen.getByRole("textbox", { name: /^Reason for/ }) as HTMLInputElement;
const save = () => screen.getByRole("button", { name: /^(Save|Saving…)$/ }) as HTMLButtonElement;

async function open(row: Interview = interview()) {
  const user = userEvent.setup();
  render(<InterviewQuickEdit interview={row} />);
  await user.click(trigger());
  return user;
}
async function choose(user: ReturnType<typeof userEvent.setup>, combobox: HTMLElement, option: string) {
  await user.click(combobox);
  await user.click(screen.getByRole("option", { name: option }));
}

describe("InterviewQuickEdit: opening", () => {
  it("has an icon trigger named after the round and the candidate, and is closed at first", () => {
    render(<InterviewQuickEdit interview={interview()} />);
    expect(trigger().getAttribute("aria-haspopup")).toBe("dialog");
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
  });

  it("opens on click with the row's own status, remark and no result field", async () => {
    await open(interview({ notes: "Call back Monday" }));
    expect(screen.getByRole("dialog", { name: triggerName })).toBeTruthy();
    expect(status().textContent).toBe("Scheduled");
    expect((remark() as HTMLTextAreaElement).value).toBe("Call back Monday");
    expect(remark().getAttribute("maxlength")).toBe("2000");
    expect(reason().getAttribute("maxlength")).toBe("500");
    expect(screen.queryByRole("combobox", { name: "Result" })).toBeNull();
  });

  it("opens with Enter on the trigger, closes on Esc and puts focus back on the trigger", async () => {
    const user = userEvent.setup();
    render(<InterviewQuickEdit interview={interview()} />);
    trigger().focus();
    await user.keyboard("{Enter}");
    expect(status()).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull());
    expect(document.activeElement).toBe(trigger());
  });

  it("closes on Cancel without saving", async () => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("starts from the stored values again each time it opens", async () => {
    const user = await open();
    await user.type(remark(), "Typed");
    await user.keyboard("{Escape}");
    await user.click(trigger());
    expect((remark() as HTMLTextAreaElement).value).toBe("");
  });
});

describe("InterviewQuickEdit: the result field", () => {
  it("appears only while the status is Completed, with the shared hint", async () => {
    const user = await open();
    expect(screen.queryByRole("combobox", { name: "Result" })).toBeNull();
    await choose(user, status(), "Completed");
    const result = screen.getByRole("combobox", { name: "Result" });
    expect(result.textContent).toBe("No result yet");
    expect(screen.getByText(/^Moves the candidate: Selected, Rejected/)).toBeTruthy();
    await choose(user, status(), "Not attended");
    expect(screen.queryByRole("combobox", { name: "Result" })).toBeNull();
  });

  it("lists the four results and no 'No result yet' once a result is stored", async () => {
    const user = await open(interview({ status: "COMPLETED", result: "HOLD" }));
    await user.click(screen.getByRole("combobox", { name: "Result" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Selected", "Rejected", "Not interested", "Hold"]);
  });

  it.each(["RECRUITER", "TL"])("says a %s's Selected result waits for the client's Manager (T-2516)", async (role) => {
    mocks.role = role;
    const user = await open();
    await choose(user, status(), "Completed");
    await choose(user, screen.getByRole("combobox", { name: "Result" }), "Selected");
    expect(screen.getByText("The candidate moves after approval from Deepa Manager, the client's Manager.")).toBeTruthy();
  });
});

describe("InterviewQuickEdit: the reason", () => {
  it("is not required and Save is off while nothing changed", async () => {
    await open();
    expect(reason().required).toBe(false);
    expect(save().disabled).toBe(true);
  });

  it("is required for an outcome status, naming it", async () => {
    const user = await open();
    await choose(user, status(), "Not attended");
    expect(reason().required).toBe(true);
    expect(screen.getByLabelText(/Reason for this status/)).toBeTruthy();
    expect(save().disabled).toBe(false);
  });

  it("is not required when going back to Scheduled", async () => {
    const user = await open(interview({ status: "NO_SHOW" }));
    await choose(user, status(), "Scheduled");
    expect(reason().required).toBe(false);
    expect(save().disabled).toBe(false);
  });

  it("is not required for Completed with a Selected result, but is for Rejected", async () => {
    const user = await open();
    await choose(user, status(), "Completed");
    expect(reason().required).toBe(true);
    await choose(user, screen.getByRole("combobox", { name: "Result" }), "Selected");
    expect(reason().required).toBe(false);
    await choose(user, screen.getByRole("combobox", { name: "Result" }), "Rejected");
    expect(reason().required).toBe(true);
    expect(screen.getByLabelText(/Reason for this result/)).toBeTruthy();
  });

  it("is required for a remark edit, and a trimmed-equal remark is no edit", async () => {
    const user = await open(interview({ notes: "Good" }));
    await user.type(remark(), " ");
    expect(reason().required).toBe(false);
    expect(save().disabled).toBe(true);
    await user.type(remark(), "er");
    expect(reason().required).toBe(true);
    expect(screen.getByLabelText(/Reason for the edit/)).toBeTruthy();
  });

  it("does not submit while the required reason is empty", async () => {
    const user = await open();
    await choose(user, status(), "Cancelled");
    await user.click(save());
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});

describe("InterviewQuickEdit: saving", () => {
  it("sends the changed fields for the right id, then toasts and closes", async () => {
    const user = await open();
    await choose(user, status(), "Not attended");
    await user.type(reason(), "Did not pick up");
    await user.click(save());
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({ id: "i1", body: { status: "NO_SHOW", note: "Did not pick up" } });
    expect(mocks.toast.success).toHaveBeenCalledWith("Interview updated.");
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull());
  });

  it("sends status, result and the reason together for a result", async () => {
    const user = await open();
    await choose(user, status(), "Completed");
    await choose(user, screen.getByRole("combobox", { name: "Result" }), "Rejected");
    await user.type(reason(), "Salary too high");
    await user.click(save());
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({ id: "i1", body: { status: "COMPLETED", result: "REJECTED", note: "Salary too high" } });
  });

  it("sends a Selected result with no reason", async () => {
    const user = await open();
    await choose(user, status(), "Completed");
    await choose(user, screen.getByRole("combobox", { name: "Result" }), "Selected");
    await user.click(save());
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({ id: "i1", body: { status: "COMPLETED", result: "SELECTED" } });
  });

  it("sends only the remark and the reason for a remark edit, never a time", async () => {
    const user = await open();
    await user.type(remark(), "Strong on SQL");
    await user.type(reason(), "Panel feedback");
    await user.click(save());
    const body = (mocks.mutate.mock.calls[0]![0] as { body: Record<string, unknown> }).body;
    expect(body).toEqual({ notes: "Strong on SQL", note: "Panel feedback" });
    expect(body).not.toHaveProperty("scheduledAt");
  });

  it("tells a Recruiter the move waits for approval", async () => {
    mocks.role = "RECRUITER";
    const user = await open();
    await choose(user, status(), "Completed");
    await choose(user, screen.getByRole("combobox", { name: "Result" }), "Selected");
    await user.click(save());
    expect(mocks.toast.success).toHaveBeenCalledWith("Interview updated. The move waits for approval from Deepa Manager, the client's Manager.");
  });

  it("shows the No show effect, and a Recruiter's asks", async () => {
    const user = await open();
    await choose(user, status(), "Not attended");
    expect(screen.getByText("Moves the candidate to Dropped / Not attended.")).toBeTruthy();
    cleanup();
    mocks.role = "RECRUITER";
    const again = await open();
    await choose(again, status(), "Not attended");
    expect(screen.getByText(/^The candidate moves to Dropped \/ Not attended after approval from Deepa Manager/)).toBeTruthy();
    await again.type(reason(), "No call");
    await again.click(save());
    expect(mocks.toast.success).toHaveBeenCalledWith(expect.stringContaining("waits for approval from Deepa Manager"));
  });

  it("disables Save and reads Saving… while the request runs", async () => {
    mocks.update = { isPending: true, isError: false, error: null };
    const user = await open();
    await choose(user, status(), "Cancelled");
    expect(save().textContent).toBe("Saving…");
    expect(save().disabled).toBe(true);
  });
});

describe("InterviewQuickEdit: errors", () => {
  it("shows the API's sentence next to the field it names", async () => {
    mocks.update = {
      isPending: false,
      isError: true,
      error: new ApiError(400, ["Give the reason for this edit."], undefined, { note: ["Give the reason for this edit."] }),
    };
    await open();
    expect(screen.getByText("Give the reason for this edit.").id).toBe("quick-i1-note-error");
    expect(reason().getAttribute("aria-invalid")).toBe("true");
  });

  it("shows the sheet's result rule in the form note when no field carries it", async () => {
    const sentence = "A result completes the interview: leave the status out or set it to Completed.";
    mocks.update = { isPending: false, isError: true, error: new ApiError(400, [sentence]) };
    await open();
    expect(screen.getByText(sentence).id).toBe("quick-i1-error");
  });

  it("shows a result sentence beside the Result field while it is shown", async () => {
    const sentence = "Give the reason for this result. Only Selected needs none.";
    mocks.update = { isPending: false, isError: true, error: new ApiError(400, [sentence], undefined, { result: [sentence] }) };
    const user = await open();
    await choose(user, status(), "Completed");
    expect(screen.getByText(sentence).id).toBe("quick-i1-result-error");
  });

  it("stays open when the save fails", async () => {
    mocks.mutate.mockImplementation(() => undefined);
    const user = await open();
    await choose(user, status(), "Cancelled");
    await user.type(reason(), "Client cancelled");
    await user.click(save());
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(status()).toBeTruthy();
  });
});

describe("InterviewQuickEdit: phones", () => {
  it("opens a bottom sheet under 768px with the same form", async () => {
    mocks.mobile = true;
    const user = await open();
    const sheet = screen.getByRole("dialog");
    expect(sheet.getAttribute("data-side")).toBe("bottom");
    expect(screen.getByText("Quick edit")).toBeTruthy();
    expect(screen.getByText("Round 2: Deepa Rao")).toBeTruthy();
    await choose(user, status(), "Cancelled");
    await user.type(reason(), "Client cancelled");
    await user.click(save());
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({ id: "i1", body: { status: "CANCELLED", note: "Client cancelled" } });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
