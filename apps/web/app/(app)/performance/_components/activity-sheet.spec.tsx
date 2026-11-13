// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ActivitySheet } from "./activity-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ usePersonDailyCounts: vi.fn(), useCorrectDay: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/daily-counts", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/daily-counts")>()), ...q }));
vi.mock("@/lib/api/client", () => ({ api: {} }));

let correct: Mutation;
const onOpenChange = vi.fn();
const person = { userId: "u1", name: "Deepa" };

const days = [
  { day: "2026-10-05", calls: 10, lineups: 2, interviews: 1, selections: 0 },
  { day: "2026-10-06", calls: 20, lineups: 3, interviews: 2, selections: 1 },
];
const data = (over: Record<string, unknown> = {}) => ({
  days,
  totals: { calls: 30, lineups: 5, interviews: 3, selections: 1 },
  locked: false,
  editableUntil: "2026-10-03",
  ...over,
});
const found = (d: unknown, error: unknown = null) => ({ data: d, error });
const show = (canCorrect = false, month = "2026-10", p: typeof person | null = person) =>
  render(<ActivitySheet person={p} month={month} canCorrect={canCorrect} onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-12T19:00:00Z"));
  correct = { mutate: vi.fn(), isPending: false, error: null };
  q.useCorrectDay.mockReturnValue(correct);
  q.usePersonDailyCounts.mockReturnValue(found(data()));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ActivitySheet read-only", () => {
  it("renders nothing without a person", () => {
    show(false, "2026-10", null);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(q.usePersonDailyCounts).toHaveBeenCalledWith(null, "2026-10");
  });

  it("lists the days newest first with totals, and no correction form", () => {
    show();
    expect(q.usePersonDailyCounts).toHaveBeenCalledWith("u1", "2026-10");
    expect(screen.getByText("Deepa, October 2026")).toBeTruthy();
    const rows = screen.getAllByRole("row");
    // header, two days, total
    expect(rows).toHaveLength(4);
    expect(rows[1]?.textContent).toContain("6 Oct 2026");
    expect(rows[2]?.textContent).toContain("5 Oct 2026");
    expect(rows[3]?.textContent).toContain("Total");
    expect(rows[3]?.textContent).toContain("30");
    expect(screen.queryByRole("form", { name: "Correct a day" })).toBeNull();
  });

  it("says when the month is locked and since when", () => {
    q.usePersonDailyCounts.mockReturnValue(found(data({ locked: true })));
    show();
    expect(screen.getByText(/Locked since 3 Oct 2026\./)).toBeTruthy();
  });

  it("says nothing was logged for an empty month", () => {
    q.usePersonDailyCounts.mockReturnValue(found(data({ days: [] })));
    show();
    expect(screen.getByText("Nothing logged this month.")).toBeTruthy();
  });

  it("shows a skeleton while loading, an error sentence, and No access for a 403", () => {
    q.usePersonDailyCounts.mockReturnValue(found(undefined));
    const { container } = show();
    expect(container.ownerDocument.querySelector("[data-slot=skeleton]")).toBeTruthy();
    cleanup();
    q.usePersonDailyCounts.mockReturnValue(found(undefined, new ApiError(500, ["Activity is unavailable."])));
    show();
    expect(screen.getByText("Activity is unavailable.")).toBeTruthy();
    cleanup();
    q.usePersonDailyCounts.mockReturnValue(found(undefined, new ApiError(403, ["no"])));
    show();
    expect(screen.getByText("No access")).toBeTruthy();
  });
});

describe("ActivitySheet Owner correction", () => {
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Save correction" }));

  it("starts on today in India when viewing this month, with that day's saved numbers", () => {
    q.usePersonDailyCounts.mockReturnValue(found(data({ days: [{ day: "2026-10-13", calls: 7, lineups: 1, interviews: 0, selections: 0 }] })));
    show(true);
    expect((screen.getByLabelText("Day") as HTMLInputElement).value).toBe("2026-10-13");
    expect((screen.getByLabelText("Calls") as HTMLInputElement).value).toBe("7");
  });

  it("starts on the last day of a past month", () => {
    show(true, "2026-09");
    expect((screen.getByLabelText("Day") as HTMLInputElement).value).toBe("2026-09-30");
    expect((screen.getByLabelText("Day") as HTMLInputElement).max).toBe("2026-09-30");
  });

  it("sends the day's four counts and the reason, then toasts", () => {
    show(true);
    fireEvent.change(screen.getByLabelText("Calls"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("Lineups"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Interviews"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Selections"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "Typed in the wrong day" } });
    submit();
    const [body, opts] = correct.mutate.mock.calls[0];
    expect(body).toEqual({ userId: "u1", day: "2026-10-13", calls: 25, lineups: 0, interviews: 3, selections: 1, reason: "Typed in the wrong day" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Corrected 13 Oct 2026.");
  });

  it("switches to another day and fills its saved numbers", () => {
    show(true);
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-10-05" } });
    expect((screen.getByLabelText("Calls") as HTMLInputElement).value).toBe("10");
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "Check" } });
    submit();
    expect(correct.mutate.mock.calls[0][0].day).toBe("2026-10-05");
  });

  it("ignores a cleared day box", () => {
    show(true);
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "" } });
    expect((screen.getByLabelText("Day") as HTMLInputElement).value).toBe("2026-10-13");
  });

  it("shows the API's refusal (409) and a busy button", () => {
    correct.error = new ApiError(409, ["That day is in the future."]);
    correct.isPending = true;
    show(true);
    expect(screen.getByText("That day is in the future.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
