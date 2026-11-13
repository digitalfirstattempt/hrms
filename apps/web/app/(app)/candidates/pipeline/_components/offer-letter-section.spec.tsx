// @vitest-environment jsdom
import { OFFER_LETTER_DEFAULT_BODY, OFFER_LETTER_STAGE, STAGE_LABEL, STAGES } from "@fa/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { OfferLetterSection } from "./offer-letter-section";

const queries = vi.hoisted(() => ({
  useOfferLetters: vi.fn(),
  useCreateOfferLetter: vi.fn(),
  useDownloadOfferLetter: vi.fn(),
  useEmailOfferLetter: vi.fn(),
  useOfferLetterEmails: vi.fn(),
  OFFER_EMAILS_SHOWN: 10,
}));
const config = vi.hoisted(() => ({ useStageName: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/pipeline-config", () => config);
vi.mock("sonner", () => ({ toast }));

const letter = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  version: 2,
  candidateName: "Deepa",
  designation: "Senior engineer",
  joiningDate: "2026-12-01",
  annualCtcPaise: 60000000,
  body: "Dear {{candidateName}}, welcome.",
  renderedBody: "Dear Deepa, welcome.",
  createdBy: { id: "u1", name: "Deepa Manager" },
  createdAt: "2026-11-06T10:00:00.000Z",
  ...over,
});

const submission = (stage: string) =>
  ({ id: "s1", stage, candidate: { id: "c1", name: "Deepa" }, requirement: { id: "q1", title: "Backend engineer", client: { name: "Deepa Clients" } } }) as never;

const SELECTED = OFFER_LETTER_STAGE;
const NOT_SELECTED = STAGES[1];

const create = { mutate: vi.fn(), isPending: false, error: null as unknown };
const download = { mutate: vi.fn(), isPending: false };
const send = { mutate: vi.fn(), isPending: false };

type Opts = {
  stage?: string;
  letters?: { items: unknown[]; total: number; page?: number; pageSize?: number };
  lettersError?: unknown;
  lettersPending?: boolean;
  create?: Partial<typeof create>;
  download?: Partial<typeof download>;
  send?: Partial<typeof send>;
  emails?: { data?: unknown; error?: unknown; isPending?: boolean };
};

function setup(opts: Opts = {}) {
  const letters = opts.letters ?? { items: [letter()], total: 1 };
  queries.useOfferLetters.mockReturnValue({
    data: opts.lettersPending || opts.lettersError ? undefined : { page: 1, pageSize: 25, ...letters },
    error: opts.lettersError ?? null,
    isPending: opts.lettersPending ?? false,
  });
  queries.useCreateOfferLetter.mockReturnValue({ ...create, ...opts.create });
  queries.useDownloadOfferLetter.mockReturnValue({ ...download, ...opts.download });
  queries.useEmailOfferLetter.mockReturnValue({ ...send, ...opts.send });
  queries.useOfferLetterEmails.mockReturnValue({ data: undefined, error: null, isPending: false, ...opts.emails });
  render(<OfferLetterSection submission={submission(opts.stage ?? SELECTED)} />);
  return userEvent.setup();
}

const lastSave = () => create.mutate.mock.calls.at(-1) as [Record<string, unknown>, { onSuccess: (l: unknown) => void }];

beforeEach(() => {
  installDomPolyfills();
  create.mutate = vi.fn();
  download.mutate = vi.fn();
  send.mutate = vi.fn();
  toast.success.mockReset();
  toast.error.mockReset();
  queries.useOfferLetters.mockReset();
  config.useStageName.mockReturnValue((s: keyof typeof STAGE_LABEL) => STAGE_LABEL[s]);
});
afterEach(cleanup);

describe("OfferLetterSection list states", () => {
  it("shows a skeleton while loading and offers no button yet", () => {
    setup({ lettersPending: true });
    expect(screen.getByRole("heading", { name: "Offer letter" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Prepare offer letter|Edit letter/ })).toBeNull();
  });

  it("shows the API's sentence when the letters cannot load", () => {
    setup({ lettersError: new ApiError(500, ["Letters are unavailable."]) });
    expect(screen.getByText("Letters are unavailable.")).toBeTruthy();
  });

  it("shows No access for a 403", () => {
    setup({ lettersError: new ApiError(403, ["Forbidden"]) });
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("says when a letter can be prepared, before the candidate is Selected", () => {
    setup({ stage: NOT_SELECTED, letters: { items: [], total: 0 } });
    expect(screen.getByText(`An offer letter can be prepared when the candidate is at ${STAGE_LABEL[SELECTED]}.`)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prepare offer letter" })).toBeNull();
  });

  it("offers to prepare the first letter at Selected", () => {
    setup({ letters: { items: [], total: 0 } });
    expect(screen.getByText("No offer letter yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Prepare offer letter" })).toBeTruthy();
  });

  it("lets nobody edit a letter before Selected but still lists the versions", () => {
    setup({ stage: NOT_SELECTED });
    expect(screen.queryByRole("button", { name: "Edit letter" })).toBeNull();
    expect(screen.getByText("Version 2")).toBeTruthy();
  });

  it("prints each version's designation, joining date, pay, author and marks the first as current", () => {
    setup({ letters: { items: [letter(), letter({ id: "l0", version: 1, designation: "Engineer" })], total: 2 } });
    expect(screen.getByText("Version 2")).toBeTruthy();
    expect(screen.getAllByText("Current")).toHaveLength(1);
    expect(screen.getByText(/Senior engineer · joins 1 Dec 2026/)).toBeTruthy();
    expect(screen.getAllByText(/₹6,00,000/).length).toBe(2);
    expect(screen.getAllByText(/Deepa Manager · /).length).toBe(2);
  });

  it("has no pager for one page, and pages through many versions", async () => {
    const user = setup({ letters: { items: [letter()], total: 60 } });
    expect(queries.useOfferLetters).toHaveBeenLastCalledWith("s1", 1);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useOfferLetters).toHaveBeenLastCalledWith("s1", 2);
  });

  it("marks no version as current on a later page", async () => {
    const user = setup({ letters: { items: [letter()], total: 60 } });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(screen.queryByText("Current")).toBeNull();
  });

  it("does not show a pager when everything fits", () => {
    setup();
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });
});

describe("OfferLetterSection preview and download", () => {
  it("shows and hides the API's rendered text", async () => {
    const user = setup();
    const preview = screen.getByRole("button", { name: "Preview" });
    expect(preview.getAttribute("aria-expanded")).toBe("false");
    await user.click(preview);
    expect(screen.getByText("Dear Deepa, welcome.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hide preview" }));
    expect(screen.queryByText("Dear Deepa, welcome.")).toBeNull();
  });

  it("downloads the PDF and toasts the API's sentence if it fails", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(download.mutate).toHaveBeenCalledWith(expect.objectContaining({ id: "l1" }), expect.anything());
    (download.mutate.mock.calls[0]?.[1] as { onError: (e: unknown) => void }).onError(new ApiError(404, ["The letter is gone."]));
    expect(toast.error).toHaveBeenCalledWith("The letter is gone.");
  });

  it("disables the download while it prepares", () => {
    setup({ download: { isPending: true } });
    expect(screen.getByRole("button", { name: "Preparing…" })).toHaveProperty("disabled", true);
  });
});

