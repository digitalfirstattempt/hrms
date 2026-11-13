// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { JoiningSheet } from "./joining-sheet";
import type { Joining } from "./queries";

const q = vi.hoisted(() => ({ useJoiningChanges: vi.fn(), useScheduleJoining: vi.fn(), useMoveJoining: vi.fn() }));
vi.mock("./queries", () => q);
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/patterns/submission-picker", () => ({
  SubmissionPicker: ({ onChange, stage }: { onChange: (id: string) => void; stage?: string }) => (
    <button type="button" onClick={() => onChange("sub-1")}>
      Pick Deepa ({stage})
    </button>
  ),
}));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: unknown };
let schedule: Mutation;
let move: Mutation;
const onOpenChange = vi.fn();

const existing = (over: Record<string, unknown> = {}) =>
  ({
    id: "j1",
    joiningDate: "2026-12-01",
    maturesOn: "2027-03-01",
    billingDays: 90,
    annualCtcPaise: 60000050,
    submission: { candidate: { name: "Deepa Candidate" } },
    ...over,
  }) as unknown as Joining;

const field = (label: string | RegExp) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-11T19:00:00.000Z"));
  vi.clearAllMocks();
  schedule = { mutate: vi.fn(), isPending: false, isError: false, error: null };
  move = { mutate: vi.fn(), isPending: false, isError: false, error: null };
  q.useScheduleJoining.mockReturnValue(schedule);
  q.useMoveJoining.mockReturnValue(move);
  q.useJoiningChanges.mockReturnValue({ data: undefined, isPending: true, error: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Schedule joining", () => {
  it("renders nothing while closed", () => {
    render(<JoiningSheet open={false} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts at today's India date and picks only Selected candidates", () => {
    render(<JoiningSheet open onOpenChange={onOpenChange} />);
    expect(field(/^Joining date/).value).toBe("2026-11-12");
    expect(screen.getByRole("button", { name: "Pick Deepa (SELECTED)" })).toBeTruthy();
    expect(field(/^Offered CTC/).value).toBe("");
  });

  it("asks for a candidate first", async () => {
    const user = userEvent.setup();
    render(<JoiningSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Schedule joining" }));
    expect(schedule.mutate).not.toHaveBeenCalled();
    expect(screen.getAllByText("Choose a candidate.").length).toBeGreaterThan(0);
  });

  it("refuses a CTC that is not rupees and sends nothing", async () => {
    const user = userEvent.setup();
    render(<JoiningSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: /Pick Deepa/ }));
    await user.type(field(/^Offered CTC/), "6 lakh");
    await user.click(screen.getByRole("button", { name: "Schedule joining" }));
    expect(screen.getAllByText("Enter the CTC in rupees, such as 6,00,000.").length).toBeGreaterThan(0);
    expect(schedule.mutate).not.toHaveBeenCalled();
  });

  it("sends the date, a trimmed note and the CTC in paise, then toasts and closes", async () => {
    const user = userEvent.setup();
    schedule.mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    render(<JoiningSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: /Pick Deepa/ }));
    await user.type(field("Note"), "  Notice served ");
    await user.type(field(/^Offered CTC/), "6,00,000.5");
    await user.click(screen.getByRole("button", { name: "Schedule joining" }));
    expect(schedule.mutate).toHaveBeenCalledWith({ submissionId: "sub-1", joiningDate: "2026-11-12", note: "Notice served", annualCtcPaise: 60000050 }, expect.anything());
    expect(toast.success).toHaveBeenCalledWith("Joining scheduled.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends null note and null CTC when both are left empty", async () => {
    const user = userEvent.setup();
    render(<JoiningSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: /Pick Deepa/ }));
    await user.click(screen.getByRole("button", { name: "Schedule joining" }));
    expect(schedule.mutate).toHaveBeenCalledWith({ submissionId: "sub-1", joiningDate: "2026-11-12", note: null, annualCtcPaise: null }, expect.anything());
  });

  it("shows the API's refusal and disables Save while it runs", () => {
    schedule.isError = true;
    schedule.error = new ApiError(409, ["That candidate already has a joining date."]);
    schedule.isPending = true;
    render(<JoiningSheet open onOpenChange={onOpenChange} />);
    expect(screen.getByText("That candidate already has a joining date.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  });

  it("closes with Cancel", async () => {
    render(<JoiningSheet open onOpenChange={onOpenChange} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("Move a joining", () => {
  it("fills the date and CTC, names the billing maturity and has no picker", () => {
    render(<JoiningSheet open onOpenChange={onOpenChange} joining={existing()} />);
    expect(screen.getByRole("dialog", { name: "Joining: Deepa Candidate" })).toBeTruthy();
    expect(field(/^Joining date/).value).toBe("2026-12-01");
    expect(field(/^Offered CTC/).value).toBe("600000.50");
    expect(screen.getByText("Billing matures on 1 Mar 2027 (90 billing days). A new joining date moves it.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pick Deepa/ })).toBeNull();
    expect(screen.getByText("Reason for the change")).toBeTruthy();
  });

  it("leaves the CTC empty when none is known", () => {
    render(<JoiningSheet open onOpenChange={onOpenChange} joining={existing({ annualCtcPaise: null })} />);
    expect(field(/^Offered CTC/).value).toBe("");
  });

  it("sends the new date with the reason and unchanged CTC, then toasts and closes", async () => {
    const user = userEvent.setup();
    move.mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    render(<JoiningSheet open onOpenChange={onOpenChange} joining={existing()} />);
    await user.type(field("Reason for the change"), "Notice period");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(move.mutate).toHaveBeenCalledWith({ id: "j1", body: { joiningDate: "2026-12-01", note: "Notice period", annualCtcPaise: 60000050 } }, expect.anything());
    expect(toast.success).toHaveBeenCalledWith("Joining date changed.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows a 404 sentence from the API", () => {
    move.isError = true;
    move.error = new ApiError(404, ["Joining not found."]);
    render(<JoiningSheet open onOpenChange={onOpenChange} joining={existing()} />);
    expect(screen.getByText("Joining not found.")).toBeTruthy();
  });

  it("lists the date history, with the old date when there was one", () => {
    q.useJoiningChanges.mockReturnValue({
      isPending: false,
      error: null,
      data: {
        items: [
          { id: "c1", note: "Notice period", createdAt: "2026-11-10T04:30:00.000Z", changedBy: { name: "Deepa Manager" }, fromDate: "2026-11-20", toDate: "2026-12-01" },
          { id: "c2", note: null, createdAt: "2026-11-01T04:30:00.000Z", changedBy: { name: "Deepa TL" }, fromDate: null, toDate: "2026-11-20" },
        ],
      },
    });
    render(<JoiningSheet open onOpenChange={onOpenChange} joining={existing()} />);
    const history = screen.getByRole("region", { name: "Change history" });
    expect(history.textContent).toContain("20 Nov 2026 → 1 Dec 2026");
    expect(history.textContent).toContain("Deepa TL");
    expect(history.textContent?.match(/→/g)?.length).toBe(1);
  });
});
