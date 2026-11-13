// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Feedback } from "./queries";
import { ReviewFeedbackSheet } from "./review-feedback-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useReviewFeedback: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let review: Mutation;
const onOpenChange = vi.fn();
const feedback = { id: "f1", date: "2026-11-12", body: "10 calls", author: { name: "Deepa" } } as unknown as Feedback;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  review = { mutate: vi.fn(), isPending: false, isError: false, error: null };
  q.useReviewFeedback.mockReturnValue(review);
});
afterEach(cleanup);

describe("ReviewFeedbackSheet", () => {
  it("stays closed without feedback", () => {
    render(<ReviewFeedbackSheet feedback={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the author, the day and the update, and sends a trimmed reply", async () => {
    const user = userEvent.setup();
    render(<ReviewFeedbackSheet feedback={feedback} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Deepa, Thu, 12 Nov, 2026")).toBeTruthy();
    expect(screen.getByText("10 calls")).toBeTruthy();
    await user.type(screen.getByLabelText("Reply"), "  Good work  ");
    await user.click(screen.getByRole("button", { name: "Mark reviewed" }));
    expect(review.mutate.mock.calls[0][0]).toEqual({ id: "f1", body: { reply: "Good work" } });
    review.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Deepa's feedback is marked reviewed.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends a null reply when left empty", async () => {
    const user = userEvent.setup();
    render(<ReviewFeedbackSheet feedback={feedback} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Mark reviewed" }));
    expect(review.mutate.mock.calls[0][0]).toEqual({ id: "f1", body: { reply: null } });
  });

  it("closes on Cancel", async () => {
    const user = userEvent.setup();
    render(<ReviewFeedbackSheet feedback={feedback} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's sentence and disables the button while saving", () => {
    review.isError = true;
    review.isPending = true;
    review.error = new ApiError(403, ["This is not your team's feedback."]);
    render(<ReviewFeedbackSheet feedback={feedback} onOpenChange={onOpenChange} />);
    expect(screen.getByText("This is not your team's feedback.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
