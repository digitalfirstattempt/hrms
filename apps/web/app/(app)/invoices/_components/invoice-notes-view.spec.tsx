// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InvoiceNotesView } from "./invoice-notes-view";

const mocks = vi.hoisted(() => ({ notes: [] as unknown[], lines: undefined as unknown, linesError: null as unknown, linesAsked: [] as unknown[][], raise: vi.fn() }));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/invoices/notes", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "ACCOUNTS" }) }));
vi.mock("@/components/patterns/page-header", () => ({ PageHeader: () => null }));
vi.mock("./queries", () => ({
  useInvoiceNotes: () => ({ data: { items: mocks.notes, total: mocks.notes.length, page: 1, pageSize: 20, creditCount: 0, creditPaise: 0, debitCount: 0, debitPaise: 0, debitUnpaidCount: 0, debitUnpaidPaise: 0, heldCreditPaise: 0 }, isPending: false, error: null, isFetching: false }),
  useInvoices: () => ({ data: { items: [{ id: "i1", number: "FA/26-27/0001", client: { name: "Deepa Textiles" }, outstandingPaise: 2_360_000, exemptPaise: 0 }] }, isPending: false }),
  useRaiseInvoiceNote: () => ({ mutate: mocks.raise, isPending: false, error: null }),
  useSetDebitNotePaid: () => ({ mutate: vi.fn(), isPending: false }),
  useReplacementLines: (...args: unknown[]) => {
    mocks.linesAsked.push(args);
    return { data: args[1] ? mocks.lines : undefined, error: mocks.linesError };
  },
}));

const line = (id: string, candidateName: string) => ({ id, candidateName, requirementTitle: "Telecaller", feePaise: 1_000_000 });
const note = (id: string, candidateName: string | null) => ({
  id, number: `CN/26-27/${id}`, kind: "CREDIT", reason: "REPLACEMENT", clientName: "Deepa Textiles", invoiceNumber: "FA/26-27/0001", outstandingPaise: 0, totalPaise: 1_180_000,
  subtotalPaise: 1_000_000, excessPaise: 0, excessMode: null, description: "Left early", createdBy: { id: "me", name: "Deepa" }, noteDate: "2026-12-01", createdAt: "2026-12-01T05:00:00.000Z",
  paidAt: null, paidBy: null, carriedOn: null, candidateName,
});

beforeEach(() => {
  installDomPolyfills();
  mocks.notes = [];
  mocks.lines = { items: [] };
  mocks.linesError = null;
  mocks.linesAsked = [];
  mocks.raise.mockReset();
});
afterEach(cleanup);

const submit = () => screen.getByRole<HTMLButtonElement>("button", { name: "Raise note" });

/** Opens the form, picks the invoice and the Replacement reason, and fills the rest. */
async function replacementForm() {
  const user = userEvent.setup();
  render(<InvoiceNotesView />);
  await user.click(screen.getByRole("button", { name: "Raise note" }));
  await user.type(screen.getByLabelText(/^Invoice/), "Dee");
  await user.click(screen.getByRole("button", { name: /Deepa Textiles/ }));
  await user.click(screen.getByRole("combobox", { name: /Reason/ }));
  await user.click(await screen.findByRole("option", { name: "Replacement" }));
  await user.type(screen.getByLabelText(/Amount before tax/), "10000");
  await user.type(screen.getByLabelText(/What it corrects/), "Left early");
  return user;
}

describe("InvoiceNotesView: the candidate of a replacement credit note (T-2524)", () => {
  it("shows the candidate on the notes that name one", () => {
    mocks.notes = [note("1", "Deepa Rao"), note("2", null)];
    render(<InvoiceNotesView />);
    expect(screen.getAllByText(/^For /).map((el) => el.textContent)).toEqual(["For Deepa Rao"]);
  });

  it("asks for the candidate when several are possible, and sends the chosen line", async () => {
    mocks.lines = { items: [line("l1", "Deepa Rao"), line("l2", "Deepa Nair")] };
    const user = await replacementForm();
    expect(submit().disabled).toBe(true);
    await user.click(screen.getByRole("combobox", { name: /Candidate/ }));
    await user.click(await screen.findByRole("option", { name: /Deepa Nair/ }));
    expect(submit().disabled).toBe(false);
    await user.click(submit());
    expect(mocks.raise.mock.calls[0]![0]).toMatchObject({ invoiceId: "i1", reason: "REPLACEMENT", invoiceLineId: "l2", amountPaise: 1_000_000 });
  });

  it("names the only possible candidate without asking", async () => {
    mocks.lines = { items: [line("l1", "Deepa Rao")] };
    const user = await replacementForm();
    expect(screen.getByText("For Deepa Rao, billed ₹10,000 before tax.")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: /Candidate/ })).toBeNull();
    await user.click(submit());
    expect(mocks.raise.mock.calls[0]![0]).toMatchObject({ invoiceLineId: "l1" });
  });

  it("raises without a candidate when nobody dropped, and says so", async () => {
    const user = await replacementForm();
    expect(screen.getByText(/Nobody on this invoice has dropped/)).toBeTruthy();
    await user.click(submit());
    expect(mocks.raise.mock.calls[0]![0].invoiceLineId).toBeUndefined();
  });

  it("waits for the candidates, and shows why they did not load", async () => {
    mocks.lines = undefined;
    mocks.linesError = new Error("x");
    await replacementForm();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(submit().disabled).toBe(true);
  });

  it("reads the candidates only for a replacement credit, and drops the choice with the reason", async () => {
    mocks.lines = { items: [line("l1", "Deepa Rao")] };
    const user = await replacementForm();
    expect(mocks.linesAsked[0]).toEqual(["", false]);
    expect(mocks.linesAsked.at(-1)).toEqual(["i1", true]);
    await user.click(screen.getByRole("combobox", { name: /Reason/ }));
    await user.click(await screen.findByRole("option", { name: "Correction" }));
    expect(mocks.linesAsked.at(-1)).toEqual(["i1", false]);
    await user.click(submit());
    expect(mocks.raise.mock.calls[0]![0].invoiceLineId).toBeUndefined();
  });
});
