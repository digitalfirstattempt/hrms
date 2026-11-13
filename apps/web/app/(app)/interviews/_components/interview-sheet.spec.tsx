// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InterviewSheet } from "./interview-sheet";
import type { Interview } from "./queries";

const q = vi.hoisted(() => ({ useInterviewChanges: vi.fn(), useScheduleInterview: vi.fn(), useUpdateInterview: vi.fn() }));
vi.mock("./queries", () => q);
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/components/patterns/submission-picker", () => ({
  SubmissionPicker: ({ onChange, error }: { onChange: (id: string) => void; error?: string | null }) => (
    <div>
      <button type="button" onClick={() => onChange("sub-1")}>
        Pick Deepa
      </button>
      {error && <span>picker error</span>}
    </div>
  ),
}));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: unknown };
let schedule: Mutation;
let update: Mutation;
const onOpenChange = vi.fn();

const existing = (over: Record<string, unknown> = {}) =>
  ({
    id: "i1",
    round: 3,
    scheduledAt: "2026-11-12T04:30:00.000Z",
    status: "SCHEDULED",
    location: "Room 2",
    interviewerName: "Deepa Interviewer",
    notes: "Bring ID",
    submission: { candidate: { name: "Deepa Candidate" } },
    ...over,
  }) as unknown as Interview;