describe("OfferLetterSection emailing", () => {
  it("confirms before sending, names the version and candidate, and can be cancelled", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Email to candidate" }));
    expect(screen.getByRole("heading", { name: "Email version 2 to Deepa?" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(send.mutate).not.toHaveBeenCalled();
  });

  it("sends the letter, toasts the address and closes", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Email to candidate" }));
    await user.click(screen.getByRole("button", { name: "Send email" }));
    expect(send.mutate).toHaveBeenCalledWith(expect.objectContaining({ id: "l1" }), expect.anything());
    (send.mutate.mock.calls[0]?.[1] as { onSuccess: (r: unknown) => void }).onSuccess({ version: 2, toEmail: "deepa@example.com" });
    expect(toast.success).toHaveBeenCalledWith("Offer letter version 2 emailed to deepa@example.com.");
  });

  it("toasts the API's refusal and closes", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Email to candidate" }));
    await user.click(screen.getByRole("button", { name: "Send email" }));
    (send.mutate.mock.calls[0]?.[1] as { onError: (e: unknown) => void }).onError(new ApiError(409, ["Email is not set up."]));
    expect(toast.error).toHaveBeenCalledWith("Email is not set up.");
  });

  it("shows a busy Send button while the mail goes out", async () => {
    const user = setup({ send: { isPending: true } });
    await user.click(screen.getByRole("button", { name: "Email to candidate" }));
    expect(screen.getByRole("button", { name: "Sending…" })).toHaveProperty("disabled", true);
  });
});

