// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  update: { mutate: vi.fn(), isPending: false, error: null as unknown },
  toast: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: mocks.toast, error: vi.fn() } }));
vi.mock("./queries", () => ({ useUpdateClientAnswers: () => mocks.update }));

import { ClientAnswersDialog } from "./client-answers-dialog";
import type { Submission } from "./queries";

const field = (id: string, label: string, required: boolean) => ({ id, label, type: "TEXT", options: [], required, position: 0 });

const sub = (extra: Record<string, unknown> = {}) =>
  ({
    id: "s1",
    stage: "INTERVIEW_SCHEDULED",
    candidate: { id: "c1", name: "Deepa Rao" },
    requirement: { title: "Telecaller", client: { name: "Deepa Foods" } },
    clientFields: [field("f1", "Qualification", true), field("f2", "Reference by", false)],
    missingCandidateDetails: [],
    clientFieldAnswers: [{ fieldId: "f2", label: "Reference by", type: "TEXT", value: "Deepa" }],
    ...extra,
  }) as unknown as Submission;

describe("ClientAnswersDialog (T-2465)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.update.error = null;
  });
  afterEach(cleanup);

  it("starts from the stored answers", () => {
    render(<ClientAnswersDialog submission={sub()} onOpenChange={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Fill client form" })).toBeTruthy();
    expect((screen.getByLabelText(/Reference by/) as HTMLInputElement).value).toBe("Deepa");
    expect((screen.getByLabelText(/Qualification/) as HTMLInputElement).value).toBe("");
  });

  it("names a missing required answer and sends nothing", () => {
    render(<ClientAnswersDialog submission={sub()} onOpenChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Save client form" }));
    expect(screen.getByText('Answer "Qualification".')).toBeTruthy();
    expect(mocks.update.mutate).not.toHaveBeenCalled();
  });

  it("sends the trimmed answers of the live fields, then closes and tells the caller", () => {
    const onOpenChange = vi.fn();
    const onSaved = vi.fn();
    render(<ClientAnswersDialog submission={sub()} onOpenChange={onOpenChange} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/Qualification/), { target: { value: " B.Com " } });
    fireEvent.click(screen.getByRole("button", { name: "Save client form" }));
    const [vars, opts] = mocks.update.mutate.mock.calls[0] as [unknown, { onSuccess: () => void }];
    expect(vars).toEqual({ id: "s1", body: { clientFieldAnswers: { f1: "B.Com", f2: "Deepa" } } });
    opts.onSuccess();
    expect(mocks.toast).toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends an empty map when every optional answer is cleared", () => {
    render(<ClientAnswersDialog submission={sub({ clientFields: [field("f2", "Reference by", false)] })} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Reference by/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save client form" }));
    expect(mocks.update.mutate.mock.calls[0][0]).toEqual({ id: "s1", body: { clientFieldAnswers: {} } });
  });

  it("asks only for the details the candidate lacks, and sends them with the answers (T-2540)", () => {
    render(<ClientAnswersDialog submission={sub({ clientFields: [], clientFieldAnswers: [], missingCandidateDetails: ["email", "experienceMonths"] })} onOpenChange={vi.fn()} />);
    expect(screen.queryByLabelText(/Date of birth/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save client form" }));
    expect(screen.getByText("Enter the email.")).toBeTruthy();
    expect(mocks.update.mutate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "deepa@example.com" } });
    fireEvent.change(screen.getByLabelText(/Experience \(years\)/), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save client form" }));
    expect(mocks.update.mutate.mock.calls[0][0]).toEqual({
      id: "s1",
      body: { clientFieldAnswers: {}, candidateDetails: { email: "deepa@example.com", experienceMonths: 12 } },
    });
  });

  it("renders nothing while closed", () => {
    render(<ClientAnswersDialog submission={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("heading", { name: "Fill client form" })).toBeNull();
  });
});
