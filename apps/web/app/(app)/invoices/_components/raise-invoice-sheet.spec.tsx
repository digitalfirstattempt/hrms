// @vitest-environment jsdom
import { REPLACEMENT_ALREADY_BILLED } from "@fa/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { BillableJoining } from "./queries";
import { RaiseInvoiceSheet } from "./raise-invoice-sheet";

const mocks = vi.hoisted(() => ({ items: [] as unknown[], raise: vi.fn(), reset: vi.fn(), draft: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
vi.mock("./eligibility-panel", () => ({ EligibilityPanel: () => null }));
vi.mock("./queries", () => ({
  useBillableJoinings: () => ({
    data: { items: mocks.items, total: mocks.items.length, page: 1, pageSize: 8, defaultDueDays: 30, gstRatePercent: 18 },
    isPending: false,
    error: null,
  }),
  useRaiseInvoice: () => ({ mutate: mocks.raise, reset: mocks.reset, isPending: false, error: null }),
  useCreateInvoiceDraft: () => ({ mutate: mocks.draft, isPending: false, error: null }),
  useInvoiceEligibility: () => ({ data: { blocked: false, needsOverride: false, canOverride: false, items: [] } }),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.raise.mockReset();
  mocks.reset.mockReset();
  mocks.draft.mockReset();
  mocks.items = [row("1", "Deepa Rao"), row("2", "Deepa Nair", { originalCandidateName: "Deepa K", invoiceNumber: "FA/26-27/0001" })];
});
afterEach(cleanup);

const row = (n: string, name: string, replacementBilling: BillableJoining["replacementBilling"] = null) =>
  ({
    feeModel: "PER_JOINING",
    submissionId: `s${n}`,
    joiningId: `j${n}`,
    joiningDate: "2026-11-02",
    selectedOn: null,
    billableFrom: "2026-11-02",
    candidate: { id: `c${n}`, name },
    requirement: { id: "r", title: "Driver" },
    client: { id: "k", name: "Deepa Logistics", billingDays: null, creditDays: null },
    feePaise: 1_000_000,
    blockedReason: null,
    replacementBilling,
    openReplacementCase: null,
  }) as BillableJoining;

const show = () => render(<RaiseInvoiceSheet open onOpenChange={() => undefined} settingsMissing={false} onRaised={() => undefined} />);
const pick = (name: RegExp) => userEvent.click(screen.getByRole("checkbox", { name }));
const confirmBox = () => screen.queryByRole<HTMLInputElement>("checkbox", { name: /Bill the full fee for the replacement too/ });
const raiseButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Raise invoice" });

describe("RaiseInvoiceSheet: a replacement whose original is billed (T-2506)", () => {
  it("marks the row, never disables it, and asks nothing before it is ticked", () => {
    show();
    expect(screen.getByText("Replacement for Deepa K, already billed on FA/26-27/0001")).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Deepa Nair/ }).disabled).toBe(false);
    expect(confirmBox()).toBeNull();
  });

  it("raises an unmarked candidate as before, with no flag", async () => {
    show();
    await pick(/Deepa Rao/);
    expect(confirmBox()).toBeNull();
    await userEvent.click(raiseButton());
    expect(mocks.raise.mock.calls[0]![0]).toMatchObject({ joiningIds: ["j1"], confirmReplacementBilling: undefined });
  });

  it("blocks Raise until confirmed, names the candidate, and sends the flag", async () => {
    show();
    await pick(/Deepa Nair/);
    expect(screen.getByText("Deepa Nair: Replacement for Deepa K, already billed on FA/26-27/0001.")).toBeTruthy();
    expect(raiseButton().disabled).toBe(true);
    await userEvent.click(confirmBox()!);
    expect(raiseButton().disabled).toBe(false);
    await userEvent.click(raiseButton());
    expect(mocks.raise.mock.calls[0]![0]).toMatchObject({ joiningIds: ["j2"], confirmReplacementBilling: true });
  });

  it("lets a marked candidate be saved as a draft without confirming, and sends no flag", async () => {
    show();
    await pick(/Deepa Nair/);
    await userEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(mocks.draft.mock.calls[0]![0]).not.toHaveProperty("confirmReplacementBilling");
    expect(mocks.raise).not.toHaveBeenCalled();
  });

  it("takes the confirmation back when the selection changes", async () => {
    show();
    await pick(/Deepa Nair/);
    await userEvent.click(confirmBox()!);
    await pick(/Deepa Rao/);
    expect(confirmBox()!.checked).toBe(false);
    expect(raiseButton().disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(confirmBox()).toBeNull();
  });

  it("asks for the confirmation when only the API knows of the replacement, and drops it with the selection", async () => {
    show();
    await pick(/Deepa Rao/);
    await userEvent.click(raiseButton());
    const { onError } = mocks.raise.mock.calls[0]![1] as { onError: (error: unknown) => void };
    act(() => onError(new ApiError(409, ["Someone else."], "OTHER")));
    expect(confirmBox()).toBeNull();
    act(() => onError(new ApiError(409, ["Already billed."], REPLACEMENT_ALREADY_BILLED)));
    expect(raiseButton().disabled).toBe(true);
    await userEvent.click(confirmBox()!);
    await userEvent.click(raiseButton());
    expect(mocks.raise.mock.calls[1]![0]).toMatchObject({ confirmReplacementBilling: true });
    await pick(/Deepa Nair/);
    expect(mocks.reset).toHaveBeenCalled();
    await pick(/Deepa Nair/);
    expect(confirmBox()).toBeNull();
  });
});

describe("RaiseInvoiceSheet: the client has an open replacement case (T-2525)", () => {
  it("warns on the row and raises without a confirmation", async () => {
    mocks.items = [{ ...row("1", "Deepa Rao"), openReplacementCase: { originalCandidateName: "Deepa K", moreCount: 0 } }, row("2", "Deepa Nair")];
    show();
    expect(screen.getAllByText(/has an open replacement case at this client/)).toHaveLength(1);
    await pick(/Deepa Rao/);
    expect(confirmBox()).toBeNull();
    expect(raiseButton().disabled).toBe(false);
    await userEvent.click(raiseButton());
    expect(mocks.raise.mock.calls[0]![0]).toMatchObject({ joiningIds: ["j1"], confirmReplacementBilling: undefined });
  });
});

describe("RaiseInvoiceSheet: Enter and the due date (T-2507)", () => {
  it("raises on Enter in a field, never saves a draft", async () => {
    show();
    await pick(/Deepa Rao/);
    // The browser submits with the form's first submit button on Enter; jsdom does not, so check that button, then submit with it.
    const submitter = raiseButton().form!.querySelector<HTMLButtonElement>("button[type=submit]")!;
    expect(submitter).toBe(raiseButton());
    act(() => submitter.form!.requestSubmit(submitter));
    expect(mocks.draft).not.toHaveBeenCalled();
    expect(mocks.raise).toHaveBeenCalledTimes(1);
  });

  it("still raises on Enter after a draft was saved from the button", async () => {
    show();
    await pick(/Deepa Rao/);
    await userEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(mocks.draft).toHaveBeenCalledTimes(1);
    await userEvent.click(raiseButton());
    expect(mocks.raise).toHaveBeenCalledTimes(1);
  });

  it("says the job's own payment terms come first", async () => {
    show();
    await pick(/Deepa Rao/);
    expect(screen.getByText(/the job's approved payment terms, or 30 days after the invoice date/)).toBeTruthy();
  });
});

describe("RaiseInvoiceSheet: opened for one placement (T-2508)", () => {
  it("ticks a placement billed per selection, which has no joining, by its submission", async () => {
    mocks.items = [row("1", "Deepa Rao"), { ...row("2", "Deepa Nair"), feeModel: "PER_SELECTION", joiningId: null, joiningDate: null, selectedOn: "2026-11-01" }];
    render(<RaiseInvoiceSheet open onOpenChange={() => undefined} settingsMissing={false} onRaised={() => undefined} prefill={{ submissionId: "s2", candidate: "Deepa Nair" }} />);
    expect((await screen.findByRole("checkbox", { name: /Deepa Nair/ })).getAttribute("aria-checked") ?? String((screen.getByRole("checkbox", { name: /Deepa Nair/ }) as HTMLInputElement).checked)).toBe("true");
    await userEvent.click(raiseButton());
    expect(mocks.raise.mock.calls[0]![0]).toMatchObject({ submissionIds: ["s2"] });
  });
});
