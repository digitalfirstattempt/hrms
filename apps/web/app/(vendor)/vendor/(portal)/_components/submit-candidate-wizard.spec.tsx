// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

type Job = {
  id: string;
  title: string;
  clientName: string | null;
  location: string | null;
  salaryMinPaise: number | null;
  salaryMaxPaise: number | null;
  salaryBasis: "MONTHLY_CTC";
  prescreenQuestions: unknown[];
  requiredSubmissionFields: string[];
};

const mocks = vi.hoisted(() => ({
  job: null as string | null,
  items: undefined as Job[] | undefined,
  push: vi.fn(),
  mutate: vi.fn(),
  retry: vi.fn(),
  beforeUnload: vi.fn(),
  NotPutForward: class extends Error {
    constructor(
      readonly submission: { id: string; name: string },
      message: string,
    ) {
      super(message);
    }
  },
  ResumeNotUploaded: class extends Error {
    constructor(
      readonly submission: { id: string; name: string },
      message: string,
    ) {
      super(message);
    }
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mocks.job ? { job: mocks.job } : {}),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/before-unload", () => ({ useBeforeUnload: mocks.beforeUnload }));
vi.mock("./queries", () => ({
  NotPutForward: mocks.NotPutForward,
  ResumeNotUploaded: mocks.ResumeNotUploaded,
  // Never pending: the single-send guard must hold without the button being disabled.
  useSubmitCandidate: () => ({ mutate: mocks.mutate, isPending: false }),
  usePutForward: () => ({ mutate: mocks.retry, isPending: false }),
  useRequirementChoices: () => ({ data: mocks.items ? { items: mocks.items, total: mocks.items.length } : undefined }),
}));
// The picker itself is covered elsewhere: here only what the wizard hands it.
vi.mock("./requirement-answers", async (importActual) => ({
  ...(await importActual<typeof import("./requirement-answers")>()),
  RequirementAnswers: ({ value }: { value: { id: string; label: string } | null }) => <p data-testid="chosen">{value ? `${value.id} ${value.label}` : "none"}</p>,
}));

import { SubmitCandidateWizard } from "./submit-candidate-wizard";

const job = (id: string, title: string, clientName: string | null = "Deepa Textiles"): Job => ({
  id,
  title,
  clientName,
  location: "Pune",
  salaryMinPaise: null,
  salaryMaxPaise: null,
  salaryBasis: "MONTHLY_CTC",
  prescreenQuestions: [],
  requiredSubmissionFields: [],
});

const stepHeading = () => screen.getByRole("heading", { level: 2 }).textContent;
const primary = (name: string) => screen.getByRole("button", { name });

/** Types a complete candidate on step 2, then the resume and consent on step 3, and stops on the review. */
async function fillToReview() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/Full name/), "Deepa");
  await user.type(screen.getByLabelText(/Mobile/), "9876543210");
  await user.type(screen.getByLabelText(/Current location/), "Pune");
  await user.type(screen.getByLabelText("Experience in years"), "2");
  await user.type(screen.getByLabelText(/Current CTC/), "240000");
  await user.click(screen.getByRole("combobox", { name: /Notice period/ }));
  await user.click(await screen.findByRole("option", { name: "30 days" }));
  await user.click(primary("Continue"));
  await waitFor(() => expect(stepHeading()).toBe("Upload resume"));
  await user.upload(screen.getByLabelText(/Resume/), new File(["cv"], "deepa.pdf", { type: "application/pdf" }));
  await user.click(screen.getByRole("checkbox"));
  await user.click(primary("Continue to review"));
  await waitFor(() => expect(stepHeading()).toBe("Review & submit"));
  return user;
}

beforeEach(() => {
  installDomPolyfills();
  mocks.job = null;
  mocks.items = [job("r1", "Cook"), job("r2", "Driver", null)];
  mocks.push.mockReset();
  mocks.mutate.mockReset();
  mocks.retry.mockReset();
  mocks.beforeUnload.mockReset();
});
afterEach(cleanup);

