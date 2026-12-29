// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import type { CandidateField } from "@/lib/candidate-fields";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateWizardForm } from "./candidate-wizard-form";
import type { Candidate } from "./queries";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  upload: vi.fn(),
  parse: vi.fn(),
  check: vi.fn(),
  // Continue on the first step: the lookup as a promise.
  checkAsync: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  fields: [] as unknown[],
  // The candidate status (T-2442): the contact and the submission, as promises.
  logContact: vi.fn(),
  createSubmission: vi.fn(),
  // T-2460: the signed-in role ("Add question" is for the Owner and Managers) and the add-field call.
  role: "RECRUITER" as string,
  createField: vi.fn(),
}));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/components/patterns/client-custom-field-queries", () => ({
  useCreateClientCustomField: (clientId: string) => ({ mutate: (body: unknown, opts: unknown) => mocks.createField(clientId, body, opts), isPending: false, error: null }),
  useUpdateClientCustomField: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));
// The picker and the pre-screening questions load from the API; here the picker offers one requirement.
vi.mock("@/components/patterns/requirement-picker", () => ({
  RequirementPicker: (props: { onSelect: (option: unknown) => void; error?: string }) => (
    <div>
      <button type="button" onClick={() => props.onSelect({ id: "r1", title: "Accountant", detail: "REQ-0001 · Deepa Textiles", requiredFields: [], clientId: "cl1" })}>
        Pick Accountant
      </button>
      <button type="button" onClick={() => props.onSelect({ id: "r2", title: "Cashier", detail: "REQ-0002 · Deepa Stores", requiredFields: ["currentCtc"] })}>
        Pick Cashier
      </button>
      {props.error && <p>{props.error}</p>}
    </div>
  ),
}));
vi.mock("@/components/patterns/prescreen-answers", () => ({ PrescreenAnswers: () => null }));
vi.mock("../pipeline/_components/queries", () => ({
  useCreateSubmission: () => ({ mutateAsync: mocks.createSubmission, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: () => ({ data: { items: mocks.fields } }) }));
vi.mock("@/lib/datetime", async (original) => ({ ...(await original<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-11-27" }));
vi.mock("./queries", () => ({
  useCreateCandidate: () => ({ mutate: mocks.create, isPending: false, error: null }),
  useUploadResume: () => ({ mutateAsync: mocks.upload, isPending: false }),
  useParseResume: () => ({ mutate: mocks.parse, isPending: false }),
  useCheckDuplicates: () => ({ mutate: mocks.check, mutateAsync: mocks.checkAsync }),
  useLogCandidateContact: () => ({ mutateAsync: mocks.logContact, isPending: false }),
}));

const onSaved = vi.fn();
const onBack = vi.fn();
const onDirty = vi.fn();
const onCancel = vi.fn();

const SAVED = { id: "c1", name: "Deepa" } as Candidate;
/** The duplicates lookup's answer when nobody has the phone or email. */
const FREE = { phoneTaken: false, emailTaken: false, matches: [] };
const PHONE_TAKEN = { phoneTaken: true, emailTaken: false, matches: [{ id: "c7", code: 7, name: "Deepa Rao", phone: "9876543210", email: null, archivedAt: null }] };

function setup() {
  render(<CandidateWizardForm breadcrumb={[{ label: "Candidates", href: "/candidates" }]} onCancel={onCancel} onSaved={onSaved} onBack={onBack} onDirty={onDirty} />);
  return userEvent.setup();
}

const heading = (name: string) => screen.getByRole("heading", { level: 2, name });
const form = () => (screen.getByLabelText(/Full name/) as HTMLInputElement).closest("form") as HTMLFormElement;
const input = (label: RegExp | string) => screen.getByLabelText(label) as HTMLInputElement;

/** Types the two required fields and presses Continue until Review. */
async function toReview(user: ReturnType<typeof userEvent.setup>) {
  await user.type(input(/Full name/), "Deepa");
  await user.type(input(/Mobile number/), "9876543210");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { level: 2, name: "Profile" });
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.click(screen.getByRole("button", { name: "Continue to review" }));
}

beforeEach(() => {
  installDomPolyfills();
  mocks.fields = [];
  for (const fn of [mocks.create, mocks.upload, mocks.parse, mocks.check, mocks.checkAsync, mocks.toastSuccess, mocks.toastError, mocks.logContact, mocks.createSubmission, onSaved, onBack, onDirty, onCancel]) fn.mockReset();
  mocks.checkAsync.mockResolvedValue(FREE);
  mocks.role = "RECRUITER";
  mocks.createField.mockReset();
  mocks.logContact.mockResolvedValue({});
  mocks.createSubmission.mockResolvedValue({ id: "s1", candidate: { name: "Deepa" }, requirement: { title: "Accountant" } });
});
afterEach(cleanup);

describe("CandidateWizardForm steps", () => {
  it("opens on Candidate and refuses Continue until the name and mobile number are in", async () => {
    const user = setup();
    expect(heading("Candidate")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(heading("Candidate")).toBeTruthy();
    expect(screen.getByText("Enter the full name.")).toBeTruthy();
    expect(screen.getByText("Enter the mobile number.")).toBeTruthy();
    expect(input(/Full name/).getAttribute("aria-invalid")).toBe("true");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("clears a field's error as soon as its value is valid, without waiting for Continue (T-2395)", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Enter the full name.")).toBeTruthy();
    expect(screen.getByText("Enter the mobile number.")).toBeTruthy();

    await user.type(input(/Full name/), "D");
    expect(screen.queryByText("Enter the full name.")).toBeNull();
    expect(input(/Full name/).getAttribute("aria-invalid")).toBeNull();
    // The other field's error stays, and typing keeps the focus where it is.
    expect(screen.getByText("Enter the mobile number.")).toBeTruthy();
    expect(document.activeElement).toBe(input(/Full name/));

    await user.type(input(/Mobile number/), "98765");
    expect(screen.queryByText("Enter the mobile number.")).toBeNull();
    expect(screen.getByText("Enter a 10-digit mobile number, with or without +91.")).toBeTruthy();
    expect(document.activeElement).toBe(input(/Mobile number/));
    await user.type(input(/Mobile number/), "43210");
    expect(screen.queryByText("Enter a 10-digit mobile number, with or without +91.")).toBeNull();
    expect(input(/Mobile number/).getAttribute("aria-invalid")).toBeNull();
  });

  it("does not show an error for a field the person has not been told about while typing", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(input(/Email/), "bad");
    expect(screen.queryByText("Enter a valid email address.")).toBeNull();
  });

  it("puts the focus on the first bad field when Continue is refused", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(document.activeElement).toBe(input(/Full name/));
  });

  it("refuses a mobile number that is not an Indian mobile number", async () => {
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "12345");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Enter a 10-digit mobile number, with or without +91.")).toBeTruthy();
    expect(heading("Candidate")).toBeTruthy();
  });

  it("walks Candidate, Profile, Source and resume, Review, sending nothing before the last step", async () => {
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Profile" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(heading("Source and resume")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(heading("Review and add")).toBeTruthy();
    expect(screen.getByText("All required information has been completed.")).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Add candidate" })).toBeTruthy();
  });

  it("refuses a profile figure on its own step", async () => {
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(input(/Current CTC/), "4 lakh");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(heading("Profile")).toBeTruthy();
    expect(screen.getByText("Enter the amount in rupees, like 450000 or 450000.50.")).toBeTruthy();
  });

  it("refuses a custom number field that is not a number, by the field, and clears it on the next edit", async () => {
    mocks.fields = [{ id: "f1", label: "Height (cm)", type: "NUMBER", options: [], hint: null, entity: "CANDIDATE", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false } satisfies CandidateField];
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(input("Height (cm)"), "tall");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(heading("Profile")).toBeTruthy();
    expect(screen.getByText("Enter a number for Height (cm).")).toBeTruthy();
    await user.clear(input("Height (cm)"));
    expect(screen.queryByText("Enter a number for Height (cm).")).toBeNull();
  });

  it("goes back a step with Previous and opens a step from a review card's Edit", async () => {
    const user = setup();
    await toReview(user);
    await user.click(screen.getByRole("button", { name: "Edit Profile" }));
    expect(heading("Profile")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(heading("Candidate")).toBeTruthy();
    expect(input(/Full name/).value).toBe("Deepa");
  });

  it("reads back what was typed on the review step", async () => {
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(input("Years"), "2");
    await user.type(input(/Current location/), "Pune");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    const profile = screen.getByRole("region", { name: "Profile" });
    expect(profile.textContent).toContain("2 years");
    expect(profile.textContent).toContain("Pune");
    expect(profile.textContent).toContain("Not stated");
  });
});

describe("CandidateWizardForm save", () => {
  it("sends the same body the sheet sent, once, and hands the saved candidate to the page", async () => {
    mocks.create.mockImplementation((_body: unknown, options: { onSuccess: (candidate: Candidate) => void }) => options.onSuccess(SAVED));
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "98765 43210");
    await user.type(input(/Email/), "deepa@example.com");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(input("Years"), "2");
    await user.type(input("Months"), "6");
    await user.type(input(/Current CTC/), "450000");
    await user.type(input(/Notice period/), "30");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(input(/Notes/), "Call after 6 pm");
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.create.mock.calls[0]?.[0]).toEqual({
      name: "Deepa",
      phone: "98765 43210",
      email: "deepa@example.com",
      currentCompany: null,
      experienceMonths: 30,
      currentCtcPaise: 45_000_000,
      expectedCtcPaise: null,
      noticePeriodDays: 30,
      currentLocation: null,
      education: null,
      skills: null,
      dateOfBirth: null,
      gender: null,
      sector: null,
      source: null,
      cvSharedWith: null,
      ownsTwoWheeler: null,
      notes: "Call after 6 pm",
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(SAVED));
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Deepa added.");
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("sends the custom field values when the agency has live fields", async () => {
    mocks.fields = [{ id: "f1", label: "Height (cm)", type: "NUMBER", options: [], hint: null, entity: "CANDIDATE", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false } satisfies CandidateField];
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(input("Height (cm)"), "172");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByRole("region", { name: "Profile" }).textContent).toContain("172");
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({ customFields: { f1: 172 } });
  });

  it("keeps Add candidate disabled after the add succeeds, so a second click cannot post twice (T-2386b)", async () => {
    mocks.create.mockImplementation((_body: unknown, options: { onSuccess: (candidate: Candidate) => void }) => options.onSuccess(SAVED));
    const user = setup();
    await toReview(user);
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    const saving = (await screen.findByRole("button", { name: "Saving…" })) as HTMLButtonElement;
    expect(saving.disabled).toBe(true);
    fireEvent.submit(form());
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("sends one request for two rapid submits while the first is in flight (T-2386c)", async () => {
    const user = setup();
    await toReview(user);
    fireEvent.submit(form());
    fireEvent.submit(form());
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("lets Add candidate try again after the request fails", async () => {
    mocks.create.mockImplementation((_body: unknown, options: { onError: (error: Error) => void }) => options.onError(new Error("Network down")));
    const user = setup();
    await toReview(user);
    fireEvent.submit(form());
    fireEvent.submit(form());
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(heading("Review and add")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("goes back to the step of a field the API refuses", async () => {
    mocks.create.mockImplementation((_body: unknown, options: { onError: (error: Error) => void }) =>
      options.onError(new ApiError(400, ["The notice period can be at most 365 days."], undefined, { noticePeriodDays: ["The notice period can be at most 365 days."] })),
    );
    const user = setup();
    await toReview(user);
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(heading("Profile")).toBeTruthy();
  });

  it("stays on Review for a refusal no step shows (a conflict)", async () => {
    mocks.create.mockImplementation((_body: unknown, options: { onError: (error: Error) => void }) => options.onError(new ApiError(409, ["Another candidate has this phone number."])));
    const user = setup();
    await toReview(user);
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(heading("Review and add")).toBeTruthy();
  });

  it("checks every step before it sends when a tab opened Review past a step that now fails", async () => {
    const user = setup();
    await toReview(user);
    await user.click(screen.getByRole("button", { name: "Edit Candidate" }));
    await user.clear(input(/Full name/));
    await user.click(screen.getByRole("button", { name: /Review and add/ }));
    expect(screen.getByText(/Still missing: Candidate: Enter the full name\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(heading("Candidate")).toBeTruthy();
    expect(screen.getByText("Enter the full name.")).toBeTruthy();
  });
});

describe("CandidateWizardForm resume", () => {
  const pdf = () => new File(["%PDF"], "deepa.pdf", { type: "application/pdf" });

  /** On the Source step with the required fields typed. */
  async function toSource(user: ReturnType<typeof userEvent.setup>, typed = true) {
    if (typed) {
      await user.type(input(/Full name/), "Deepa");
      await user.type(input(/Mobile number/), "9876543210");
      await user.click(screen.getByRole("button", { name: "Continue" }));
      await user.click(screen.getByRole("button", { name: "Continue" }));
    }
  }

  it("fills the empty fields from the parsed resume and never overwrites what was typed", async () => {
    mocks.parse.mockImplementation((_file: File, options: { onSuccess: (parsed: unknown) => void }) =>
      options.onSuccess({ textFound: true, name: "Someone Else", phone: "9000000000", email: "deepa@example.com", dateOfBirth: "1995-03-10", education: "B.Com", skills: "Tally", experienceMonths: 30, gender: "FEMALE" }),
    );
    const user = setup();
    await toSource(user);
    await user.upload(input("Resume"), pdf());
    expect(mocks.parse).toHaveBeenCalledOnce();
    expect(input(/Full name/).value).toBe("Deepa");
    expect(input(/Mobile number/).value).toBe("9876543210");
    expect(input(/Email/).value).toBe("deepa@example.com");
    expect(input(/Date of birth/).value).toBe("1995-03-10");
    expect(input("Education").value).toBe("B.Com");
    expect(input("Skills").value).toBe("Tally");
    expect(input("Years").value).toBe("2");
    expect(input("Months").value).toBe("6");
    expect(screen.getByRole("status").textContent).toBe("Filled from the resume: email, date of birth, education, skills, experience, gender. Check them on the review step before you add.");
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByRole("region", { name: "Candidate" }).textContent).toContain("Female");
    expect(screen.getByRole("region", { name: "Source and resume" }).textContent).toContain("deepa.pdf");
  });

  it("says so when the resume has no text, nothing new, or cannot be read", async () => {
    const user = setup();
    await toSource(user);
    mocks.parse.mockImplementationOnce((_file: File, options: { onSuccess: (parsed: unknown) => void }) => options.onSuccess({ textFound: false }));
    await user.upload(input("Resume"), pdf());
    expect(screen.getByRole("status").textContent).toBe("No text could be read from this file. Fill the form by hand.");
    mocks.parse.mockImplementationOnce((_file: File, options: { onSuccess: (parsed: unknown) => void }) =>
      options.onSuccess({ textFound: true, name: "X", phone: "9000000000", email: null, dateOfBirth: null, education: null, skills: null, experienceMonths: null, gender: null }),
    );
    await user.upload(input("Resume"), pdf());
    expect(screen.getByRole("status").textContent).toBe("Nothing new to fill from this resume.");
    mocks.parse.mockImplementationOnce((_file: File, options: { onError: () => void }) => options.onError());
    await user.upload(input("Resume"), pdf());
    expect(screen.getByRole("status").textContent).toBe("The resume could not be read. Fill the form by hand.");
  });

  it("refuses a file that is not a resume: it is not parsed and blocks the step", async () => {
    const user = setup();
    await toSource(user);
    fireEvent.change(input("Resume"), { target: { files: [new File(["x"], "photo.png", { type: "image/png" })] } });
    expect(mocks.parse).not.toHaveBeenCalled();
    expect(input("Resume").getAttribute("aria-invalid")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(heading("Source and resume")).toBeTruthy();
  });

  it("uploads the resume after the candidate is saved and hands both to the page", async () => {
    mocks.create.mockImplementation((_body: unknown, options: { onSuccess: (candidate: Candidate) => void }) => options.onSuccess(SAVED));
    mocks.upload.mockResolvedValue({ fileName: "deepa.pdf" });
    const user = setup();
    await toSource(user);
    await user.upload(input("Resume"), pdf());
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(mocks.upload.mock.calls[0]?.[0]).toMatchObject({ id: "c1" });
    expect(onSaved).toHaveBeenCalledWith({ ...SAVED, resume: { fileName: "deepa.pdf" } });
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Deepa added.");
  });

  it("keeps the saved candidate when the upload fails and says the resume is missing", async () => {
    mocks.create.mockImplementation((_body: unknown, options: { onSuccess: (candidate: Candidate) => void }) => options.onSuccess(SAVED));
    mocks.upload.mockRejectedValue(new ApiError(413, ["The file is too large."]));
    const user = setup();
    await toSource(user);
    await user.upload(input("Resume"), pdf());
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(SAVED));
    expect(mocks.toastError).toHaveBeenCalledWith("Deepa added, but the resume was not uploaded: The file is too large. Open the candidate to add it again.");
    expect(mocks.create).toHaveBeenCalledOnce();
  });
});

describe("CandidateWizardForm duplicate check, dirty and back", () => {
  it("asks whether the mobile number is taken on blur and shows the warning under the field", async () => {
    mocks.check.mockImplementation((_query: unknown, options: { onSuccess: (check: unknown) => void }) => options.onSuccess({ phoneTaken: true, emailTaken: false, matches: [] }));
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.tab();
    expect(mocks.check).toHaveBeenCalledExactlyOnceWith({ phone: "9876543210" }, expect.anything());
    expect(screen.getByText("Another recruiter already has a candidate with this phone number.")).toBeTruthy();
  });

  it("stays on the first step when Continue finds the mobile number taken, naming who has it (T-2395)", async () => {
    mocks.checkAsync.mockResolvedValue(PHONE_TAKEN);
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Deepa Rao (CAND-0007) already has this phone number.")).toBeTruthy();
    expect(mocks.checkAsync).toHaveBeenCalledExactlyOnceWith({ phone: "9876543210" });
    expect(heading("Candidate")).toBeTruthy();
    expect(input(/Mobile number/).getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(input(/Mobile number/)));
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("looks the email up with the phone on Continue and blocks on a taken email", async () => {
    mocks.checkAsync.mockResolvedValue({ phoneTaken: false, emailTaken: true, matches: [] });
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.type(input(/Email/), "deepa@example.com");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Another recruiter already has a candidate with this email.")).toBeTruthy();
    expect(mocks.checkAsync).toHaveBeenCalledExactlyOnceWith({ phone: "9876543210", email: "deepa@example.com" });
    expect(heading("Candidate")).toBeTruthy();
  });

  it("moves on once the taken number is changed to a free one", async () => {
    mocks.checkAsync.mockResolvedValueOnce(PHONE_TAKEN);
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Deepa Rao (CAND-0007) already has this phone number.");
    await user.clear(input(/Mobile number/));
    await user.type(input(/Mobile number/), "9876543211");
    expect(screen.queryByText(/already has this phone number/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Profile" })).toBeTruthy();
  });

  it("does not look anything up while the step's own checks fail", async () => {
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "12345");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(mocks.checkAsync).not.toHaveBeenCalled();
  });

  it("lets the step pass when the lookup itself fails: the API checks again on add", async () => {
    mocks.checkAsync.mockRejectedValue(new Error("network"));
    const user = setup();
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Profile" })).toBeTruthy();
  });

  it("does not say everything is complete on Review, and sends nothing, while a taken number stands (T-2395)", async () => {
    // The blur check finds the number taken after the tabs already opened Review.
    const user = setup();
    await toReview(user);
    await user.click(screen.getByRole("button", { name: "Edit Candidate" }));
    mocks.check.mockImplementation((_query: unknown, options: { onSuccess: (check: unknown) => void }) => options.onSuccess(PHONE_TAKEN));
    await user.click(input(/Mobile number/));
    await user.click(screen.getByRole("button", { name: /Review and add/ }));
    expect(heading("Review and add")).toBeTruthy();
    expect(screen.queryByText("All required information has been completed.")).toBeNull();
    expect(screen.getByText(/Still missing: Candidate: Deepa Rao \(CAND-0007\) already has this phone number\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(heading("Candidate")).toBeTruthy();
  });

  it("does not look up a half-typed email: no request, so no 400 (T-2395)", async () => {
    const user = setup();
    await user.type(input(/Email/), "bad");
    await user.tab();
    await user.type(input(/Email/), "@example");
    await user.tab();
    expect(mocks.check).not.toHaveBeenCalled();
    await user.type(input(/Email/), ".com");
    await user.tab();
    expect(mocks.check).toHaveBeenCalledExactlyOnceWith({ email: "bad@example.com" }, expect.anything());
  });

  it("checks the email too, skips an empty or half-typed value, and drops the warning on the next keystroke", async () => {
    mocks.check.mockImplementation((_query: unknown, options: { onSuccess: (check: unknown) => void }) => options.onSuccess({ phoneTaken: false, emailTaken: true, matches: [] }));
    const user = setup();
    await user.type(input(/Mobile number/), "98765");
    await user.tab();
    expect(mocks.check).not.toHaveBeenCalled();
    await user.tab();
    expect(mocks.check).not.toHaveBeenCalled();
    await user.type(input(/Email/), "deepa@example.com");
    await user.tab();
    expect(mocks.check).toHaveBeenCalledExactlyOnceWith({ email: "deepa@example.com" }, expect.anything());
    expect(screen.getByText("Another recruiter already has a candidate with this email.")).toBeTruthy();
    await user.type(input(/Email/), "x");
    expect(screen.queryByText("Another recruiter already has a candidate with this email.")).toBeNull();
  });

  it("shows no warning when the check itself fails", async () => {
    mocks.check.mockImplementation((_query: unknown, options: { onError: () => void }) => options.onError());
    const user = setup();
    await user.type(input(/Mobile number/), "9876543210");
    await user.tab();
    expect(screen.queryByText(/already has/)).toBeNull();
  });

  it("tells the page the form is dirty once something is typed, not before", async () => {
    const user = setup();
    expect(onDirty).not.toHaveBeenCalled();
    await user.type(input(/Full name/), "D");
    expect(onDirty).toHaveBeenLastCalledWith(true);
  });

  it("sends Cancel, the back link and the Candidates breadcrumb to the page", async () => {
    const user = setup();
    await user.click(screen.getByRole("link", { name: /Back to candidates/ }));
    expect(onBack).toHaveBeenLastCalledWith("/candidates");
    await user.click(screen.getByRole("link", { name: "Candidates" }));
    expect(onBack).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("shows the helper panel with the step checklist and three hints", () => {
    setup();
    const help = screen.getByRole("complementary", { name: "Help" });
    expect(help.textContent).toContain("A new candidate");
    expect(help.querySelectorAll("ol li")).toHaveLength(4);
    expect(help.querySelectorAll("ul li")).toHaveLength(3);
  });
});

describe("CandidateWizardForm candidate status (T-2442)", () => {
  function setupStatus() {
    render(<CandidateWizardForm breadcrumb={[{ label: "Candidates", href: "/candidates" }]} onCancel={onCancel} onSaved={onSaved} onBack={onBack} onDirty={onDirty} canPutForward />);
    return userEvent.setup();
  }

  /** Name and mobile number, then on to "Source and resume". */
  async function toSourceStep(user: ReturnType<typeof userEvent.setup>, ctc = "") {
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("heading", { level: 2, name: "Profile" });
    if (ctc) await user.type(input(/Current CTC/), ctc);
    await user.click(screen.getByRole("button", { name: "Continue" }));
  }

  const saves = () => mocks.create.mockImplementation((_body: unknown, options: { onSuccess: (candidate: Candidate) => void }) => options.onSuccess(SAVED));

  it("is not shown to someone who may not put a candidate forward", async () => {
    const user = setup();
    await toReview(user);
    expect(screen.queryByRole("radiogroup", { name: "Candidate status" })).toBeNull();
  });

  it("starts at Not asked yet with nothing more to fill, and adds only the candidate", async () => {
    saves();
    const user = setupStatus();
    await toSourceStep(user);
    expect((screen.getByRole("radio", { name: "Not asked yet" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText("Pick Accountant")).toBeNull();
    expect(screen.queryByLabelText(/Reason/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(SAVED));
    expect(mocks.logContact).not.toHaveBeenCalled();
    expect(mocks.createSubmission).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Deepa added.");
  });

  it("on Interested shows the requirement picker and asks for one before it moves on", async () => {
    const user = setupStatus();
    await toSourceStep(user);
    await user.click(screen.getByRole("radio", { name: "Interested" }));
    expect(screen.getByText("Pick Accountant")).toBeTruthy();
    expect(screen.queryByLabelText("Interview date")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(heading("Source and resume")).toBeTruthy();
    expect(screen.getByText("Choose a requirement.")).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("Interested with a client that requires nothing: the candidate, the Interested contact, then the submission with the interview", async () => {
    saves();
    const user = setupStatus();
    await toSourceStep(user);
    await user.click(screen.getByRole("radio", { name: "Interested" }));
    await user.click(screen.getByText("Pick Accountant"));
    expect(screen.queryByText(/This client requires/)).toBeNull();
    await user.type(screen.getByLabelText("Interview date"), "2099-12-01");
    // The interview needs the details every client form carries (T-2540): the step names them and stays.
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByText(/needs the candidate's email, qualification, experience and date of birth before an interview is booked/)).toBeTruthy();
    for (const [id, value] of [["email", "deepa@example.com"], ["education", "B.Com"], ["expYears", "0"], ["dateOfBirth", "2000-03-31"]] as const) {
      fireEvent.change(document.getElementById(id)!, { target: { value } });
    }
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    const source = screen.getByRole("region", { name: "Source and resume" }).textContent ?? "";
    expect(source).toContain("Interested (Call)");
    expect(source).toContain("Accountant · REQ-0001 · Deepa Textiles");
    expect(source).toContain("1 Dec 2099, time not set");
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(SAVED));
    expect(mocks.logContact).toHaveBeenCalledExactlyOnceWith({ id: "c1", channel: "CALL", outcome: "INTERESTED", note: null });
    expect(mocks.createSubmission).toHaveBeenCalledExactlyOnceWith({ candidateId: "c1", requirementId: "r1", answers: [], interviewAt: "2099-12-01", interviewMode: null, interviewerName: null, interviewLocation: null });
    expect(mocks.logContact.mock.invocationCallOrder[0]).toBeLessThan(mocks.createSubmission.mock.invocationCallOrder[0] ?? 0);
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Deepa added for Accountant, interview scheduled.");
  });

  it("Interested with a client's required field missing: names it and holds the step until it is filled", async () => {
    saves();
    const user = setupStatus();
    await toSourceStep(user);
    await user.click(screen.getByRole("radio", { name: "Interested" }));
    await user.click(screen.getByText("Pick Cashier"));
    expect(screen.getByText(/This client requires/).parentElement?.textContent).toBe("This client requires: current CTC.");
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(heading("Source and resume")).toBeTruthy();
    expect(screen.getByText(/The client needs the candidate's current CTC/)).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("Interested with the client's required field filled on Profile goes through", async () => {
    saves();
    const user = setupStatus();
    await toSourceStep(user, "450000");
    await user.click(screen.getByRole("radio", { name: "Interested" }));
    await user.click(screen.getByText("Pick Cashier"));
    expect(screen.queryByText(/The client needs the candidate's/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({ currentCtcPaise: 45000000 });
    expect(mocks.createSubmission).toHaveBeenCalledWith({ candidateId: "c1", requirementId: "r2", answers: [] });
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Deepa added to the pipeline for Accountant.");
  });

  it("Not interested hides the requirement, asks for the reason, and logs it without a pipeline row", async () => {
    saves();
    const user = setupStatus();
    await toSourceStep(user);
    await user.click(screen.getByRole("radio", { name: "Interested" }));
    await user.click(screen.getByRole("radio", { name: "Not interested" }));
    expect(screen.queryByText("Pick Accountant")).toBeNull();
    expect(screen.queryByLabelText("Interview date")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByText("Give a reason for Not interested.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Happy where they are");
    expect(screen.queryByText("Give a reason for Not interested.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(SAVED));
    expect(mocks.logContact).toHaveBeenCalledExactlyOnceWith({ id: "c1", channel: "CALL", outcome: "NOT_INTERESTED", note: "Happy where they are" });
    expect(mocks.createSubmission).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Deepa added as Not interested.");
  });

  it("No response asks for the reason and logs that outcome without a pipeline row (T-2458)", async () => {
    saves();
    const user = setupStatus();
    await toSourceStep(user);
    await user.click(screen.getByRole("radio", { name: "No response" }));
    expect(screen.queryByText("Pick Accountant")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByText("Give a reason for No response.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Rang twice");
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByRole("region", { name: "Source and resume" }).textContent).toContain("No response (Call)");
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(SAVED));
    expect(mocks.logContact).toHaveBeenCalledExactlyOnceWith({ id: "c1", channel: "CALL", outcome: "NO_RESPONSE", note: "Rang twice" });
    expect(mocks.createSubmission).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Deepa added as No response.");
  });

  it("Connected asks for the reason and logs CONTACTED without a pipeline row (T-2467)", async () => {
    saves();
    const user = setupStatus();
    await toSourceStep(user);
    await user.click(screen.getByRole("radio", { name: "Connected" }));
    expect(screen.queryByText("Pick Accountant")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByText("Give a reason for Connected.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Will think and call back");
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByRole("region", { name: "Source and resume" }).textContent).toContain("Connected (Call)");
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(SAVED));
    expect(mocks.logContact).toHaveBeenCalledExactlyOnceWith({ id: "c1", channel: "CALL", outcome: "CONTACTED", note: "Will think and call back" });
    expect(mocks.createSubmission).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Deepa added as Connected.");
  });

  it("keeps the candidate when the pipeline step fails: the sentence inline, and Try again adds only the submission", async () => {
    saves();
    mocks.createSubmission.mockRejectedValueOnce(new ApiError(400, ["Answer the pre-screening question."]));
    const user = setupStatus();
    await toSourceStep(user);
    await user.click(screen.getByRole("radio", { name: "Interested" }));
    await user.click(screen.getByText("Pick Accountant"));
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(await screen.findByText("Deepa is added, but not put forward: Answer the pre-screening question. Fix it and press Try again, or open the candidate.")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    // Nothing typed is lost by leaving now: the candidate is saved.
    expect(onDirty).toHaveBeenLastCalledWith(false);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(SAVED));
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.logContact).toHaveBeenCalledOnce();
    expect(mocks.createSubmission).toHaveBeenCalledTimes(2);
  });

  it("opens the saved candidate from the inline error without trying again", async () => {
    saves();
    mocks.logContact.mockRejectedValueOnce(new ApiError(409, ["This candidate is in the contact cool-down."]));
    const user = setupStatus();
    await toSourceStep(user);
    await user.click(screen.getByRole("radio", { name: "Not interested" }));
    await user.type(screen.getByLabelText(/Reason/), "Happy where they are");
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(await screen.findByText(/Deepa is added, but saved without the status: This candidate is in the contact cool-down\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Open the candidate" }));
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(SAVED);
    expect(mocks.createSubmission).not.toHaveBeenCalled();
  });

  it("uploads the resume once even when Try again runs", async () => {
    saves();
    mocks.upload.mockResolvedValue({ fileName: "deepa.pdf" });
    mocks.createSubmission.mockRejectedValueOnce(new ApiError(500, ["Something went wrong."]));
    const user = setupStatus();
    await toSourceStep(user);
    await user.upload(input("Resume"), new File(["%PDF"], "deepa.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("radio", { name: "Interested" }));
    await user.click(screen.getByText("Pick Accountant"));
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await screen.findByRole("button", { name: "Try again" });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(mocks.upload).toHaveBeenCalledOnce();
  });
});

describe("CandidateWizardForm Interested: inline Add question (T-2460)", () => {
  const night = { id: "f9", label: "Night shifts", type: "TEXT", options: [], required: true, position: 0 };

  function setupStatus() {
    render(<CandidateWizardForm breadcrumb={[{ label: "Candidates", href: "/candidates" }]} onCancel={onCancel} onSaved={onSaved} onBack={onBack} onDirty={onDirty} canPutForward />);
    return userEvent.setup();
  }

  async function toInterested(user: ReturnType<typeof userEvent.setup>) {
    await user.type(input(/Full name/), "Deepa");
    await user.type(input(/Mobile number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("heading", { level: 2, name: "Profile" });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("radio", { name: "Interested" }));
  }

  it.each(["BOSS", "MANAGER"])("offers Add question to %s once a requirement is picked", async (role) => {
    mocks.role = role;
    const user = setupStatus();
    await toInterested(user);
    expect(screen.queryByRole("button", { name: /Add question/ })).toBeNull();
    await user.click(screen.getByText("Pick Accountant"));
    expect(screen.getByRole("button", { name: /Add question/ })).toBeTruthy();
  });

  it.each(["TL", "RECRUITER"])("offers no Add question to %s", async (role) => {
    mocks.role = role;
    const user = setupStatus();
    await toInterested(user);
    await user.click(screen.getByText("Pick Accountant"));
    expect(screen.queryByRole("button", { name: /Add question/ })).toBeNull();
  });

  it("offers no Add question when the picked requirement does not name its client", async () => {
    mocks.role = "BOSS";
    const user = setupStatus();
    await toInterested(user);
    await user.click(screen.getByText("Pick Cashier"));
    expect(screen.queryByRole("button", { name: /Add question/ })).toBeNull();
  });

  it("a new required question is asked at once and holds the step until it is answered, then is sent", async () => {
    mocks.role = "BOSS";
    mocks.create.mockImplementation((_body: unknown, options: { onSuccess: (candidate: Candidate) => void }) => options.onSuccess(SAVED));
    mocks.createField.mockImplementation((_clientId: string, _body: unknown, opts: { onSuccess: (f: unknown) => void }) => opts.onSuccess(night));
    const user = setupStatus();
    await toInterested(user);
    await user.click(screen.getByText("Pick Accountant"));
    await user.click(screen.getByRole("button", { name: /Add question/ }));
    await user.type(screen.getByLabelText(/^Name/), "Night shifts");
    await user.click(screen.getByRole("checkbox", { name: /Required/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.createField.mock.calls[0]?.slice(0, 2)).toEqual(["cl1", { label: "Night shifts", type: "TEXT", options: [], required: true }]);
    // The dialog's Save stays in the dialog: the wizard does not move on or save.
    expect(heading("Source and resume")).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(heading("Source and resume")).toBeTruthy();
    expect(screen.getByText('Answer "Night shifts".')).toBeTruthy();
    await user.type(screen.getByLabelText(/Night shifts/), "Yes");
    await user.click(screen.getByRole("button", { name: "Continue to review" }));
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await waitFor(() => expect(mocks.createSubmission).toHaveBeenCalled());
    expect(mocks.createSubmission.mock.calls[0]?.[0]).toMatchObject({ requirementId: "r1", clientFieldAnswers: { f9: "Yes" } });
  });
});
