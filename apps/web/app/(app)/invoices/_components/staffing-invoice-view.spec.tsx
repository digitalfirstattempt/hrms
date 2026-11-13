// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { StaffingInvoiceView } from "./staffing-invoice-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null; data?: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  queries: { useCreateStaffingInvoiceDraft: vi.fn(), usePreviewStaffingInvoice: vi.fn(), useRaiseStaffingInvoice: vi.fn(), useStaffingSites: vi.fn() },
  session: { useCurrentUser: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => mocks.queries);
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
vi.mock("./staffing-extras-panel", () => ({ StaffingExtrasPanel: ({ clientId, month }: { clientId: string; month: string }) => <p>extras {clientId} {month}</p> }));
vi.mock("@/app/(app)/requirements/_components/queries", () => ({
  PICKER_SIZE: 10,
  useClientOptions: () => ({ data: { items: [{ id: "c1", name: "Deepa Foods", status: "ACTIVE" }] }, isPending: false, error: null }),
}));
vi.mock("@/components/patterns/option-picker", () => ({
  useSettledSearch: () => ({ q: "", typed: "", setTyped: vi.fn() }),
  OptionPicker: ({ selected, onSelect }: { selected: { title: string } | null; onSelect: (o: { id: string; title: string }) => void }) => (
    <div>
      <p>{selected ? `client ${selected.title}` : "no client"}</p>
      <button type="button" onClick={() => onSelect({ id: "c1", title: "Deepa Foods" })}>
        pick client
      </button>
    </div>
  ),
}));
vi.mock("@/lib/session", () => mocks.session);
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, setParams: mocks.setParams }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

let preview: Mutation;
let raise: Mutation;
let draft: Mutation;

const result = (over: Record<string, unknown> = {}) => ({
  client: { name: "Deepa Foods" },
  billingMonth: "2026-10-01",
  invoiceDate: "2026-11-01",
  dueDate: "2026-12-01",
  basis: { model: "PER_HEAD", headcount: 1, excludedHeadcount: 0, grossPaise: 5000000, employerContributionsPaise: 100000, effectiveFrom: null, minimum: null },
  siteBilling: null,
  minimumException: null,
  warning: null,
  existingInvoice: null,
  availableExtras: [],
  availableNotes: [],
  lines: [{ lineKind: "FEE", site: null, title: "Service fee", description: "10 people at the per-head rate", amountPaise: 1000000 }],
  subtotalPaise: 1000000,
  exemptPaise: 0,
  interState: false,
  gstRatePercent: 18,
  cgstPaise: 90000,
  sgstPaise: 90000,
  igstPaise: 0,
  totalPaise: 1180000,
  ...over,
});

function setup(role = "BOSS", sites: unknown = { data: undefined }) {
  preview = mut();
  raise = mut();
  draft = mut();
  mocks.queries.usePreviewStaffingInvoice.mockImplementation(() => preview);
  mocks.queries.useRaiseStaffingInvoice.mockImplementation(() => raise);
  mocks.queries.useCreateStaffingInvoiceDraft.mockImplementation(() => draft);
  mocks.queries.useStaffingSites.mockReturnValue(sites);
  mocks.session.useCurrentUser.mockReturnValue({ id: "me", role });
  return userEvent.setup();
}

