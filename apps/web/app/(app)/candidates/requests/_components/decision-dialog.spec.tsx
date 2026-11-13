// @vitest-environment jsdom
import { STAGE_LABEL } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DecisionDialog, type Decision } from "./decision-dialog";

const queries = vi.hoisted(() => ({ useChangeStageRequest: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const config = vi.hoisted(() => ({ useStageName: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => config);

const request = {
  id: "r1",
  fromStage: "SCREENING",
  toStage: "SELECTED",
  note: "Cleared the round",
  requestedBy: { id: "u1", name: "Deepa Recruiter" },
  submission: { candidate: { name: "Deepa" } },
} as unknown as Decision["request"];

const mutate = vi.fn();

function setup(action: Decision["action"], state: { isPending?: boolean; error?: unknown } = {}, req = request) {
  queries.useChangeStageRequest.mockReturnValue({ mutate, isPending: state.isPending ?? false, isError: state.error !== undefined, error: state.error });
  const onOpenChange = vi.fn();
  render(<DecisionDialog decision={{ request: req, action }} onOpenChange={onOpenChange} />);
  return { user: userEvent.setup(), onOpenChange };
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  toast.success.mockReset();
  config.useStageName.mockReturnValue((s: keyof typeof STAGE_LABEL) => STAGE_LABEL[s]);
});
afterEach(cleanup);

describe("DecisionDialog", () => {
  it("renders nothing while there is no decision", () => {
    queries.useChangeStageRequest.mockReturnValue({ mutate, isPending: false, isError: false });
    render(<DecisionDialog decision={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the move and who asked, with their note", () => {
    setup("approve");
    expect(screen.getByRole("heading", { name: "Approve Deepa" })).toBeTruthy();
    expect(screen.getByText(/Screening → Selected · asked by Deepa Recruiter: “Cleared the round”/)).toBeTruthy();
  });

  it("ends the description with a full stop when the request has no note", () => {
    setup("approve", {}, { ...request, note: null } as unknown as Decision["request"]);
    expect(screen.getByText("Screening → Selected · asked by Deepa Recruiter.")).toBeTruthy();
  });

  it("approves with a trimmed optional note and toasts the outcome", async () => {
    const { user, onOpenChange } = setup("approve");
    await user.type(screen.getByLabelText("Note"), "  Welcome aboard  ");
    await user.click(screen.getByRole("button", { name: "Approve and move" }));
    expect(mutate).toHaveBeenCalledWith({ id: "r1", action: "approve", note: "Welcome aboard" }, expect.anything());
    const options = mutate.mock.calls[0]?.[1] as { onSuccess: (saved: unknown) => void };
    options.onSuccess({ submission: { candidate: { name: "Deepa" } } });
    expect(toast.success).toHaveBeenCalledWith("Request for Deepa approved.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("approves with an empty note when none is typed", async () => {
    const { user } = setup("approve");
    await user.click(screen.getByRole("button", { name: "Approve and move" }));
    expect(mutate).toHaveBeenCalledWith({ id: "r1", action: "approve", note: "" }, expect.anything());
  });

  it("will not reject without a reason and sends nothing", async () => {
    const { user } = setup("reject");
    expect(screen.getByLabelText(/Reason/)).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "   ");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.getByText("Give a reason for rejecting.")).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("rejects with the reason and clears the earlier complaint", async () => {
    const { user } = setup("reject");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.getByText("Give a reason for rejecting.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Not ready");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(mutate).toHaveBeenCalledWith({ id: "r1", action: "reject", note: "Not ready" }, expect.anything());
    expect(screen.queryByText("Give a reason for rejecting.")).toBeNull();
    const options = mutate.mock.calls[0]?.[1] as { onSuccess: (saved: unknown) => void };
    options.onSuccess({ submission: { candidate: { name: "Deepa" } } });
    expect(toast.success).toHaveBeenCalledWith("Request for Deepa rejected.");
  });

  it("cancels with an optional note", async () => {
    const { user } = setup("cancel");
    expect(screen.getByRole("heading", { name: "Cancel Deepa" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel request" }));
    expect(mutate).toHaveBeenCalledWith({ id: "r1", action: "cancel", note: "" }, expect.anything());
  });

  it("closes without sending when Close is pressed", async () => {
    const { user, onOpenChange } = setup("approve");
    await user.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mutate).not.toHaveBeenCalled();
  });

  it("shows the API's refusal and a busy button while the request runs", () => {
    setup("approve", { isPending: true, error: new ApiError(409, ["This request was already decided."]) });
    expect(screen.getByText("This request was already decided.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approving…" })).toHaveProperty("disabled", true);
  });

  it.each([
    ["reject", "Rejecting…"],
    ["cancel", "Cancelling…"],
  ] as const)("shows %s as busy", (action, label) => {
    setup(action, { isPending: true });
    expect(screen.getByRole("button", { name: label })).toHaveProperty("disabled", true);
  });
});