const text = (name: string) => screen.getByLabelText(new RegExp(`^${name}`)) as HTMLInputElement;

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-11T19:00:00.000Z")); // already the 12th in India
  vi.clearAllMocks();
  schedule = { mutate: vi.fn(), isPending: false, isError: false, error: null };
  update = { mutate: vi.fn(), isPending: false, isError: false, error: null };
  q.useScheduleInterview.mockReturnValue(schedule);
  q.useUpdateInterview.mockReturnValue(update);
  q.useInterviewChanges.mockReturnValue({ data: undefined, isPending: true, error: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Schedule interview", () => {
  it("renders nothing while closed", () => {
    render(<InterviewSheet open={false} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts at 10:00 on today's India date, even when UTC is still yesterday", () => {
    render(<InterviewSheet open onOpenChange={onOpenChange} />);
    expect(text("Date and time").value).toBe("2026-11-12T10:00");
  });

  it("asks for a candidate before sending anything, and clears the message once one is picked", async () => {
    const user = userEvent.setup();
    render(<InterviewSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Schedule interview" }));
    expect(schedule.mutate).not.toHaveBeenCalled();
    expect(screen.getAllByText("Choose a candidate.").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Pick Deepa" }));
    expect(screen.queryByText("Choose a candidate.")).toBeNull();
  });

  it("sends the India wall time as a +05:30 instant with trimmed details and an optional round", async () => {
    const user = userEvent.setup();
    render(<InterviewSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Pick Deepa" }));
    fireEvent.change(text("Date and time"), { target: { value: "2026-11-14T15:30" } });
    await user.type(text("Round"), "2");
    await user.type(text("Place or link"), "  Room 5 ");
    await user.type(text("Interviewer"), "Deepa Interviewer");
    await user.click(screen.getByRole("button", { name: "Schedule interview" }));
    expect(schedule.mutate).toHaveBeenCalledWith(
      { submissionId: "sub-1", scheduledAt: "2026-11-14T10:00:00.000Z", round: 2, location: "Room 5", interviewerName: "Deepa Interviewer", notes: null },
      expect.anything(),
    );
  });

  it("leaves the round out when empty, sends nulls for blank details, and a past time is fine", async () => {
    const user = userEvent.setup();
    render(<InterviewSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Pick Deepa" }));
    fireEvent.change(text("Date and time"), { target: { value: "2026-01-02T00:15" } });
    await user.click(screen.getByRole("button", { name: "Schedule interview" }));
    expect(schedule.mutate).toHaveBeenCalledWith(
      { submissionId: "sub-1", scheduledAt: "2026-01-01T18:45:00.000Z", round: undefined, location: null, interviewerName: null, notes: null },
      expect.anything(),
    );
  });

  it("toasts and closes on success", async () => {
    const user = userEvent.setup();
    schedule.mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    render(<InterviewSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Pick Deepa" }));
    await user.click(screen.getByRole("button", { name: "Schedule interview" }));
    expect(toast.success).toHaveBeenCalledWith("Interview scheduled.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's conflict sentence and disables the button while saving", () => {
    schedule.isError = true;
    schedule.error = new ApiError(409, ["This candidate already has a round at that time."]);
    schedule.isPending = true;
    render(<InterviewSheet open onOpenChange={onOpenChange} />);
    expect(screen.getByText("This candidate already has a round at that time.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  });

  it("closes with Cancel", async () => {
    const user = userEvent.setup();
    render(<InterviewSheet open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("Reschedule an interview", () => {
  it("fills the form from the round, showing its time in India wall time and no candidate picker", () => {
    render(<InterviewSheet open onOpenChange={onOpenChange} interview={existing()} />);
    expect(screen.getByRole("dialog", { name: "Round 3: Deepa Candidate" })).toBeTruthy();
    expect(text("Date and time").value).toBe("2026-11-12T10:00");
    expect(text("Place or link").value).toBe("Room 2");
    expect(text("Interviewer").value).toBe("Deepa Interviewer");
    expect(screen.getByLabelText("Notes")).toHaveProperty("value", "Bring ID");
    expect(screen.queryByRole("button", { name: "Pick Deepa" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toContain("Scheduled");
  });

  it("shows a null location and interviewer as empty fields", () => {
    render(<InterviewSheet open onOpenChange={onOpenChange} interview={existing({ location: null, interviewerName: null, notes: null })} />);
    expect(text("Place or link").value).toBe("");
    expect(text("Interviewer").value).toBe("");
  });

  it("sends the new time, chosen status, details and the reason, then toasts and closes", async () => {
    const user = userEvent.setup();
    update.mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    render(<InterviewSheet open onOpenChange={onOpenChange} interview={existing()} />);
    fireEvent.change(text("Date and time"), { target: { value: "2026-11-15T09:05" } });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(screen.getByRole("option", { name: "No show" }));
    await user.type(text("Reason for the change"), "  Candidate asked ");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate).toHaveBeenCalledWith(
      {
        id: "i1",
        body: { scheduledAt: "2026-11-15T03:35:00.000Z", status: "NO_SHOW", location: "Room 2", interviewerName: "Deepa Interviewer", notes: "Bring ID", note: "Candidate asked" },
      },
      expect.anything(),
    );
    expect(toast.success).toHaveBeenCalledWith("Interview updated.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends a null reason when left blank and the unchanged time round-trips exactly", async () => {
    const user = userEvent.setup();
    render(<InterviewSheet open onOpenChange={onOpenChange} interview={existing()} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate).toHaveBeenCalledWith(
      { id: "i1", body: { scheduledAt: "2026-11-12T04:30:00.000Z", status: "SCHEDULED", location: "Room 2", interviewerName: "Deepa Interviewer", notes: "Bring ID", note: null } },
      expect.anything(),
    );
  });

  it("shows the API's refusal in the form (404 round gone)", () => {
    update.isError = true;
    update.error = new ApiError(404, ["Interview not found."]);
    render(<InterviewSheet open onOpenChange={onOpenChange} interview={existing()} />);
    expect(screen.getByText("Interview not found.")).toBeTruthy();
  });

  it("lists the change history with the old time, and shows loading and error states", () => {
    q.useInterviewChanges.mockReturnValue({
      isPending: false,
      error: null,
      data: {
        items: [
          { id: "c1", note: "Candidate asked", createdAt: "2026-11-10T04:30:00.000Z", changedBy: { name: "Deepa Manager" }, toStatus: "SCHEDULED", toScheduledAt: "2026-11-12T04:30:00.000Z", fromScheduledAt: "2026-11-11T04:30:00.000Z" },
          { id: "c2", note: null, createdAt: "2026-11-09T04:30:00.000Z", changedBy: { name: "Deepa Recruiter" }, toStatus: "SCHEDULED", toScheduledAt: "2026-11-11T04:30:00.000Z", fromScheduledAt: null },
        ],
      },
    });
    render(<InterviewSheet open onOpenChange={onOpenChange} interview={existing()} />);
    const history = screen.getByRole("region", { name: "Change history" });
    expect(history.textContent).toContain("Was 11 Nov, 10:00 am");
    expect(history.textContent).toContain("12 Nov, 10:00 am");
    expect(history.textContent).toContain("Candidate asked");
    expect(history.textContent).toContain("Deepa Recruiter");
    expect(history.textContent?.match(/Was /g)?.length).toBe(1);
    cleanup();
    q.useInterviewChanges.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["No history for you."]) });
    render(<InterviewSheet open onOpenChange={onOpenChange} interview={existing()} />);
    expect(screen.getByText("No history for you.")).toBeTruthy();
  });
});