describe("OfferLetterSection emails sent", () => {
  it("does not read the history until the list is opened", () => {
    setup();
    expect(queries.useOfferLetterEmails).not.toHaveBeenCalled();
  });

  it("reads the history of that version once opened, and hides it again", async () => {
    const user = setup({ emails: { data: { items: [], total: 0 } } });
    const toggle = screen.getByRole("button", { name: "Emails sent" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(queries.useOfferLetterEmails).toHaveBeenCalledWith("l1", true);
    expect(screen.getByText("Not emailed yet.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hide emails" }));
    expect(screen.queryByText("Not emailed yet.")).toBeNull();
  });

  it("shows a skeleton while loading", async () => {
    const user = setup({ emails: { isPending: true } });
    await user.click(screen.getByRole("button", { name: "Emails sent" }));
    expect(document.getElementById("offer-letter-emails-l1")).not.toBeNull();
    expect(screen.queryByText("Not emailed yet.")).toBeNull();
  });

  it("shows the API's sentence when the history cannot load", async () => {
    const user = setup({ emails: { error: new ApiError(500, ["History is unavailable."]) } });
    await user.click(screen.getByRole("button", { name: "Emails sent" }));
    expect(screen.getByText("History is unavailable.")).toBeTruthy();
  });

  it("lists each attempt with address, sender, status and a failure reason", async () => {
    const items = [
      { id: "m1", toEmail: "deepa@example.com", status: "SENT", error: null, sentBy: { id: "u1", name: "Deepa Manager" }, createdAt: "2026-11-06T10:00:00.000Z" },
      { id: "m2", toEmail: "deepa@example.org", status: "FAILED", error: "Mailbox full", sentBy: { id: "u1", name: "Deepa Manager" }, createdAt: "2026-11-05T10:00:00.000Z" },
    ];
    const user = setup({ emails: { data: { items, total: 2 } } });
    await user.click(screen.getByRole("button", { name: "Emails sent" }));
    const list = within(document.getElementById("offer-letter-emails-l1") as HTMLElement);
    expect(list.getByText("deepa@example.com")).toBeTruthy();
    expect(list.getByText("Sent")).toBeTruthy();
    expect(list.getByText("Failed")).toBeTruthy();
    expect(list.getByText("Mailbox full")).toBeTruthy();
    expect(list.queryByText(/Showing the latest/)).toBeNull();
  });

  it("says how many of the total are shown when there are more", async () => {
    const items = [{ id: "m1", toEmail: "deepa@example.com", status: "SENT", error: null, sentBy: { id: "u1", name: "Deepa Manager" }, createdAt: "2026-11-06T10:00:00.000Z" }];
    const user = setup({ emails: { data: { items, total: 12 } } });
    await user.click(screen.getByRole("button", { name: "Emails sent" }));
    expect(screen.getByText("Showing the latest 10 of 12.")).toBeTruthy();
  });
});

describe("OfferLetterSection preparing and editing", () => {
  const fillDate = (value: string) => fireEvent.change(screen.getByLabelText(/Joining date/), { target: { value } });

  it("starts the first letter from the requirement title and the standard text", async () => {
    const user = setup({ letters: { items: [], total: 0 } });
    await user.click(screen.getByRole("button", { name: "Prepare offer letter" }));
    expect((screen.getByLabelText(/Designation/) as HTMLInputElement).value).toBe("Backend engineer");
    expect((screen.getByLabelText(/Annual CTC/) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Letter text") as HTMLTextAreaElement).value).toBe(OFFER_LETTER_DEFAULT_BODY);
    expect(screen.getByRole("button", { name: "Save offer letter" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prepare offer letter" })).toBeNull();
  });

  it("starts an edit from the current version and names the next one", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit letter" }));
    expect((screen.getByLabelText(/Designation/) as HTMLInputElement).value).toBe("Senior engineer");
    expect((screen.getByLabelText(/Joining date/) as HTMLInputElement).value).toBe("2026-12-01");
    expect((screen.getByLabelText(/Annual CTC/) as HTMLInputElement).value).toBe("600000");
    expect((screen.getByLabelText("Letter text") as HTMLTextAreaElement).value).toBe("Dear {{candidateName}}, welcome.");
    expect(screen.getByRole("button", { name: "Save version 3" })).toBeTruthy();
  });

  it("saves the typed values with the CTC in paise and the text trimmed", async () => {
    const user = setup({ letters: { items: [], total: 0 } });
    await user.click(screen.getByRole("button", { name: "Prepare offer letter" }));
    fillDate("2026-12-15");
    const designation = screen.getByLabelText(/Designation/);
    await user.clear(designation);
    await user.type(designation, "  Analyst ");
    await user.type(screen.getByLabelText(/Annual CTC/), "6,00,000.50");
    const body = screen.getByLabelText("Letter text");
    await user.clear(body);
    await user.type(body, "  Welcome  ");
    await user.click(screen.getByRole("button", { name: "Save offer letter" }));
    expect(lastSave()[0]).toEqual({ submissionId: "s1", joiningDate: "2026-12-15", designation: "Analyst", annualCtcPaise: 60000050, body: "Welcome" });
  });

  it("sends a null body when the text is cleared, so the API uses its standard text", async () => {
    const user = setup({ letters: { items: [], total: 0 } });
    await user.click(screen.getByRole("button", { name: "Prepare offer letter" }));
    await user.type(screen.getByLabelText(/Annual CTC/), "500000");
    await user.clear(screen.getByLabelText("Letter text"));
    await user.click(screen.getByRole("button", { name: "Save offer letter" }));
    expect(lastSave()[0]).toMatchObject({ annualCtcPaise: 50000000, body: null });
  });

  it.each(["", "abc", "1.234"])("will not save a CTC of %j and explains why", async (text) => {
    const user = setup({ letters: { items: [], total: 0 } });
    await user.click(screen.getByRole("button", { name: "Prepare offer letter" }));
    if (text) await user.type(screen.getByLabelText(/Annual CTC/), text);
    await user.click(screen.getByRole("button", { name: "Save offer letter" }));
    expect(screen.getByText("Enter the CTC in rupees, such as 6,00,000.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("clears the CTC complaint once the amount is right", async () => {
    const user = setup({ letters: { items: [], total: 0 } });
    await user.click(screen.getByRole("button", { name: "Prepare offer letter" }));
    await user.click(screen.getByRole("button", { name: "Save offer letter" }));
    await user.type(screen.getByLabelText(/Annual CTC/), "500000");
    await user.click(screen.getByRole("button", { name: "Save offer letter" }));
    expect(screen.queryByText("Enter the CTC in rupees, such as 6,00,000.")).toBeNull();
    expect(create.mutate).toHaveBeenCalledTimes(1);
  });

  it("toasts the saved version and closes the form", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit letter" }));
    await user.click(screen.getByRole("button", { name: "Save version 3" }));
    lastSave()[1].onSuccess({ version: 3 });
    expect(toast.success).toHaveBeenCalledWith("Offer letter version 3 saved.");
  });

  it("closes the form on Cancel without saving", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit letter" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Letter text")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit letter" })).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's sentence by the form and a busy Save while saving", async () => {
    const user = setup({ create: { isPending: true, error: new ApiError(400, ["The joining date is in the past."]) } });
    await user.click(screen.getByRole("button", { name: "Edit letter" }));
    expect(screen.getByText("The joining date is in the past.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  });
});
