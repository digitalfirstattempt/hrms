// @vitest-environment jsdom
import { EMAIL_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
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
  requiredCustomFields: { id: string; label: string; type: "TEXT" | "NUMBER"; options: string[]; hint: string | null }[];
  clientFields: { id: string; label: string; type: "TEXT" | "CHOICE"; options: string[]; required: boolean }[];
};

const mocks = vi.hoisted(() => ({
  job: null as string | null,
  items: undefined as Job[] | undefined,
  asked: [] as { id: string; label: string; type: string; options: string[] }[],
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

vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));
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
  useSubmissionForm: () => ({ data: { customFields: mocks.asked } }),
  usePutForward: () => ({ mutate: mocks.retry, isPending: false }),
  useRequirementChoices: () => ({ data: mocks.items ? { items: mocks.items, total: mocks.items.length } : undefined }),
}));
// The picker itself is covered elsewhere: here only what the wizard hands it.
vi.mock("./requirement-answers", async (importActual) => ({
  ...(await importActual<typeof import("./requirement-answers")>()),
  RequirementAnswers: ({
    value,
    questionError,
    customTexts = {},
    onCustomTexts,
    customErrors = {},
    clientAnswers,
    onClientAnswers,
    showClientErrors,
  }: {
    value: { id: string; label: string; clientFields: { id: string; label: string }[]; requiredCustomFields: { id: string; label: string }[] } | null;
    questionError?: string;
    customTexts?: Record<string, string>;
    onCustomTexts?: (texts: Record<string, string>) => void;
    customErrors?: Record<string, string>;
    clientAnswers: Record<string, string>;
    onClientAnswers: (answers: Record<string, string>) => void;
    showClientErrors: boolean;
  }) => (
    <>
      <p data-testid="chosen">{value ? `${value.id} ${value.label}` : "none"}</p>
      {questionError && <p data-testid="question-error">{questionError}</p>}
      {value?.requiredCustomFields.map((f) => (
        <label key={f.id}>
          {f.label}
          <input value={customTexts[f.id] ?? ""} onChange={(e) => onCustomTexts?.({ ...customTexts, [f.id]: e.target.value })} />
          {customErrors[f.id] && <span data-testid={`custom-error-${f.id}`}>{customErrors[f.id]}</span>}
        </label>
      ))}
      {value?.clientFields.map((f) => (
        <label key={f.id}>
          {f.label}
          <input value={clientAnswers[f.id] ?? ""} onChange={(e) => onClientAnswers({ ...clientAnswers, [f.id]: e.target.value })} />
        </label>
      ))}
      {showClientErrors && <p data-testid="client-errors">marked</p>}
    </>
  ),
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
  requiredCustomFields: [],
  clientFields: [],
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
  await user.type(screen.getByLabelText(/Expected CTC/), "300000");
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
  mocks.asked = [];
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
    // No question to answer: the job's tab is done and shows the job.
    expect(screen.getByText("Cook · Pune")).toBeTruthy();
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

  it("shows the shared sentence by a wrong mobile and email and stays on the step (T-2441b)", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    fireEvent.change(screen.getByLabelText(/Mobile/), { target: { value: "12345" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "deepa@" } });
    fireEvent.click(primary("Continue"));
    expect(stepHeading()).toBe("Candidate details");
    expect(document.getElementById("phone-error")?.textContent).toBe(PHONE_MESSAGE);
    expect(document.getElementById("email-error")?.textContent).toBe(EMAIL_MESSAGE);
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe("true");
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
    await user.type(screen.getByLabelText(/Expected CTC/), "0");
    await user.click(screen.getByRole("combobox", { name: /Notice period/ }));
    await user.click(await screen.findByRole("option", { name: "Can join at once" }));
    await user.click(primary("Continue"));
    await waitFor(() => expect(stepHeading()).toBe("Upload resume"));
    await user.click(primary("Continue to review"));
    expect(stepHeading()).toBe("Upload resume");
    expect(screen.getByText("Choose the resume.")).toBeTruthy();
    expect(screen.getByText("Confirm that the candidate agreed to be represented by your agency.")).toBeTruthy();
  });

  it("holds the candidate step back while the expected CTC is blank, and marks it required (T-2396: the put-forward gate needs it)", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Full name/), "Deepa");
    await user.type(screen.getByLabelText(/Mobile/), "9876543210");
    await user.type(screen.getByLabelText(/Current location/), "Pune");
    await user.type(screen.getByLabelText("Experience in years"), "2");
    await user.type(screen.getByLabelText(/Current CTC/), "240000");
    await user.click(screen.getByRole("combobox", { name: /Notice period/ }));
    await user.click(await screen.findByRole("option", { name: "30 days" }));
    await user.click(primary("Continue"));
    expect(stepHeading()).toBe("Candidate details");
    expect(screen.getByText("Enter the expected CTC in rupees a year.")).toBeTruthy();
    const field = screen.getByLabelText(/Expected CTC/);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement?.id).toBe("expectedCtc"));
    // The star of a required field, as on Current CTC.
    expect(document.querySelector('label[for="expectedCtc"]')?.textContent).toContain("*");
    expect(document.querySelector('label[for="currentCtc"]')?.textContent).toContain("*");
    expect(document.querySelector('label[for="email"]')?.textContent).not.toContain("*");
  });

  it("sends a vendor who came by a job's link back to Select job for its mandatory question, before the resume step (T-2396)", async () => {
    mocks.job = "r3";
    mocks.items = [{ ...job("r3", "Rider"), prescreenQuestions: [{ id: "q1", text: "Has a bike?", mandatory: true }] }];
    render(<SubmitCandidateWizard />);
    expect(stepHeading()).toBe("Candidate details");
    // The job's tab is behind, but not done (a done tab shows the job under its title): its question is not answered.
    expect(screen.queryByText("Rider · Pune")).toBeNull();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Full name/), "Deepa");
    await user.type(screen.getByLabelText(/Mobile/), "9876543210");
    await user.type(screen.getByLabelText(/Current location/), "Pune");
    await user.type(screen.getByLabelText("Experience in years"), "2");
    await user.type(screen.getByLabelText(/Current CTC/), "240000");
    await user.type(screen.getByLabelText(/Expected CTC/), "300000");
    await user.click(screen.getByRole("combobox", { name: /Notice period/ }));
    await user.click(await screen.findByRole("option", { name: "30 days" }));
    await user.click(primary("Continue"));
    await waitFor(() => expect(stepHeading()).toBe("Select job"));
    expect(screen.getByTestId("question-error").textContent).toBe("Answer “Has a bike?”.");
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
    expect(within(dialog).getByText(/Deepa is sent to Kumar Staffing for Cook/)).toBeTruthy();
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
      expectedCtcPaise: 30_000_000,
      noticePeriodDays: 30,
      education: null,
      sector: null,
      currentCompany: null,
      consent: true,
    });
    expect(sent.resume.name).toBe("deepa.pdf");
    expect(sent.requirement).toEqual({ id: "r1", answers: [] });
  });

  it("T-2406: sends the job's required custom fields with the requirement, filled on Select job", async () => {
    mocks.items = [{ ...job("r1", "Cook"), requiredCustomFields: [{ id: "f-qual", label: "Qualification", type: "TEXT", options: [], hint: null }] }];
    // The picker is mocked: the job comes from the link, and Change opens Select job with its inputs.
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Change/ }));
    await waitFor(() => expect(stepHeading()).toBe("Select job"));
    await user.type(screen.getByLabelText("Qualification"), " B.Com ");
    await user.click(primary("Continue"));
    await waitFor(() => expect(stepHeading()).toBe("Candidate details"));
    await fillToReview();
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
    const sent = mocks.mutate.mock.calls[0]?.[0] as { requirement: unknown };
    expect(sent.requirement).toEqual({ id: "r1", answers: [], customFields: { "f-qual": "B.Com" } });
  });

  it("T-2406, T-2507: a required number field that is not a number stops Continue on Select job, naming it", async () => {
    mocks.job = "r1";
    mocks.items = [{ ...job("r1", "Cook"), requiredCustomFields: [{ id: "f-bikes", label: "Bikes", type: "NUMBER", options: [], hint: null }] }];
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Change/ }));
    await user.type(screen.getByLabelText("Bikes"), "two");
    await user.click(primary("Continue"));
    expect(stepHeading()).toBe("Select job");
    expect(screen.getByTestId("custom-error-f-bikes").textContent).toBe("Enter a number for Bikes.");
  });

  it("T-2507: a job opened by a link asks for its empty required field before the candidate step is left", async () => {
    mocks.job = "r1";
    mocks.items = [{ ...job("r1", "Cook"), requiredCustomFields: [{ id: "f-qual", label: "Grade", type: "TEXT", options: [], hint: null }] }];
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    await user.click(primary("Continue"));
    await waitFor(() => expect(stepHeading()).toBe("Select job"));
    expect(screen.getByTestId("custom-error-f-qual").textContent).toBe("Fill in Grade.");
    await user.type(screen.getByLabelText(/Grade/), "A");
    await user.click(primary("Continue"));
    await waitFor(() => expect(stepHeading()).toBe("Candidate details"));
    await fillToReview();
    // The review lists it with the other answers.
    expect(screen.getByText("Grade")).toBeTruthy();
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
    expect((mocks.mutate.mock.calls[0]?.[0] as { requirement: unknown }).requirement).toEqual({ id: "r1", answers: [], customFields: { "f-qual": "A" } });
  });

  it("T-2406: Try again sends the required custom fields too", async () => {
    mocks.job = "r1";
    mocks.items = [{ ...job("r1", "Cook"), requiredCustomFields: [{ id: "f-qual", label: "Qualification", type: "TEXT", options: [], hint: null }] }];
    mocks.mutate.mockImplementation((_vars, options: { onError: (error: Error) => void; onSettled: () => void }) => {
      options.onError(new mocks.NotPutForward({ id: "c9", name: "Deepa" }, "Fill in Qualification on the candidate before submitting."));
      options.onSettled();
    });
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Change/ }));
    await user.type(screen.getByLabelText("Qualification"), "BA");
    await user.click(primary("Continue"));
    await fillToReview();
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Fill in Qualification"));
    await user.click(primary("Try again"));
    expect(mocks.retry.mock.calls[0]?.[0]).toEqual({ id: "c9", requirement: { id: "r1", answers: [], customFields: { "f-qual": "BA" } } });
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

  it("keeps the guard after a save, while the page changes: Submit is busy and a second candidate is never sent (T-2396)", async () => {
    mocks.job = "r1";
    mocks.mutate.mockImplementation((_vars, options: { onSuccess: (saved: { id: string; name: string }) => void; onSettled: () => void }) => {
      options.onSuccess({ id: "c9", name: "Deepa" });
      options.onSettled();
    });
    render(<SubmitCandidateWizard />);
    const user = await fillToReview();
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
    // The route has not changed yet (the mocked push does nothing): the wizard is still on screen.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "Submit candidate" })).toBeNull();
    const busy = screen.getByRole("button", { name: "Submitting…" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    // Enter in the form submits it without the button.
    fireEvent.submit(screen.getByRole("form", { name: "Submit a candidate" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledTimes(1);
    // Nothing typed is left to lose once it is saved.
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
  });

  it("sends a second time after a failed first try (the guard resets when the request fails)", async () => {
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

describe("SubmitCandidateWizard client questions and profile (T-2457a, T-2502)", () => {
  const shift = { id: "c1", label: "Shift", type: "TEXT" as const, options: [], required: true };
  const confirm = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
  };

  it("a required client question left blank holds Select job back and is marked; once answered it is read back and sent", async () => {
    mocks.job = "r1";
    mocks.items = [{ ...job("r1", "Cook"), clientFields: [shift] }];
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Change" }));
    await user.click(primary("Continue"));
    expect(stepHeading()).toBe("Select job");
    expect(screen.getByTestId("client-errors")).toBeTruthy();
    await user.type(screen.getByLabelText("Shift"), " Night ");
    await user.click(primary("Continue"));
    await waitFor(() => expect(stepHeading()).toBe("Candidate details"));
    await fillToReview();
    expect(within(screen.getByRole("region", { name: "Select job" })).getByText("Night")).toBeTruthy();
    await confirm(user);
    expect((mocks.mutate.mock.calls[0]?.[0] as { requirement: unknown }).requirement).toEqual({ id: "r1", answers: [], clientFieldAnswers: { c1: "Night" } });
  });

  it("sends the qualification, industry and company typed on the candidate step; none is marked required", async () => {
    mocks.job = "r1";
    render(<SubmitCandidateWizard />);
    const user = userEvent.setup();
    for (const id of ["education", "sector", "currentCompany"]) expect(document.querySelector(`label[for="${id}"]`)?.textContent).not.toContain("*");
    await user.type(screen.getByLabelText("Qualification"), "B.Com");
    await user.type(screen.getByLabelText("Industry"), "Retail");
    await user.type(screen.getByLabelText("Current company"), "Deepa Stores");
    await fillToReview();
    await confirm(user);
    expect((mocks.mutate.mock.calls[0]?.[0] as { body: unknown }).body).toMatchObject({ education: "B.Com", sector: "Retail", currentCompany: "Deepa Stores" });
  });

  it("Try again sends the client answers too, as they are now", async () => {
    mocks.job = "r1";
    mocks.items = [{ ...job("r1", "Cook"), clientFields: [{ ...shift, required: false }] }];
    mocks.mutate.mockImplementation((_vars, options: { onError: (error: Error) => void; onSettled: () => void }) => {
      options.onError(new mocks.NotPutForward({ id: "c9", name: "Deepa" }, "This client needs Shift."));
      options.onSettled();
    });
    render(<SubmitCandidateWizard />);
    const user = await fillToReview();
    await confirm(user);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("This client needs Shift."));
    await user.type(screen.getByLabelText("Shift"), "Day");
    await user.click(primary("Try again"));
    expect(mocks.retry.mock.calls[0]?.[0]).toEqual({ id: "c9", requirement: { id: "r1", answers: [], clientFieldAnswers: { c1: "Day" } } });
  });
});

describe("SubmitCandidateWizard agency questions (T-2511)", () => {
  const product = { id: "product", label: "Product", type: "TEXT", options: [] };
  const deals = { id: "deals", label: "Deals a month", type: "NUMBER", options: [] };
  const confirm = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(primary("Submit candidate"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit candidate" }));
  };
  const sent = () => (mocks.mutate.mock.calls[0]?.[0] as { body: Record<string, unknown>; requirement?: unknown });

  it("asks them on the candidate step, reads them back and sends the answered ones", async () => {
    mocks.job = "r1";
    mocks.asked = [product, deals];
    render(<SubmitCandidateWizard />);
    expect(screen.getByText(/You can leave an additional detail blank/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/Product/), "Home loans");
    const user = await fillToReview();
    expect(screen.getByText("Home loans")).toBeTruthy();
    await confirm(user);
    expect(sent().body.customFields).toEqual({ product: "Home loans" });
  });

  it("all blank does not hold the submit and sends no answers", async () => {
    mocks.job = "r1";
    mocks.asked = [product];
    render(<SubmitCandidateWizard />);
    await confirm(await fillToReview());
    expect(sent().body).not.toHaveProperty("customFields");
  });

  it("a number that is not one holds the candidate step, by its field", async () => {
    mocks.job = "r1";
    mocks.asked = [deals];
    render(<SubmitCandidateWizard />);
    await userEvent.type(screen.getByLabelText(/Deals/), "ten");
    await userEvent.click(primary("Continue"));
    expect(stepHeading()).toBe("Candidate details");
    expect(screen.getByText("Enter a number for Deals a month.")).toBeTruthy();
  });

  it("one the chosen job needs is asked with the job only, and saved on the candidate and the submission check", async () => {
    mocks.asked = [product];
    mocks.job = "r1";
    mocks.items = [{ ...job("r1", "Cook"), requiredCustomFields: [{ id: "product", label: "Product", type: "TEXT", options: [], hint: null }] }];
    render(<SubmitCandidateWizard />);
    expect(screen.queryByLabelText(/Product/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    await userEvent.type(screen.getByLabelText(/Product/), "Cards");
    await userEvent.click(primary("Continue"));
    await waitFor(() => expect(stepHeading()).toBe("Candidate details"));
    await confirm(await fillToReview());
    expect(sent().body.customFields).toEqual({ product: "Cards" });
    expect(sent().requirement).toMatchObject({ customFields: { product: "Cards" } });
  });

  it("an answer alone counts as typed, so Cancel asks first", async () => {
    mocks.job = "r1";
    mocks.asked = [product];
    render(<SubmitCandidateWizard />);
    await userEvent.type(screen.getByLabelText(/Product/), "Cards");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeTruthy();
  });
});