const pick = async (user: ReturnType<typeof userEvent.setup>) => {
  render(<StaffingInvoiceView />);
  await user.click(screen.getByRole("button", { name: "pick client" }));
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-13T12:00:00.000Z"));
  mocks.q = new URLSearchParams();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("StaffingInvoiceView access and form", () => {
  it("refuses a role that cannot raise invoices", () => {
    setup("MANAGER");
    render(<StaffingInvoiceView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("defaults to last month, then the month in the URL", () => {
    setup("ACCOUNTS");
    const view = render(<StaffingInvoiceView />);
    expect(screen.getByRole("heading", { name: /October 2026/ })).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("month=2026-08");
    render(<StaffingInvoiceView />);
    expect(screen.getByRole("heading", { name: /August 2026/ })).toBeTruthy();
  });

  it("ignores a month that is not a month", () => {
    mocks.q = new URLSearchParams("month=banana");
    setup();
    render(<StaffingInvoiceView />);
    expect(screen.getByRole("heading", { name: /October 2026/ })).toBeTruthy();
  });

  it("keeps Preview off until a client is chosen, and shows the empty state", async () => {
    const user = setup();
    render(<StaffingInvoiceView />);
    expect((screen.getByRole("button", { name: "Preview invoice" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Nothing previewed yet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "pick client" }));
    expect((screen.getByRole("button", { name: "Preview invoice" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("extras c1 2026-10")).toBeTruthy();
  });

  it("changing the month writes it to the URL and clears a shown preview", async () => {
    const user = setup();
    preview.data = result();
    render(<StaffingInvoiceView />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ month: "2026-09" });
    expect(preview.reset).toHaveBeenCalled();
  });

  it("previews with the client, month, dates and notes", async () => {
    const user = setup();
    await pick(user);
    await user.type(screen.getByLabelText("Invoice date"), "2026-11-02");
    await user.type(screen.getByLabelText("Due date"), "2026-12-02");
    await user.type(screen.getByLabelText("Notes"), "  October payroll  ");
    await user.click(screen.getByRole("button", { name: "Preview invoice" }));
    expect(preview.mutate).toHaveBeenCalledWith({ clientId: "c1", month: "2026-10", invoiceDate: "2026-11-02", dueDate: "2026-12-02", notes: "October payroll", adjustments: [] });
  });

  it("sends empty dates and notes as null", async () => {
    const user = setup();
    await pick(user);
    await user.click(screen.getByRole("button", { name: "Preview invoice" }));
    expect(preview.mutate.mock.calls[0][0]).toMatchObject({ invoiceDate: null, dueDate: null, notes: null });
  });

  it("shows the preview's API error in the form", () => {
    setup();
    preview.error = new ApiError(400, ["Client has no fee terms."]);
    render(<StaffingInvoiceView />);
    expect(screen.getAllByText("Client has no fee terms.").length).toBeGreaterThan(0);
  });
});

describe("StaffingInvoiceView adjustments", () => {
  async function adjust(user: ReturnType<typeof userEvent.setup>) {
    await pick(user);
    await user.click(screen.getByRole("button", { name: "Add adjustment" }));
  }

  it("sends a credit as negative paise and a charge as positive", async () => {
    const user = setup();
    await adjust(user);
    await user.type(screen.getByLabelText("Adjustment description"), " Late fee waiver ");
    await user.type(screen.getByLabelText("Adjustment amount in rupees"), "500");
    await user.click(screen.getByRole("button", { name: "Add adjustment" }));
    const descriptions = screen.getAllByLabelText("Adjustment description");
    await user.type(descriptions[1], "Uniforms");
    await user.type(screen.getAllByLabelText("Adjustment amount in rupees")[1], "250");
    await user.click(screen.getAllByRole("combobox", { name: "Credit or charge" })[1]);
    await user.click(await screen.findByRole("option", { name: "Charge" }));
    await user.click(screen.getByRole("button", { name: "Preview invoice" }));
    expect(preview.mutate.mock.calls[0][0].adjustments).toEqual([
      { description: "Late fee waiver", amountPaise: -50000 },
      { description: "Uniforms", amountPaise: 25000 },
    ]);
  });

  it("refuses an adjustment with no description or amount", async () => {
    const user = setup();
    await adjust(user);
    await user.click(screen.getByRole("button", { name: "Preview invoice" }));
    expect(screen.getByRole("alert").textContent).toBe("Give each adjustment a description and an amount in rupees above zero.");
    expect(preview.mutate).not.toHaveBeenCalled();
  });

  it("removes an adjustment, and stops offering more at the limit", async () => {
    const user = setup();
    await adjust(user);
    await user.click(screen.getByRole("button", { name: "Remove adjustment" }));
    expect(screen.queryByLabelText("Adjustment description")).toBeNull();
    for (let i = 0; i < 50; i += 1) {
      const add = screen.queryByRole("button", { name: "Add adjustment" });
      if (!add) break;
      await user.click(add);
    }
    expect(screen.queryByRole("button", { name: "Add adjustment" })).toBeNull();
  });
});

describe("StaffingInvoiceView sites", () => {
  const sites = (over: Record<string, unknown>) => ({ data: { mode: "PER_SITE", consolidatedInvoice: null, sites: [], ...over } });

  it("a per-site client must choose a site and the preview carries it", async () => {
    const user = setup("BOSS", sites({ sites: [{ site: "Pune", headcount: 3, invoice: null }, { site: "Nashik", headcount: 0, invoice: null }, { site: "Mumbai", headcount: 2, invoice: { number: "INV-0005" } }, { site: "Goa", headcount: 1, invoice: null }] }));
    await pick(user);
    expect((screen.getByRole("button", { name: "Preview invoice" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/one invoice per site/)).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: "Site" }));
    expect(await screen.findByRole("option", { name: /Nashik · nobody to bill/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Mumbai · INV-0005 raised/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Goa · 1 person$/ })).toBeTruthy();
    await user.click(screen.getByRole("option", { name: /Pune · 3 people/ }));
    await user.click(screen.getByRole("button", { name: "Preview invoice" }));
    expect(preview.mutate.mock.calls[0][0]).toMatchObject({ site: "Pune" });
  });

  it("a consolidated client says one invoice covers every site, or names the existing invoice", async () => {
    const user = setup("BOSS", sites({ mode: "CONSOLIDATED" }));
    await pick(user);
    expect(screen.getByText("One invoice covers every site of this client.")).toBeTruthy();
    cleanup();
    setup("BOSS", sites({ mode: "CONSOLIDATED", consolidatedInvoice: { number: "INV-0099" } }));
    await pick(user);
    expect(screen.getByText("INV-0099 already covers every site this month.")).toBeTruthy();
  });
});

describe("StaffingInvoiceView preview", () => {
  it("prints the lines, GST split, people and totals", () => {
    setup();
    preview.data = result({ basis: { model: "COST_PLUS", headcount: 1, excludedHeadcount: 2, grossPaise: 5000000, employerContributionsPaise: 100000, effectiveFrom: "2026-04-01", minimum: { minHeadcount: 10 } } });
    render(<StaffingInvoiceView />);
    const section = screen.getByRole("region", { name: "Invoice preview" });
    expect(within(section).getByText("Deepa Foods")).toBeTruthy();
    expect(within(section).getByText("cost plus")).toBeTruthy();
    expect(within(section).getByText("Service fee")).toBeTruthy();
    expect(within(section).getByText(/CGST 9%/)).toBeTruthy();
    expect(within(section).getByText(/SGST 9%/)).toBeTruthy();
    expect(within(section).getByText(/1 person billed, 2 left out/)).toBeTruthy();
    expect(within(section).getByText(/count as short of the committed head count/)).toBeTruthy();
    expect(within(section).getByText(/Terms in force since 1 Apr 2026/)).toBeTruthy();
  });

  it("shows IGST for an inter-state client and the pure-agent split", () => {
    setup();
    preview.data = result({ interState: true, igstPaise: 180000, exemptPaise: 200000 });
    render(<StaffingInvoiceView />);
    expect(screen.getByText(/IGST 18%/)).toBeTruthy();
    expect(screen.getByText("Pure-agent reimbursement, no GST")).toBeTruthy();
    expect(screen.getByText("Taxable value")).toBeTruthy();
    expect(screen.queryByText(/CGST/)).toBeNull();
  });

  it("shows the site, cost centre, tax statement, minimum exception and warning", () => {
    setup();
    preview.data = result({
      siteBilling: { site: "Pune", costCentre: "CC-7", gstin: "27AAPFU0939F1ZV", taxStatement: "Tax is charged in Maharashtra." },
      minimumException: { kind: "WAIVED", reason: "Client shut in October." },
      warning: "Two people have no timesheet.",
    });
    render(<StaffingInvoiceView />);
    expect(screen.getByText("CC-7")).toBeTruthy();
    expect(screen.getByText("27AAPFU0939F1ZV")).toBeTruthy();
    expect(screen.getByText("Tax is charged in Maharashtra.")).toBeTruthy();
    expect(screen.getByText(/Minimum billing exception/)).toBeTruthy();
    expect(screen.getByText("Two people have no timesheet.")).toBeTruthy();
  });

  it("blocks Raise and Save as draft when the month already has an invoice", () => {
    setup();
    preview.data = result({ existingInvoice: { number: "INV-0050" } });
    render(<StaffingInvoiceView />);
    expect(screen.getByText("INV-0050")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Raise invoice" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Save as draft" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("names the site in the existing invoice warning for a per-site preview", () => {
    setup();
    preview.data = result({ existingInvoice: { number: "INV-0050" }, siteBilling: { site: "Pune", costCentre: null, gstin: "G", taxStatement: null } });
    render(<StaffingInvoiceView />);
    expect(screen.getByText(/This site already has staffing invoice/)).toBeTruthy();
  });

  it("shows the busy labels while previewing, raising and saving", () => {
    setup();
    preview.isPending = true;
    raise.isPending = true;
    draft.isPending = true;
    preview.data = result();
    render(<StaffingInvoiceView />);
    expect(screen.getByRole("button", { name: "Building…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Raising…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
  });
});

describe("StaffingInvoiceView raise and draft", () => {
  it("raises exactly the ticked extras, then shows the raised invoice with a link", async () => {
    const user = setup();
    preview.data = result({ availableExtras: [{ id: "x1", kind: "OVERTIME", description: "Night shift", employeeName: "Deepa", billedPaise: 50000, included: true }, { id: "x2", kind: "OVERTIME", description: "Weekend", employeeName: null, billedPaise: 10000, included: false }] });
    render(<StaffingInvoiceView />);
    await user.click(screen.getByRole("button", { name: "pick client" }));
    preview.data = result({ availableExtras: [{ id: "x1", kind: "OVERTIME", description: "Night shift", employeeName: "Deepa", billedPaise: 50000, included: true }, { id: "x2", kind: "OVERTIME", description: "Weekend", employeeName: null, billedPaise: 10000, included: false }] });
    cleanup();
    await pick(user);
    await user.click(screen.getByRole("button", { name: "Raise invoice" }));
    const [body, opts] = raise.mutate.mock.calls[0];
    expect(body).toMatchObject({ clientId: "c1", extraIds: ["x1"] });
    opts.onSuccess({ number: "INV-0100", client: { name: "Deepa Foods" }, totalPaise: 1180000, dueDate: "2026-12-01", billingMonth: "2026-10-01", site: "Pune" });
    expect(mocks.toast.success).toHaveBeenCalledWith("INV-0100 raised for Deepa Foods.");
    expect(preview.reset).toHaveBeenCalled();
    expect(await screen.findByText(/INV-0100 raised for Deepa Foods, October 2026, Pune\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open it in Invoices" }).getAttribute("href")).toBe("/invoices?q=INV-0100");
  });

  it("does not raise when an adjustment is incomplete", async () => {
    const user = setup();
    preview.data = result();
    await pick(user);
    await user.click(screen.getByRole("button", { name: "Add adjustment" }));
    await user.click(screen.getByRole("button", { name: "Raise invoice" }));
    expect(raise.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(draft.mutate).not.toHaveBeenCalled();
  });

  it("saves a draft without carried notes", async () => {
    const user = setup();
    preview.data = result({ availableExtras: [{ id: "x1", kind: "OVERTIME", description: "Night", employeeName: null, billedPaise: 1, included: true }] });
    await pick(user);
    await user.click(screen.getByRole("button", { name: "Save as draft" }));
    const [body, opts] = draft.mutate.mock.calls[0];
    expect(body).toMatchObject({ clientId: "c1", extraIds: ["x1"] });
    expect(body).not.toHaveProperty("noteIds");
    opts.onSuccess({ clientName: "Deepa Foods" });
    expect(mocks.toast.success).toHaveBeenCalledWith("Draft saved for Deepa Foods. Submit it from Drafts.");
  });

  it("shows the API's refusal of a raise or a draft", () => {
    setup();
    raise.error = new ApiError(409, ["Month not closed."]);
    render(<StaffingInvoiceView />);
    expect(screen.getByText("Month not closed.")).toBeTruthy();
  });

  it("ticking an extra re-previews with the new list", async () => {
    const user = setup();
    preview.data = result({ availableExtras: [{ id: "x1", kind: "OVERTIME", description: "Night", employeeName: "Deepa", billedPaise: 1, included: true }, { id: "x2", kind: "OVERTIME", description: "Weekend", employeeName: null, billedPaise: 2, included: false }] });
    await pick(user);
    await user.click(screen.getByRole("checkbox", { name: /Weekend/ }));
    expect(preview.mutate).toHaveBeenLastCalledWith(expect.objectContaining({ extraIds: ["x1", "x2"] }));
    await user.click(screen.getByRole("checkbox", { name: /Night/ }));
    expect(preview.mutate).toHaveBeenLastCalledWith(expect.objectContaining({ extraIds: [] }));
  });

  it("ticking an extra with no client chosen only records the tick", async () => {
    const user = setup();
    preview.data = result({ availableExtras: [{ id: "x2", kind: "OVERTIME", description: "Weekend", employeeName: null, billedPaise: 2, included: false }] });
    render(<StaffingInvoiceView />);
    await user.click(screen.getByRole("checkbox", { name: /Weekend/ }));
    expect(preview.mutate).not.toHaveBeenCalled();
  });

  it("ticking a note re-previews carrying it", async () => {
    const user = setup();
    preview.data = result({ availableNotes: [{ id: "n1", kind: "CREDIT", number: "CN-0001", invoiceNumber: "INV-0001", amountPaise: 1000, included: false }, { id: "n2", kind: "DEBIT", number: "DN-0001", invoiceNumber: "INV-0002", amountPaise: 2000, included: false }] });
    await pick(user);
    await user.click(screen.getByRole("checkbox", { name: /Credit note CN-0001/ }));
    expect(preview.mutate).toHaveBeenLastCalledWith(expect.objectContaining({ noteIds: ["n1"] }));
    expect(screen.getByText(/Debit note DN-0001/)).toBeTruthy();
  });

  it("unticking the only carried note drops noteIds from the preview", async () => {
    const user = setup();
    preview.data = result({ availableNotes: [{ id: "n1", kind: "CREDIT", number: "CN-0001", invoiceNumber: "INV-0001", amountPaise: 1000, included: true }] });
    await pick(user);
    await user.click(screen.getByRole("checkbox", { name: /Credit note CN-0001/ }));
    const last = preview.mutate.mock.calls[preview.mutate.mock.calls.length - 1][0];
    expect(last).not.toHaveProperty("noteIds");
  });

  it("ticking a note with no client chosen does nothing but record the tick", async () => {
    const user = setup();
    preview.data = result({ availableNotes: [{ id: "n1", kind: "CREDIT", number: "CN-0001", invoiceNumber: "INV-0001", amountPaise: 1000, included: false }] });
    render(<StaffingInvoiceView />);
    await user.click(screen.getByRole("checkbox", { name: /Credit note CN-0001/ }));
    expect(preview.mutate).not.toHaveBeenCalled();
  });
});
