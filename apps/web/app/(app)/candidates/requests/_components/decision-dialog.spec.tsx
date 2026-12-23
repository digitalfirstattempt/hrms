// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DecisionDialog } from "./decision-dialog";
import type { StageRequest, StageRequestAction } from "./queries";

const change = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false, isError: false, error: null as unknown }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => `Stage ${s}` }));
vi.mock("./queries", () => ({ useChangeStageRequest: () => change }));

function request(over: Partial<StageRequest> = {}): StageRequest {
  return {
    id: "r1",
    rejectionReason: null,
    submission: {
      id: "s1",
      stage: "INTERVIEW_COMPLETED",
      candidate: { id: "c1", code: 7, name: "Deepa", currentCompany: null },
      requirement: { id: "q1", code: 3, title: "Sales lead", client: { id: "cl1", code: 1, name: "Deepa Textiles" } },
    },
    fromStage: "INTERVIEW_COMPLETED",
    toStage: "SELECTED",
    toStatus: null,
    droppedOn: null,
    status: "PENDING",
    requestedBy: { id: "u1", name: "Deepa Recruiter", role: "RECRUITER" },
    approver: { id: "u2", name: "Deepa Lead" },
    requestedAt: "2026-11-06T10:00:00.000Z",
    note: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    canDecide: true,
    canCancel: false,
    ...over,
  } as StageRequest;
}

const onOpenChange = vi.fn();

function open(action: StageRequestAction, req: StageRequest = request()) {
  return render(<DecisionDialog decision={{ request: req, action }} onOpenChange={onOpenChange} />);
}

beforeEach(() => {
  installDomPolyfills();
  change.mutate.mockReset();
  change.isPending = false;
  change.isError = false;
  change.error = null;
  toast.success.mockReset();
  onOpenChange.mockReset();
});
afterEach(cleanup);

