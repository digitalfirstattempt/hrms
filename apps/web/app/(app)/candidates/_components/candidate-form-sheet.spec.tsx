// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateFormSheet } from "./candidate-form-sheet";
import type { Candidate } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; mutateAsync?: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const q = vi.hoisted(() => ({ useCheckDuplicates: vi.fn(), useCreateCandidate: vi.fn(), useUpdateCandidate: vi.fn(), useUploadResume: vi.fn() }));
const fieldsHook = vi.hoisted(() => ({ useCandidateFields: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("@/lib/candidate-fields", () => fieldsHook);
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
let upload: Mutation;
let check: Mutation;

const candidate = (over: Record<string, unknown> = {}) =>
  ({
    id: "c1",
    code: 12,
    name: "Deepa Candidate",
    phone: "9876543210",
    email: "deepa@example.com",
    currentCompany: "Deepa Textiles",
    experienceMonths: 30,
    currentCtcPaise: 45000000,
    expectedCtcPaise: null,
    noticePeriodDays: 30,
    currentLocation: "Pune",
    education: "B.Com",
    ownsTwoWheeler: true,
    notes: "Call after 5.",
    vendor: null,
    vendorRemark: null,
    resume: null,
    customFields: {},
    ...over,
  }) as unknown as Candidate;

const onOpenChange = vi.fn();
const onSaved = vi.fn();
const show = (c: Candidate | null = null) => render(<CandidateFormSheet candidate={c} open onOpenChange={onOpenChange} onSaved={onSaved} />);

const fill = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText(/^Full name/), "  Deepa New ");
  await user.type(screen.getByLabelText(/^Mobile number/), "9876543210");
};
const submit = (user: ReturnType<typeof userEvent.setup>, name = "Add candidate") => user.click(screen.getByRole("button", { name }));

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  upload = { ...mut(), mutateAsync: vi.fn() };
  check = mut();
  q.useCreateCandidate.mockReturnValue(create);
  q.useUpdateCandidate.mockReturnValue(update);
  q.useUploadResume.mockReturnValue(upload);
  q.useCheckDuplicates.mockReturnValue(check);
  fieldsHook.useCandidateFields.mockReturnValue({ data: { items: [] } });
});
afterEach(cleanup);