describe("SubmitCandidateWizard job from the link (T-2372, T-2375)", () => {
  it("chooses the job named by ?job, pins it with Change and opens the candidate step", () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    expect(stepHeading()).toBe("Candidate details");
    const card = screen.getByRole("complementary", { name: "Job: Cook" });
    expect(within(card).getByText("Deepa Textiles")).toBeTruthy();
    expect(within(card).getByText("Pune")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Change" })).toBeTruthy();
  });

  it("shows Confidential Client on the pinned card when the API sends no client name", () => {
    mocks.job = "r2";
    render(<SubmitCandidateWizard />);
    const card = screen.getByRole("complementary", { name: "Job: Driver" });
    expect(within(card).getByText("Confidential Client")).toBeTruthy();
  });

  it("goes back to Select job on Change, with the job still chosen", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(stepHeading()).toBe("Select job");
    expect(screen.getByTestId("chosen").textContent).toBe("r1 Cook · Pune");
    // On the job step itself the card has no Change link.
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  });

  it("starts on Select job with the help panel and no pinned job without ?job", () => {
    render(<SubmitCandidateWizard />);
    expect(stepHeading()).toBe("Select job");
    expect(screen.getByTestId("chosen").textContent).toBe("none");
    expect(screen.getByRole("complementary", { name: "Help" })).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: /^Job:/ })).toBeNull();
  });

  it("chooses nothing for a job that is not one of the vendor's", () => {
    mocks.job = "other";
    render(<SubmitCandidateWizard />);
    expect(stepHeading()).toBe("Select job");
    expect(screen.getByTestId("chosen").textContent).toBe("none");
  });

  it("chooses the job once the list arrives", () => {
    mocks.job = "r1";
    mocks.items = undefined;
    const { rerender } = render(<SubmitCandidateWizard />);
    expect(stepHeading()).toBe("Select job");
    mocks.items = [job("r1", "Cook")];
    rerender(<SubmitCandidateWizard />);
    expect(stepHeading()).toBe("Candidate details");
    expect(screen.getByRole("complementary", { name: "Job: Cook" })).toBeTruthy();
  });

  it("says so when no job is shared with the vendor", () => {
    mocks.items = [];
    render(<SubmitCandidateWizard />);
    expect(screen.getByText(/No job is shared with you yet/)).toBeTruthy();
  });
});

describe("SubmitCandidateWizard steps (spec PT-7)", () => {
  it("lets a vendor continue without a job (it is optional)", async () => {
    render(<SubmitCandidateWizard />);
    await userEvent.click(primary("Continue"));
    expect(stepHeading()).toBe("Candidate details");
  });

  it("holds an empty candidate step back, marks the fields and moves focus to the first", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    fireEvent.click(primary("Continue"));
    expect(stepHeading()).toBe("Candidate details");
    expect(screen.getByText("Enter the full name.")).toBeTruthy();
    expect(screen.getByText("Choose the notice period.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe("name"));
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("holds the resume step back without a file and consent", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Full name/), "Deepa");
    await user.type(screen.getByLabelText(/Mobile/), "9876543210");
    await user.type(screen.getByLabelText(/Current location/), "Pune");
    await user.type(screen.getByLabelText("Experience in years"), "0");
    await user.type(screen.getByLabelText(/Current CTC/), "0");
    await user.click(screen.getByRole("combobox", { name: /Notice period/ }));
    await user.click(await screen.findByRole("option", { name: "Can join at once" }));
    await user.click(primary("Continue"));
    await waitFor(() => expect(stepHeading()).toBe("Upload resume"));
    await user.click(primary("Continue to review"));
    expect(stepHeading()).toBe("Upload resume");
    expect(screen.getByText("Choose the resume.")).toBeTruthy();
    expect(screen.getByText("Confirm that the candidate agreed to be represented by your agency.")).toBeTruthy();
  });
});

