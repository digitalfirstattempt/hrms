// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { FollowUpSheet } from "./follow-up-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useCreateFollowUp: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("./candidate-picker", () => ({
  CandidatePicker: ({ value, onChange }: { value: { name: string } | null; onChange: (c: { id: string; code: number; name: string } | null) => void }) => (
    <div>
      <span data-testid="picked">{value?.name ?? "none"}</span>
      <button type="button" onClick={() => onChange({ id: "c1", code: 5, name: "Deepa" })}>pick candidate</button>
    </div>
  ),
}));

let create: Mutation;
const onOpenChange = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // 19:00 UTC on the 12th is the 13th in India, so the default due date is the 13th.
  vi.setSystemTime(new Date("2026-11-12T19:00:00.000Z"));
  create = { mutate: vi.fn(), isPending: false, isError: false, error: null };
  q.useCreateFollowUp.mockReturnValue(create);
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("FollowUpSheet", () => {
  it("renders nothing while closed", () => {
    render(<FollowUpSheet open={false} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("defaults the due date to today in India", () => {
    render(<FollowUpSheet open onOpenChange={onOpenChange} />);
    expect((screen.getByLabelText(/^Follow up on/) as HTMLInputElement).value).toBe("2026-11-13");
  });

  it("sends the title, due date, notes and the chosen candidate", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(<FollowUpSheet open onOpenChange={onOpenChange} />);
    await user.type(screen.getByLabelText(/^Who and why/), "Call Deepa");
    fireEvent.change(screen.getByLabelText(/^Follow up on/), { target: { value: "2026-11-20" } });
    await user.type(screen.getByLabelText("Notes"), "Ask about notice period");
    await user.click(screen.getByText("pick candidate"));
    expect(screen.getByTestId("picked").textContent).toBe("Deepa");
    await user.click(screen.getByRole("button", { name: "Add follow-up" }));
    expect(create.mutate.mock.calls[0][0]).toEqual({ title: "Call Deepa", notes: "Ask about notice period", dueDate: "2026-11-20", candidateId: "c1" });
    create.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Follow-up added.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends null notes and no candidate when left empty", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(<FollowUpSheet open onOpenChange={onOpenChange} />);
    await user.type(screen.getByLabelText(/^Who and why/), "Call Asha");
    await user.click(screen.getByRole("button", { name: "Add follow-up" }));
    const body = create.mutate.mock.calls[0][0];
    expect(body.notes).toBeNull();
    expect(body.candidateId).toBeNull();
  });

  it("does not send without a title", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(<FollowUpSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Add follow-up" }));
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("closes on Cancel", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(<FollowUpSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's sentence and disables the button while saving", () => {
    create.isError = true;
    create.isPending = true;
    create.error = new ApiError(400, ["The due date is not a date."]);
    render(<FollowUpSheet open onOpenChange={onOpenChange} />);
    expect(screen.getByText("The due date is not a date.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