describe("DecisionDialog closed", () => {
  it("renders nothing when there is no decision", () => {
    render(<DecisionDialog decision={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("DecisionDialog copy per action", () => {
  it.each([
    ["approve", "Approve Deepa", "Approve and move", "Optional. The person who asked sees it.", "Note"],
    ["reject", "Reject Deepa", "Reject", "Needed. The person who asked sees why.", "Reason"],
    ["cancel", "Cancel Deepa", "Cancel request", "Optional.", "Note"],
  ] as const)("%s shows its title, button, hint and note label", (action, title, button, hint, label) => {
    open(action);
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.getByRole("button", { name: button })).toBeTruthy();
    expect(screen.getByText(hint)).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(`^${label}`))).toBeTruthy();
  });

  it("marks the note required only for reject", () => {
    open("reject");
    expect(screen.getByText("Reason").parentElement?.textContent).toMatch(/\*|required/i);
    cleanup();
    open("approve");
    expect(screen.getByText("Note").parentElement?.textContent).not.toMatch(/\*|required/i);
  });

  it("describes the move, the asker and the asker's note", () => {
    open("approve", request({ note: "Client confirmed." }));
    expect(screen.getByText(/Stage INTERVIEW_COMPLETED → Stage SELECTED/)).toBeTruthy();
    expect(screen.getByText(/asked by Deepa Recruiter/)).toBeTruthy();
    expect(screen.getByText(/“Client confirmed\.”/)).toBeTruthy();
  });

  it("ends the description with a full stop and no quote when the asker left no note", () => {
    open("approve");
    const text = screen.getByText(/asked by Deepa Recruiter/).textContent ?? "";
    expect(text.endsWith("asked by Deepa Recruiter.")).toBe(true);
    expect(text).not.toContain("“");
  });

  it("shows the approver the drop day of a drop, and none for another move (T-2513)", () => {
    open("approve", request({ fromStage: "JOINED", toStage: "DROPPED", droppedOn: "2026-11-29" }));
    expect(screen.getByText(/asked by/).textContent).toContain("Drop day: 29 Nov 2026.");
    cleanup();
    open("approve");
    expect(screen.getByText(/asked by/).textContent).not.toContain("Drop day");
  });

  it("shows the target status label when the request has one", () => {
    open("approve", request({ toStage: "INTERVIEW_COMPLETED", toStatus: "SELECTED_HOLD" }));
    expect(screen.getByText(/\(Selected hold\)/)).toBeTruthy();
  });

  it("shows no status bracket when the request has no status", () => {
    open("approve");
    expect(screen.getByText(/asked by/).textContent).not.toContain("(");
  });
});

describe("DecisionDialog submit", () => {
  it("refuses a reject without a reason and never calls the API", async () => {
    const user = userEvent.setup();
    open("reject");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.getByText("Give a reason for rejecting.")).toBeTruthy();
    expect(change.mutate).not.toHaveBeenCalled();
  });

  it("refuses a reject whose reason is only spaces", async () => {
    const user = userEvent.setup();
    open("reject");
    await user.type(screen.getByLabelText(/^Reason/), "   ");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.getByText("Give a reason for rejecting.")).toBeTruthy();
    expect(change.mutate).not.toHaveBeenCalled();
  });

  it("sends a reject with the trimmed reason and clears the earlier error", async () => {
    const user = userEvent.setup();
    open("reject");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.getByText("Give a reason for rejecting.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Reason/), "  Client not ready.  ");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.queryByText("Give a reason for rejecting.")).toBeNull();
    expect(change.mutate).toHaveBeenCalledTimes(1);
    expect(change.mutate.mock.calls[0]![0]).toEqual({ id: "r1", action: "reject", note: "Client not ready." });
  });

  it("sends an approve with an empty note", async () => {
    const user = userEvent.setup();
    open("approve");
    await user.click(screen.getByRole("button", { name: "Approve and move" }));
    expect(change.mutate.mock.calls[0]![0]).toEqual({ id: "r1", action: "approve", note: "" });
  });

  it("sends an approve with a typed note", async () => {
    const user = userEvent.setup();
    open("approve");
    await user.type(screen.getByLabelText(/^Note/), "Go ahead.");
    await user.click(screen.getByRole("button", { name: "Approve and move" }));
    expect(change.mutate.mock.calls[0]![0]).toEqual({ id: "r1", action: "approve", note: "Go ahead." });
  });

  it("sends a cancel with an empty note", async () => {
    const user = userEvent.setup();
    open("cancel");
    await user.click(screen.getByRole("button", { name: "Cancel request" }));
    expect(change.mutate.mock.calls[0]![0]).toEqual({ id: "r1", action: "cancel", note: "" });
  });

  it.each([
    ["approve", "approved", "Approve and move"],
    ["reject", "rejected", "Reject"],
    ["cancel", "cancelled", "Cancel request"],
  ] as const)("on success of %s toasts the candidate name and closes the dialog", async (action, done, button) => {
    const user = userEvent.setup();
    change.mutate.mockImplementation((_vars: unknown, options: { onSuccess: (saved: StageRequest) => void }) => options.onSuccess(request()));
    open(action);
    if (action === "reject") await user.type(screen.getByLabelText(/^Reason/), "No.");
    await user.click(screen.getByRole("button", { name: button }));
    expect(toast.success).toHaveBeenCalledWith(`Request for Deepa ${done}.`);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("stays open and toasts nothing until the API answers", async () => {
    const user = userEvent.setup();
    open("approve");
    await user.click(screen.getByRole("button", { name: "Approve and move" }));
    expect(toast.success).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("closes through the Close button without calling the API", async () => {
    const user = userEvent.setup();
    open("approve");
    // The dialog's corner X is also named Close; the footer button is the one with no icon.
    const footerClose = screen.getAllByRole("button", { name: "Close" }).find((b) => b.querySelector("svg") === null)!;
    await user.click(footerClose);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(change.mutate).not.toHaveBeenCalled();
  });
});

describe("DecisionDialog pending and error", () => {
  it.each([
    ["approve", "Approving…"],
    ["reject", "Rejecting…"],
    ["cancel", "Cancelling…"],
  ] as const)("while %s runs the button is disabled and reads %s", (action, label) => {
    change.isPending = true;
    open(action);
    const button = screen.getByRole("button", { name: label }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("enables the button when nothing is running", () => {
    open("approve");
    expect((screen.getByRole("button", { name: "Approve and move" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows the API's sentence when the decision fails", () => {
    change.isError = true;
    change.error = new ApiError(409, ["This request was already decided."]);
    open("approve");
    expect(screen.getByRole("alert").textContent).toContain("This request was already decided.");
  });

  it("shows no error note when nothing failed", () => {
    open("approve");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