describe("SubmitCandidateWizard review and submit (spec PT-8, PT-10)", () => {
  it("reads everything back, asks to confirm, and sends the one-page form's body once for a double click", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    const user = await fillToReview();
    expect(screen.getByText("All required information has been completed.")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Candidate details" })).getByText("Deepa")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Upload resume" })).getByText("deepa.pdf")).toBeTruthy();

    await user.click(primary("Submit candidate"));
    expect(mocks.mutate).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Deepa is sent to First Attempt for Cook/)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Submit candidate" });
    // The mutation never settles here, and the mock is never "pending": only the guard stops the second send.
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const sent = mocks.mutate.mock.calls[0]?.[0] as { body: unknown; resume: File; requirement: unknown };
    expect(sent.body).toEqual({
      name: "Deepa",
      phone: "9876543210",
      email: null,
      currentLocation: "Pune",
      experienceMonths: 24,
      currentCtcPaise: 24_000_000,
      expectedCtcPaise: null,
      noticePeriodDays: 30,
      consent: true,
    });
    expect(sent.resume.name).toBe("deepa.pdf");
    expect(sent.requirement).toEqual({ id: "r1", answers: [] });
  });

  it("opens the new candidate's timeline in My submissions once saved", async () => {
    mocks.job = "r1";
    mocks.mutate.mockImplementation((_vars, options: { onSuccess: (saved: { id: string; name: string }) => void; onSettled: () => void }) => {
      options.onSuccess({ id: "c9", name: "Deepa" });
      options.onSettled();
    });
    render(<SubmitCandidateWizard />);
    const user = await fillToReview();
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
    expect(mocks.push).toHaveBeenCalledWith("/vendor/submissions?open=c9");
  });

  it("sends a second time after a failed first try (the guard resets when the request settles)", async () => {
    mocks.job = "r1";
    mocks.mutate.mockImplementation((_vars, options: { onError: (error: Error) => void; onSettled: () => void }) => {
      options.onError(new Error("The service is busy."));
      options.onSettled();
    });
    render(<SubmitCandidateWizard />);
    const user = await fillToReview();
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("keeps a saved but refused candidate: only the job is tried again, never a second candidate", async () => {
    mocks.job = "r1";
    mocks.mutate.mockImplementation((_vars, options: { onError: (error: Error) => void; onSettled: () => void }) => {
      options.onError(new mocks.NotPutForward({ id: "c9", name: "Deepa" }, "This job is no longer open."));
      options.onSettled();
    });
    render(<SubmitCandidateWizard />);
    const user = await fillToReview();
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Deepa was saved, but not put forward. This job is no longer open."));
    expect(screen.queryByRole("button", { name: "Submit candidate" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Previous/ })).toBeNull();
    await user.click(primary("Try again"));
    expect(mocks.retry).toHaveBeenCalledTimes(1);
    expect(mocks.retry.mock.calls[0]?.[0]).toEqual({ id: "c9", requirement: { id: "r1", answers: [] } });
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    // Nothing typed is left to lose: Cancel leaves at once, to the saved candidate.
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.push).toHaveBeenCalledWith("/vendor/submissions?open=c9");
  });

  it("goes to My submissions when the candidate was saved but the resume did not upload", async () => {
    mocks.job = "r1";
    mocks.mutate.mockImplementation((_vars, options: { onError: (error: Error) => void; onSettled: () => void }) => {
      options.onError(new mocks.ResumeNotUploaded({ id: "c9", name: "Deepa" }, "The file is too large."));
      options.onSettled();
    });
    render(<SubmitCandidateWizard />);
    const user = await fillToReview();
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
    expect(mocks.push).toHaveBeenCalledWith("/vendor/submissions?open=c9");
  });

  it("opens a step from its Edit link on the review", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    const user = await fillToReview();
    await user.click(screen.getByRole("button", { name: "Edit Candidate details" }));
    expect(stepHeading()).toBe("Candidate details");
    // What was typed is still there.
    expect((screen.getByLabelText(/Full name/) as HTMLInputElement).value).toBe("Deepa");
  });
});

describe("SubmitCandidateWizard leave guards", () => {
  it("leaves at once from a form with nothing typed, even with a job chosen by the link", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.push).toHaveBeenCalledWith("/vendor/jobs");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks before Cancel throws typed text away, and keeps it on Keep editing", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Full name/), "Deepa");
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.push).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Discard this submission?")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(mocks.push).not.toHaveBeenCalled();
    expect((screen.getByLabelText(/Full name/) as HTMLInputElement).value).toBe("Deepa");
  });

  it("leaves on Discard, and asks on the back link too", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Full name/), "Deepa");
    await user.click(screen.getByRole("link", { name: /Back to jobs/ }));
    expect(mocks.push).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Discard" }));
    expect(mocks.push).toHaveBeenCalledWith("/vendor/jobs");
  });
});
