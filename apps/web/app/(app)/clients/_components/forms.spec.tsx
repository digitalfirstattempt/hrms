// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AgreementForm } from "./agreement-form";
import { AgreementRenewalActions } from "./agreement-renewal-actions";
import { CommercialForm } from "./commercial-form";
import { MarkRenewalDialog } from "./mark-renewal-dialog";
import { RenewAgreementDialog } from "./renew-agreement-dialog";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });
const q = vi.hoisted(() => ({
  useCreateAgreement: vi.fn(),
  useUpdateAgreement: vi.fn(),
  useSetCommercial: vi.fn(),
  useRequestRevision: vi.fn(),
  useMarkRenewal: vi.fn(),
  useRenewAgreement: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./agreement-queries", () => ({ useCreateAgreement: q.useCreateAgreement, useUpdateAgreement: q.useUpdateAgreement }));
vi.mock("./commercial-queries", () => ({ useSetCommercial: q.useSetCommercial, useRequestRevision: q.useRequestRevision }));
vi.mock("./renewal-queries", () => ({ useMarkRenewal: q.useMarkRenewal, useRenewAgreement: q.useRenewAgreement }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-11-13" }));

/** user-event sets `files` on the input element only, so jsdom's FormData never sees a chosen file; read the form's fields directly. */
class ElementFormData {
  private readonly form: HTMLFormElement;
  constructor(form: HTMLFormElement) {
    this.form = form;
  }
  get(name: string) {
    const field = this.form.elements.namedItem(name);
    if (field instanceof HTMLInputElement) {
      if (field.type === "file") return field.files?.[0] ?? null;
      if (field.type === "checkbox") return field.checked ? "on" : null;
      return field.value;
    }
    if (field instanceof HTMLTextAreaElement) return field.value;
    return null;
  }
}

let m: Record<string, Mutation>;
const onDone = vi.fn();
const onClose = vi.fn();

beforeEach(() => {
  vi.stubGlobal("FormData", ElementFormData);
  installDomPolyfills();
  vi.clearAllMocks();
  m = { create: mut(), update: mut(), set: mut(), revise: mut(), mark: mut(), renew: mut() };
  q.useCreateAgreement.mockReturnValue(m.create);
  q.useUpdateAgreement.mockReturnValue(m.update);
  q.useSetCommercial.mockReturnValue(m.set);
  q.useRequestRevision.mockReturnValue(m.revise);
  q.useMarkRenewal.mockReturnValue(m.mark);
  q.useRenewAgreement.mockReturnValue(m.renew);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const agreement = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  title: "MSA 2026",
  kind: "ADDENDUM",
  status: "ACTIVE",
  effectiveOn: "2026-04-01",
  expiresOn: "2027-03-31",
  committedHeadcount: 25,
  renewalStatus: null,
  expiry: { state: "EXPIRING" },
  ...over,
});

describe("AgreementForm", () => {
  it("adds an agreement with defaults MSA and Draft, and null for empty optional fields", async () => {
    const user = userEvent.setup();
    render(<AgreementForm clientId="c1" agreement={null} onDone={onDone} />);
    await user.type(screen.getByLabelText(/^Title/), "  Master agreement ");
    fireEvent.change(screen.getByLabelText(/^Effective from/), { target: { value: "2026-04-01" } });
    await user.click(screen.getByRole("button", { name: "Add agreement" }));
    expect(m.create.mutate).toHaveBeenCalledWith(
      { kind: "MSA", status: "DRAFT", title: "Master agreement", effectiveOn: "2026-04-01", expiresOn: null, committedHeadcount: null },
      expect.any(Object),
    );
    (m.create.mutate.mock.calls[0]![1] as { onSuccess: (a: unknown) => void }).onSuccess({ title: "Master agreement" });
    expect(toast.success).toHaveBeenCalledWith("Master agreement added.");
    expect(onDone).toHaveBeenCalled();
  });

  it("sends the chosen kind, status, expiry and headcount", async () => {
    const user = userEvent.setup();
    render(<AgreementForm clientId="c1" agreement={null} onDone={onDone} />);
    await user.click(screen.getByRole("combobox", { name: /^Kind/ }));
    await user.click(screen.getByRole("option", { name: "Addendum" }));
    await user.click(screen.getByRole("combobox", { name: /^Status/ }));
    await user.click(screen.getByRole("option", { name: "Active" }));
    await user.type(screen.getByLabelText(/^Title/), "SLA");
    fireEvent.change(screen.getByLabelText(/^Effective from/), { target: { value: "2026-04-01" } });
    fireEvent.change(screen.getByLabelText("Expires on"), { target: { value: "2027-03-31" } });
    await user.type(screen.getByLabelText("Committed headcount"), "25");
    await user.click(screen.getByRole("button", { name: "Add agreement" }));
    expect(m.create.mutate.mock.calls[0]![0]).toEqual({ kind: "ADDENDUM", status: "ACTIVE", title: "SLA", effectiveOn: "2026-04-01", expiresOn: "2027-03-31", committedHeadcount: 25 });
  });

  it("edits an agreement by id from its values", async () => {
    const user = userEvent.setup();
    render(<AgreementForm clientId="c1" agreement={agreement() as never} onDone={onDone} />);
    expect(screen.getByRole("form", { name: "Edit MSA 2026" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save agreement" }));
    expect(m.update.mutate).toHaveBeenCalledWith(
      { id: "a1", body: { kind: "ADDENDUM", status: "ACTIVE", title: "MSA 2026", effectiveOn: "2026-04-01", expiresOn: "2027-03-31", committedHeadcount: 25 } },
      expect.any(Object),
    );
    (m.update.mutate.mock.calls[0]![1] as { onSuccess: (a: unknown) => void }).onSuccess({ title: "MSA 2026" });
    expect(toast.success).toHaveBeenCalledWith("MSA 2026 updated.");
  });

  it("edits an agreement with no expiry or headcount", () => {
    render(<AgreementForm clientId="c1" agreement={agreement({ expiresOn: null, committedHeadcount: null }) as never} onDone={onDone} />);
    expect((screen.getByLabelText("Committed headcount") as HTMLInputElement).value).toBe("");
  });

  it("shows API errors and the saving state; Cancel closes", async () => {
    m.create.error = new ApiError(409, ["An agreement with that title exists."]);
    m.create.isPending = true;
    render(<AgreementForm clientId="c1" agreement={null} onDone={onDone} />);
    expect(screen.getByText("An agreement with that title exists.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});

describe("CommercialForm", () => {
  const terms = (over: Record<string, unknown> = {}) => ({ model: "FLAT", feePaise: 3500000, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [], ...over }) as never;

  it("edit mode saves the typed terms at once and toasts", async () => {
    const user = userEvent.setup();
    render(<CommercialForm clientId="c1" terms={terms()} mode="edit" onDone={onDone} />);
    expect(screen.getByRole("form", { name: "Edit commercial terms" })).toBeTruthy();
    expect(screen.queryByLabelText(/^Effective from/)).toBeNull();
    await user.clear(screen.getByLabelText(/^Fee per placement/));
    await user.type(screen.getByLabelText(/^Fee per placement/), "40000");
    await user.click(screen.getByRole("button", { name: "Save terms" }));
    expect(m.set.mutate.mock.calls[0]![0]).toMatchObject({ model: "FLAT", feePaise: 4000000 });
    (m.set.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Commercial terms saved.");
    expect(onDone).toHaveBeenCalled();
  });

  it("revise mode needs a day and a reason and sends them with the terms for approval", async () => {
    const user = userEvent.setup();
    render(<CommercialForm clientId="c1" terms={terms()} mode="revise" onDone={onDone} />);
    expect(screen.getByRole("form", { name: "Revise commercial terms" })).toBeTruthy();
    expect((screen.getByLabelText(/^Effective from/) as HTMLInputElement).value).toBe("2026-11-13");
    fireEvent.change(screen.getByLabelText(/^Effective from/), { target: { value: "2027-01-01" } });
    await user.type(screen.getByLabelText(/^Why the rate changes/), "  Annual review ");
    await user.click(screen.getByRole("button", { name: "Send for approval" }));
    expect(m.revise.mutate.mock.calls[0]![0]).toMatchObject({ model: "FLAT", feePaise: 3500000, effectiveFrom: "2027-01-01", reason: "Annual review" });
    (m.revise.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Revision sent for approval.");
  });

  it("stops on a fee that is not a number and says so", async () => {
    const user = userEvent.setup();
    render(<CommercialForm clientId="c1" terms={terms()} mode="edit" onDone={onDone} />);
    await user.clear(screen.getByLabelText(/^Fee per placement/));
    await user.type(screen.getByLabelText(/^Fee per placement/), "abc");
    await user.click(screen.getByRole("button", { name: "Save terms" }));
    expect(screen.getByText("Enter the fee in rupees, for example 35000.")).toBeTruthy();
    expect(m.set.mutate).not.toHaveBeenCalled();
  });

  it("stops on a rule the shared check refuses (a per-head model with no fee)", async () => {
    const user = userEvent.setup();
    render(<CommercialForm clientId="c1" terms={terms({ model: "PER_HEAD", feePaise: null })} mode="edit" onDone={onDone} />);
    await user.click(screen.getByRole("button", { name: "Save terms" }));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(m.set.mutate).not.toHaveBeenCalled();
  });

  it("shows the API error, the saving state; Cancel closes", async () => {
    m.set.error = new ApiError(403, ["Only the Owner can change terms."]);
    m.set.isPending = true;
    render(<CommercialForm clientId="c1" terms={terms()} mode="edit" onDone={onDone} />);
    expect(screen.getByText("Only the Owner can change terms.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});

describe("MarkRenewalDialog", () => {
  it("renders nothing without a target", () => {
    render(<MarkRenewalDialog clientId="c1" target={null} onClose={onClose} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("records Not renewing with a trimmed reason, toasts and closes", async () => {
    const user = userEvent.setup();
    render(<MarkRenewalDialog clientId="c1" target={{ id: "a1", title: "MSA 2026", status: "NOT_RENEWING" }} onClose={onClose} />);
    expect(screen.getByText("Mark MSA 2026 as not renewing")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Reason/), "  Client is leaving ");
    await user.click(screen.getByRole("button", { name: "Mark not renewing" }));
    expect(m.mark.mutate).toHaveBeenCalledWith({ id: "a1", status: "NOT_RENEWING", note: "Client is leaving" }, expect.any(Object));
    (m.mark.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("MSA 2026 marked not renewing.");
    expect(onClose).toHaveBeenCalled();
  });

  it("records Lapsed, shows the API error and the saving state; Cancel closes", async () => {
    m.mark.error = new ApiError(409, ["It has not expired yet."]);
    m.mark.isPending = true;
    render(<MarkRenewalDialog clientId="c1" target={{ id: "a1", title: "MSA 2026", status: "LAPSED" }} onClose={onClose} />);
    expect(screen.getByText("It has not expired yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("RenewAgreementDialog", () => {
  const target = { id: "a1", title: "MSA 2026", effectiveOn: "2026-04-01", expiresOn: "2027-03-31" };
  const pdf = (name = "msa.pdf", content = "pdf") => new window.File([content], name, { type: "application/pdf" });

  it("renders nothing without a target; says when there is no end date", () => {
    const closed = render(<RenewAgreementDialog clientId="c1" agreement={null} onClose={onClose} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    closed.unmount();
    render(<RenewAgreementDialog clientId="c1" agreement={{ ...target, expiresOn: null }} onClose={onClose} />);
    expect(screen.getByText(/It has no end date now\./)).toBeTruthy();
  });

  it("asks for a file, refuses a non-PDF, and then renews with the typed dates", async () => {
    const user = userEvent.setup();
    render(<RenewAgreementDialog clientId="c1" agreement={target} onClose={onClose} />);
    expect(screen.getByText(/It now ends on 31 Mar 2027\./)).toBeTruthy();
    // Native validation would stop a real submit without a file, and jsdom never sees the file user-event picks, so submit the form directly.
    fireEvent.submit(screen.getByRole("form", { name: "Renew MSA 2026" }));
    expect(screen.getByText("Choose the renewed agreement PDF.")).toBeTruthy();
    expect(m.renew.mutate).not.toHaveBeenCalled();
    await userEvent.setup({ applyAccept: false }).upload(screen.getByLabelText(/^Renewed agreement/), pdf("scan.docx"));
    fireEvent.submit(screen.getByRole("form", { name: "Renew MSA 2026" }));
    expect(screen.getByText("The agreement must be a PDF file.")).toBeTruthy();
    expect(m.renew.mutate).not.toHaveBeenCalled();
    const file = pdf();
    await user.upload(screen.getByLabelText(/^Renewed agreement/), file);
    fireEvent.change(screen.getByLabelText(/^New expiry date/), { target: { value: "2028-03-31" } });
    fireEvent.change(screen.getByLabelText("New effective date"), { target: { value: "2027-04-01" } });
    await user.type(screen.getByLabelText("Note"), " Signed by Deepa ");
    await user.click(screen.getByRole("checkbox", { name: /Also move the client's contract end date/ }));
    fireEvent.submit(screen.getByRole("form", { name: "Renew MSA 2026" }));
    expect(m.renew.mutate).toHaveBeenCalledWith(
      { id: "a1", file, expiresOn: "2028-03-31", effectiveOn: "2027-04-01", note: "Signed by Deepa", alsoMoveClientContractEnd: true },
      expect.any(Object),
    );
    (m.renew.mutate.mock.calls[0]![1] as { onSuccess: (a: unknown) => void }).onSuccess({ title: "MSA 2026", expiresOn: "2028-03-31" });
    expect(toast.success).toHaveBeenCalledWith("MSA 2026 renewed to 31 Mar 2028.");
    expect(onClose).toHaveBeenCalled();
  });

  it("sends nulls for the optional dates and note and false for the checkbox", async () => {
    const user = userEvent.setup();
    render(<RenewAgreementDialog clientId="c1" agreement={target} onClose={onClose} />);
    await user.upload(screen.getByLabelText(/^Renewed agreement/), pdf());
    fireEvent.change(screen.getByLabelText(/^New expiry date/), { target: { value: "2028-03-31" } });
    fireEvent.submit(screen.getByRole("form", { name: "Renew MSA 2026" }));
    expect(m.renew.mutate.mock.calls[0]![0]).toMatchObject({ effectiveOn: null, note: null, alsoMoveClientContractEnd: false });
  });

  it("shows the API error and the renewing state; Cancel closes", async () => {
    m.renew.error = new ApiError(400, ["The new expiry must be later than the current one."]);
    m.renew.isPending = true;
    render(<RenewAgreementDialog clientId="c1" agreement={target} onClose={onClose} />);
    expect(screen.getByText("The new expiry must be later than the current one.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Renewing…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("AgreementRenewalActions", () => {
  it("offers nothing for a terminated agreement", () => {
    const view = render(<AgreementRenewalActions clientId="c1" agreement={agreement({ status: "TERMINATED" }) as never} />);
    expect(view.container.textContent).toBe("");
  });

  it("offers Renew and Not renewing while expiring, opening each dialog", async () => {
    const user = userEvent.setup();
    render(<AgreementRenewalActions clientId="c1" agreement={agreement() as never} />);
    expect(screen.queryByRole("button", { name: "Mark lapsed" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Renew/ }));
    expect(screen.getByText("Renew MSA 2026")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: /Not renewing/ }));
    expect(screen.getByText("Mark MSA 2026 as not renewing")).toBeTruthy();
  });

  it("offers Mark lapsed once expired, and hides the choices already made", async () => {
    const user = userEvent.setup();
    const expired = render(<AgreementRenewalActions clientId="c1" agreement={agreement({ expiry: { state: "EXPIRED" } }) as never} />);
    await user.click(screen.getByRole("button", { name: "Mark lapsed" }));
    expect(screen.getByText("Mark MSA 2026 as lapsed")).toBeTruthy();
    expired.unmount();
    render(<AgreementRenewalActions clientId="c1" agreement={agreement({ expiry: { state: "EXPIRED" }, renewalStatus: "LAPSED" }) as never} />);
    expect(screen.queryByRole("button", { name: "Mark lapsed" })).toBeNull();
    cleanup();
    render(<AgreementRenewalActions clientId="c1" agreement={agreement({ renewalStatus: "NOT_RENEWING" }) as never} />);
    expect(screen.queryByRole("button", { name: /Not renewing/ })).toBeNull();
  });
});