describe("CandidateFormSheet add", () => {
  it("renders nothing while closed", () => {
    render(<CandidateFormSheet candidate={null} open={false} onOpenChange={onOpenChange} onSaved={onSaved} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("creates with only a name and phone, sending nulls for the rest", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByText("Add candidate", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    await fill(user);
    await submit(user);
    const [body, opts] = create.mutate.mock.calls[0];
    expect(body).toEqual({
      name: "Deepa New",
      phone: "9876543210",
      email: null,
      currentCompany: null,
      experienceMonths: null,
      currentCtcPaise: null,
      expectedCtcPaise: null,
      noticePeriodDays: null,
      currentLocation: null,
      education: null,
      ownsTwoWheeler: null,
      notes: null,
    });
    await act(async () => opts.onSuccess({ name: "Deepa New", id: "n1" }));
    expect(toast.success).toHaveBeenCalledWith("Deepa New added.");
    expect(onSaved).toHaveBeenCalledWith({ name: "Deepa New", id: "n1" });
  });

  it("sends experience, CTC, notice and two-wheeler choice in their units", async () => {
    const user = userEvent.setup();
    show();
    await fill(user);
    await user.type(screen.getByLabelText("Years"), "2");
    await user.type(screen.getByLabelText("Months"), "6");
    await user.type(screen.getByLabelText(/^Current CTC/), "4,50,000.50");
    await user.type(screen.getByLabelText(/^Expected CTC/), "550000");
    await user.type(screen.getByLabelText(/^Notice period/), "45");
    await user.type(screen.getByLabelText(/^Current location/), "Pune");
    await user.click(screen.getByRole("combobox", { name: /Owns a two-wheeler/ }));
    await user.click(await screen.findByRole("option", { name: "Yes" }));
    await submit(user);
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ experienceMonths: 30, currentCtcPaise: 45000050, expectedCtcPaise: 55000000, noticePeriodDays: 45, currentLocation: "Pune", ownsTwoWheeler: true });
  });

  it("sends no for the two-wheeler and goes back to unknown", async () => {
    const user = userEvent.setup();
    show();
    await fill(user);
    await user.click(screen.getByRole("combobox", { name: /Owns a two-wheeler/ }));
    await user.click(await screen.findByRole("option", { name: "No" }));
    await submit(user);
    expect(create.mutate.mock.calls[0][0].ownsTwoWheeler).toBe(false);
  });

  it("refuses bad experience and CTC text with a sentence by each field", async () => {
    const user = userEvent.setup();
    show();
    await fill(user);
    await user.type(screen.getByLabelText("Years"), "50");
    await user.type(screen.getByLabelText("Months"), "11");
    await user.type(screen.getByLabelText(/^Current CTC/), "abc");
    await user.type(screen.getByLabelText(/^Expected CTC/), "1.234");
    await submit(user);
    expect(screen.getByText("Enter whole years and months, up to 50 years.")).toBeTruthy();
    expect(screen.getAllByText("Enter the amount in rupees, like 450000 or 450000.50.")).toHaveLength(2);
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's refusal and a busy label", () => {
    create.error = new ApiError(400, ["Phone is not valid."]);
    create.isPending = true;
    show();
    expect(screen.getAllByText("Phone is not valid.").length).toBeGreaterThan(0);
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes from Cancel", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("CandidateFormSheet duplicate check", () => {
  const blur = async (user: ReturnType<typeof userEvent.setup>, label: RegExp, text: string) => {
    await user.type(screen.getByLabelText(label), text);
    await user.tab();
  };

  it("does not ask for an empty or half-typed phone", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByLabelText(/^Mobile number/));
    await user.tab();
    await blur(user, /^Mobile number/, "98765");
    expect(check.mutate).not.toHaveBeenCalled();
  });

  it("warns by name and code when a candidate already has the phone", async () => {
    const user = userEvent.setup();
    show();
    await blur(user, /^Mobile number/, "98765 43210");
    const [arg, opts] = check.mutate.mock.calls[0];
    expect(arg).toEqual({ phone: "98765 43210" });
    act(() => opts.onSuccess({ phoneTaken: true, emailTaken: false, matches: [{ id: "x", code: 5, name: "Deepa Other", phone: "9876543210", email: null, archivedAt: null }] }));
    expect(await screen.findByText(/Deepa Other \(.*\) already has this phone number\./)).toBeTruthy();
  });

  it("says when the match is archived", async () => {
    const user = userEvent.setup();
    show();
    await blur(user, /^Mobile number/, "9876543210");
    act(() => check.mutate.mock.calls[0][1].onSuccess({ phoneTaken: true, emailTaken: false, matches: [{ id: "x", code: 5, name: "Deepa Old", phone: "9876543210", email: null, archivedAt: "2026-01-01T00:00:00.000Z" }] }));
    expect(await screen.findByText(/and is archived\./)).toBeTruthy();
  });

  it("says only that another recruiter has it when the match is not visible", async () => {
    const user = userEvent.setup();
    show();
    await blur(user, /^Mobile number/, "9876543210");
    act(() => check.mutate.mock.calls[0][1].onSuccess({ phoneTaken: true, emailTaken: false, matches: [] }));
    expect(await screen.findByText("Another recruiter already has a candidate with this phone number.")).toBeTruthy();
  });

  it("warns about a taken email and clears the warning when the field changes", async () => {
    const user = userEvent.setup();
    show();
    await blur(user, /^Email/, " Deepa@Example.com ");
    expect(check.mutate.mock.calls[0][0]).toEqual({ email: "Deepa@Example.com" });
    act(() => check.mutate.mock.calls[0][1].onSuccess({ phoneTaken: false, emailTaken: true, matches: [{ id: "x", code: 7, name: "Deepa Mail", phone: null, email: "deepa@example.com", archivedAt: null }] }));
    expect(await screen.findByText(/Deepa Mail .* already has this email\./)).toBeTruthy();
    await user.type(screen.getByLabelText(/^Email/), "x");
    await waitFor(() => expect(screen.queryByText(/already has this email/)).toBeNull());
  });

  it("shows no warning when nothing is taken, or the check fails", async () => {
    const user = userEvent.setup();
    show();
    await blur(user, /^Mobile number/, "9876543210");
    act(() => check.mutate.mock.calls[0][1].onSuccess({ phoneTaken: false, emailTaken: false, matches: [] }));
    act(() => check.mutate.mock.calls[0][1].onError(new Error("offline")));
    expect(screen.queryByText(/already has/)).toBeNull();
  });

  it("an edited candidate is never warned about themselves", async () => {
    const user = userEvent.setup();
    show(candidate());
    await user.click(screen.getByLabelText(/^Mobile number/));
    await user.tab();
    act(() => check.mutate.mock.calls[0][1].onSuccess({ phoneTaken: true, emailTaken: false, matches: [{ id: "c1", code: 12, name: "Deepa Candidate", phone: "9876543210", email: null, archivedAt: null }] }));
    expect(screen.queryByText(/already has/)).toBeNull();
  });
});

describe("CandidateFormSheet edit", () => {
  it("starts from the saved values", () => {
    show(candidate());
    expect(screen.getByText("Edit candidate")).toBeTruthy();
    expect((screen.getByLabelText(/^Full name/) as HTMLInputElement).value).toBe("Deepa Candidate");
    expect((screen.getByLabelText("Years") as HTMLInputElement).value).toBe("2");
    expect((screen.getByLabelText("Months") as HTMLInputElement).value).toBe("6");
    expect((screen.getByLabelText(/^Current CTC/) as HTMLInputElement).value).toBe("450000");
    expect((screen.getByLabelText(/^Expected CTC/) as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("combobox", { name: /Owns a two-wheeler/ }).textContent).toBe("Yes");
    expect(screen.getByText("Resume")).toBeTruthy();
  });

  it("an unknown two-wheeler shows Not known and a stored no shows No", () => {
    const view = show(candidate({ ownsTwoWheeler: null }));
    expect(screen.getByRole("combobox", { name: /Owns a two-wheeler/ }).textContent).toBe("Not known");
    view.unmount();
    show(candidate({ ownsTwoWheeler: false }));
    expect(screen.getByRole("combobox", { name: /Owns a two-wheeler/ }).textContent).toBe("No");
  });

  it("saves through update and reports it updated", async () => {
    const user = userEvent.setup();
    show(candidate({ resume: { fileName: "cv.pdf" } }));
    expect(screen.getByLabelText("Replace resume")).toBeTruthy();
    await user.clear(screen.getByLabelText(/^Current location/));
    await user.type(screen.getByLabelText(/^Current location/), "Nashik");
    await submit(user, "Save changes");
    const [arg, opts] = update.mutate.mock.calls[0];
    expect(arg.id).toBe("c1");
    expect(arg.body).toMatchObject({ currentLocation: "Nashik", experienceMonths: 30, currentCtcPaise: 45000000 });
    expect(arg.body).not.toHaveProperty("vendorRemark");
    await act(async () => opts.onSuccess({ name: "Deepa Candidate", id: "c1" }));
    expect(toast.success).toHaveBeenCalledWith("Deepa Candidate updated.");
  });

  it("a vendor's candidate has a remark for the vendor that is sent with the save", async () => {
    const user = userEvent.setup();
    show(candidate({ vendor: { id: "v1", name: "Deepa Staffing" }, vendorRemark: "Round 1 Monday" }));
    const remark = screen.getByLabelText("Remark for Deepa Staffing") as HTMLTextAreaElement;
    expect(remark.value).toBe("Round 1 Monday");
    await user.clear(remark);
    await submit(user, "Save changes");
    expect(update.mutate.mock.calls[0][0].body.vendorRemark).toBeNull();
  });
});

describe("CandidateFormSheet resume", () => {
  const pdf = () => new File(["x"], "cv.pdf", { type: "application/pdf" });

  it("uploads the resume after the record is saved and passes the uploaded file on", async () => {
    const user = userEvent.setup();
    upload.mutateAsync = vi.fn().mockResolvedValue({ fileName: "cv.pdf" });
    show();
    await fill(user);
    await user.upload(screen.getByLabelText(/^Resume/), pdf());
    await submit(user);
    await act(async () => create.mutate.mock.calls[0][1].onSuccess({ name: "Deepa New", id: "n1" }));
    expect(upload.mutateAsync).toHaveBeenCalledWith({ id: "n1", file: expect.any(File) });
    expect(toast.success).toHaveBeenCalledWith("Deepa New added.");
    expect(onSaved).toHaveBeenCalledWith({ name: "Deepa New", id: "n1", resume: { fileName: "cv.pdf" } });
  });

  it("keeps the candidate when the upload fails and says so", async () => {
    const user = userEvent.setup();
    upload.mutateAsync = vi.fn().mockRejectedValue(new ApiError(413, ["File too large."]));
    show();
    await fill(user);
    await user.upload(screen.getByLabelText(/^Resume/), pdf());
    await submit(user);
    await act(async () => create.mutate.mock.calls[0][1].onSuccess({ name: "Deepa New", id: "n1" }));
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Deepa New added, but the resume was not uploaded: File too large."));
    expect(onSaved).toHaveBeenCalledWith({ name: "Deepa New", id: "n1" });
  });

  it("refuses a file of the wrong type and blocks the save", async () => {
    const user = userEvent.setup({ applyAccept: false });
    show();
    await fill(user);
    await user.upload(screen.getByLabelText(/^Resume/), new File(["x"], "virus.exe", { type: "application/x-msdownload" }));
    expect(screen.getByLabelText(/^Resume/).getAttribute("aria-invalid")).toBe("true");
    await submit(user);
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("clears the file error when the file is removed", async () => {
    const user = userEvent.setup({ applyAccept: false });
    show();
    await user.upload(screen.getByLabelText(/^Resume/), new File(["x"], "virus.exe", { type: "application/x-msdownload" }));
    expect(screen.getByLabelText(/^Resume/).getAttribute("aria-invalid")).toBe("true");
    await user.upload(screen.getByLabelText(/^Resume/), pdf());
    expect(screen.getByLabelText(/^Resume/).getAttribute("aria-invalid")).toBeNull();
  });
});

describe("CandidateFormSheet custom fields", () => {
  const live = [
    { id: "f1", label: "Notice reason", type: "TEXT", hint: null, requiredAtSubmission: false, options: [] },
    { id: "f2", label: "Years in sales", type: "NUMBER", hint: null, requiredAtSubmission: true, options: [] },
  ];

  it("sends every live field, empty ones as null, and a typed number as a number", async () => {
    const user = userEvent.setup();
    fieldsHook.useCandidateFields.mockReturnValue({ data: { items: live } });
    show();
    await fill(user);
    await user.type(screen.getByLabelText(/Years in sales/), "4");
    await submit(user);
    expect(create.mutate.mock.calls[0][0].customFields).toEqual({ f1: null, f2: 4 });
  });

  it("shows a stored value and refuses a non-number, then clears the sentence on typing", async () => {
    const user = userEvent.setup();
    fieldsHook.useCandidateFields.mockReturnValue({ data: { items: live } });
    show(candidate({ customFields: { f1: "Relocating", f2: 3 } }));
    expect((screen.getByLabelText(/Notice reason/) as HTMLInputElement).value).toBe("Relocating");
    const years = screen.getByLabelText(/Years in sales/);
    await user.clear(years);
    await user.type(years, "x");
    await submit(user, "Save changes");
    expect(update.mutate).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a number for Years in sales.")).toBeTruthy();
    await user.clear(years);
    await user.type(years, "5");
    expect(screen.queryByText("Enter a number for Years in sales.")).toBeNull();
  });

  it("works while the field list is still loading", async () => {
    const user = userEvent.setup();
    fieldsHook.useCandidateFields.mockReturnValue({ data: undefined });
    show();
    await fill(user);
    await submit(user);
    expect(create.mutate.mock.calls[0][0]).not.toHaveProperty("customFields");
  });
});
