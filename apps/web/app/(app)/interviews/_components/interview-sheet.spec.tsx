// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  submission: undefined as unknown,
  useSubmission: vi.fn(),
  schedule: { mutate: vi.fn(), isPending: false, isError: false, error: null as unknown },
  update: { mutate: vi.fn(), isPending: false, isError: false, error: null },
  answers: { mutate: vi.fn(), isPending: false, isError: false, error: null },
}));

// The sheet's imports reach the API client, which needs NEXT_PUBLIC_API_URL; the hooks are mocked below.
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
vi.mock("@/components/patterns/submission-picker", () => ({
  SubmissionPicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange("s1")}>
      pick Deepa
    </button>
  ),
}));
vi.mock("./queries", () => ({
  useScheduleInterview: () => mocks.schedule,
  useUpdateInterview: () => mocks.update,
  useInterviewChanges: () => ({ data: undefined, isPending: true, error: null }),
}));
vi.mock("@/app/(app)/candidates/pipeline/_components/queries", () => ({
  useSubmission: mocks.useSubmission,
  useUpdateClientAnswers: () => mocks.answers,
}));

import { InterviewSheet } from "./interview-sheet";

const field = (id: string, label: string, required: boolean) => ({ id, label, type: "TEXT", options: [], required, position: 0 });
const answer = (fieldId: string, label: string, value: string) => ({ fieldId, label, type: "TEXT", value });
const fields = [field("f1", "Qualification", true), field("f2", "Reference by", false), field("f3", "DOB", true)];
const sub = (extra: Record<string, unknown> = {}) => ({
  id: "s1",
  stage: "SCREENING",
  candidate: { id: "c1", name: "Deepa Rao" },
  requirement: { title: "Cook", client: { name: "Deepa Foods" } },
  clientFields: fields,
  clientFieldAnswers: [],
  ...extra,
});

const openNew = () => render(<InterviewSheet open onOpenChange={vi.fn()} />);
const pick = () => fireEvent.click(screen.getByRole("button", { name: "pick Deepa" }));
const prompt = () => screen.queryByText(/The client form is missing/);

describe("InterviewSheet client form prompt (T-2465)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.submission = sub();
    mocks.useSubmission.mockImplementation(() => ({ data: mocks.submission }));
    mocks.schedule.error = null;
    mocks.schedule.isError = false;
  });
  afterEach(cleanup);

  it("loads nothing and prompts nothing until a candidate is picked", () => {
    openNew();
    expect(mocks.useSubmission).not.toHaveBeenCalled();
    expect(prompt()).toBeNull();
  });

  it("names the missing required fields once a candidate is picked, and sends the booking for the API to decide", () => {
    mocks.submission = sub({ clientFieldAnswers: [answer("f1", "Qualification", "B.Com")] });
    openNew();
    pick();
    expect(mocks.useSubmission).toHaveBeenCalledWith("s1");
    expect(screen.getByText(/The client form is missing DOB\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Schedule interview" }));
    expect(mocks.schedule.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.schedule.mutate.mock.calls[0][0]).toMatchObject({ submissionId: "s1" });
    expect(mocks.answers.mutate).not.toHaveBeenCalled();
  });

  it("opens the client form from the prompt, and its save does not schedule", () => {
    openNew();
    pick();
    expect(screen.getByText(/The client form is missing Qualification, DOB\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fill client form" }));
    expect(screen.getByRole("heading", { name: "Fill client form" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Qualification/), { target: { value: "B.Com" } });
    fireEvent.change(screen.getByLabelText(/DOB/), { target: { value: "2000-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    expect(mocks.answers.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.answers.mutate.mock.calls[0][0]).toMatchObject({ id: "s1" });
    expect(mocks.schedule.mutate).not.toHaveBeenCalled();
  });

  it("shows the API sentence and the client form prompt when the booking is refused for missing answers (T-2479)", () => {
    const sentence = 'This client needs "DOB" before an interview can be booked. Fill in the client form.';
    mocks.schedule.error = new ApiError(409, [sentence], "CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW");
    mocks.schedule.isError = true;
    mocks.submission = sub({ clientFieldAnswers: [answer("f1", "Qualification", "B.Com")] });
    openNew();
    pick();
    expect(screen.getByText(sentence)).toBeTruthy();
    expect(screen.getByText(/The client form is missing DOB\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fill client form" }));
    expect(screen.getByRole("heading", { name: "Fill client form" })).toBeTruthy();
  });

  it("keeps the prompt after a refusal even when the loaded answers look complete", () => {
    mocks.schedule.error = new ApiError(409, ["This client needs more."], "CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW");
    mocks.schedule.isError = true;
    mocks.submission = sub({ clientFieldAnswers: [answer("f1", "Qualification", "B.Com"), answer("f3", "DOB", "2000-01-01")] });
    openNew();
    pick();
    expect(screen.getByText(/The client form has required questions with no answer\./)).toBeTruthy();
  });

  it("shows no prompt for another refusal when the answers are complete", () => {
    mocks.schedule.error = new ApiError(409, ["Round 1 already exists."]);
    mocks.schedule.isError = true;
    mocks.submission = sub({ clientFieldAnswers: [answer("f1", "Qualification", "B.Com"), answer("f3", "DOB", "2000-01-01")] });
    openNew();
    pick();
    expect(prompt()).toBeNull();
    expect(screen.queryByText(/required questions with no answer/)).toBeNull();
  });

  it("does not prompt when every required field is answered", () => {
    mocks.submission = sub({ clientFieldAnswers: [answer("f1", "Qualification", "B.Com"), answer("f3", "DOB", "2000-01-01")] });
    openNew();
    pick();
    expect(prompt()).toBeNull();
  });

  it("counts a blank stored answer as missing", () => {
    mocks.submission = sub({ clientFieldAnswers: [answer("f1", "Qualification", "  "), answer("f3", "DOB", "2000-01-01")] });
    openNew();
    pick();
    expect(screen.getByText(/The client form is missing Qualification\./)).toBeTruthy();
  });

  it("does not prompt when the client asks nothing, or only optional fields", () => {
    mocks.submission = sub({ clientFields: [] });
    openNew();
    pick();
    expect(prompt()).toBeNull();
    cleanup();
    mocks.submission = sub({ clientFields: [field("f2", "Reference by", false)] });
    openNew();
    pick();
    expect(prompt()).toBeNull();
  });

  it("does not prompt for a dropped candidate, whose form the API refuses", () => {
    mocks.submission = sub({ stage: "DROPPED" });
    openNew();
    pick();
    expect(prompt()).toBeNull();
  });

  it("does not prompt while the submission is loading", () => {
    mocks.submission = undefined;
    openNew();
    pick();
    expect(prompt()).toBeNull();
  });

  it("does not load or prompt when editing an existing interview", () => {
    const interview = {
      id: "i1",
      round: 1,
      status: "SCHEDULED",
      scheduledAt: "2026-12-14T04:30:00.000Z",
      timeSet: true,
      mode: null,
      location: null,
      interviewerName: null,
      notes: null,
      result: null,
      submission: { id: "s1", stage: "INTERVIEW_SCHEDULED", candidate: { name: "Deepa Rao" } },
    };
    render(<InterviewSheet open onOpenChange={vi.fn()} interview={interview as never} />);
    expect(mocks.useSubmission).not.toHaveBeenCalled();
    expect(prompt()).toBeNull();
  });
});
