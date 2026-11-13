// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SendFeedbackSheet } from "./send-feedback-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useSendFeedback: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let send: Mutation;
const onOpenChange = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  send = { mutate: vi.fn(), isPending: false, isError: false, error: null };
  q.useSendFeedback.mockReturnValue(send);
});
afterEach(cleanup);

describe("SendFeedbackSheet", () => {
  it("renders nothing while closed", () => {
    render(<SendFeedbackSheet open={false} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends the update, toasts and closes", async () => {
    const user = userEvent.setup();
    render(<SendFeedbackSheet open onOpenChange={onOpenChange} />);
    await user.type(screen.getByLabelText(/^Today's update/), "12 calls, 3 CVs");
    await user.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(send.mutate.mock.calls[0][0]).toEqual({ body: "12 calls, 3 CVs" });
    send.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Feedback sent.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not send an empty update", async () => {
    const user = userEvent.setup();
    render(<SendFeedbackSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(send.mutate).not.toHaveBeenCalled();
  });

  it("closes on Cancel", async () => {
    const user = userEvent.setup();
    render(<SendFeedbackSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's 409 and disables the button while sending", () => {
    send.isError = true;
    send.isPending = true;
    send.error = new ApiError(409, ["You already sent feedback today."]);
    render(<SendFeedbackSheet open onOpenChange={onOpenChange} />);
    expect(screen.getByText("You already sent feedback today.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
