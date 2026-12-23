// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "@fa/shared";
import { installDomPolyfills } from "@/lib/testing/dom";
import { JoiningSheetTable, type JoiningSheetVariant } from "./joining-sheet-table";
import type { Joining } from "./queries";

const session = vi.hoisted(() => ({ role: "BOSS" as Role }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => session }));

beforeEach(() => {
  installDomPolyfills();
  session.role = "BOSS";
});
afterEach(cleanup);

const joining = (over: Partial<Joining> = {}): Joining =>
  ({
    id: "j1",
    lineupDate: "2026-11-21",
    joiningDate: "2026-11-02",
    status: "DROPPED",
    lastWorkingDay: "2026-10-30",
    employeeCode: "EMP-9",
    annualCtcPaise: 30_000_000,
    billingDays: 60,
    maturesOn: "2027-01-01",
    pendingDocuments: 2,
    replacementDays: 90,
    payoutStatus: "PENDING",
    joinedConfirmation: null,
    candidatePhone: "9876543210",
    candidateLocation: "Pune",
    referenceRemark: "Known to the manager",
    vendorRemark: "Asked twice",
    managerRemark: "Call back",
    amounts: { clientFeePaise: 2_500_000, vendorPayoutPaise: 1_000_000, incentivePaise: 200_000, expectedPaise: null, expectedDueOn: null, expectedDueInDays: null, expectedState: null, expectedWaitingPaise: null, inMonthlySlab: false, paymentTermsDays: 30 },
    billing: null,
    replacementFor: null,
    droppedOn: "2026-11-20",
    dropReason: "Better offer",
    droppedAfterJoining: true,
    previousStage: "JOINED",
    replacementRequired: true,
    payoutHold: { vendorPayoutHeld: true, incentiveHeld: false, reason: null },
    recruiter: { id: "u2", name: "Deepa R" },
    vendor: { id: "v", code: 1, name: "Deepa Staffing" },
    submission: {
      id: "s",
      stage: "DROPPED",
      candidate: { id: "c", code: 7, name: "Deepa Rao", currentCompany: null },
      requirement: { id: "r", code: 1, title: "Driver", client: { id: "k", name: "Deepa Logistics" } },
    },
    ...over,
  }) as Joining;

const handlers = () => ({ onPage: vi.fn(), onEdit: vi.fn(), onDocuments: vi.fn(), onManagerRemark: vi.fn() });

function show(variant: JoiningSheetVariant, items: Joining[], canEdit = true, on = handlers()) {
  render(<JoiningSheetTable variant={variant} data={{ items, total: items.length, page: 1, pageSize: 20 }} isFetching={false} canEdit={canEdit} {...on} />);
  return on;
}
const headers = () => screen.getAllByRole("columnheader").map((h) => h.textContent);

const CONTACT = ["Number", "Location"];
const MONEY = ["Client fee", "Vendor", "Recruiter", "Payment days"];
const SHEET = ["Client", "JD", ...CONTACT, "Recruiter / Vendor", "Reference remark", "Vendor remark", "Joining date", "LWD", "EMP ID", "CTC", ...MONEY, "Replacement period", "Payout status", "Joining confirmation", "Manager remark"];
const DROP = ["Drop date", "Drop reason", "Previous stage", "Before / after joining", "Replacement required", "Payout hold"];

describe("JoiningSheetTable (T-2506)", () => {
  it("keeps the Joined tab as it was: the sheet columns and nothing else", () => {
    show("joined", [joining({ status: "JOINED" })]);
    expect(headers()).toEqual(["Date", "Candidate", ...SHEET, "Actions"]);
  });

  it("gives Dropped every sheet column next to the drop columns", () => {
    show("dropped", [joining()]);
    expect(headers()).toEqual(expect.arrayContaining([...SHEET, ...DROP]));
    expect(headers()).not.toContain("Status");
    const cells = screen.getAllByRole("cell").map((c) => c.textContent);
    for (const text of ["9876543210", "Pune", "2 Nov 2026", "30 Oct 2026", "EMP-9", "₹25,000", "₹10,000", "₹2,000", "30 days", "20 Nov 2026", "Better offer", "Vendor payout held"]) {
      expect(cells).toContain(text);
    }
  });

  it("gives the date tabs every sheet column next to Status, Documents and Billing matures", () => {
    show("dates", [joining()]);
    expect(headers()).toEqual(expect.arrayContaining([...SHEET, "Status", "Documents", "Billing matures"]));
    expect(headers()).not.toContain("Drop date");
    expect(screen.getByText("After joining")).toBeTruthy();
    expect(screen.getByText("60 billing days")).toBeTruthy();
  });

  it.each(["joined", "dropped", "dates"] as const)("leaves the money columns out of %s when the API sends no amounts", (variant) => {
    const row = joining();
    delete row.amounts;
    show(variant, [row]);
    for (const name of MONEY) expect(headers()).not.toContain(name);
    expect(headers()).toContain("Number");
  });

  it.each(["joined", "dropped", "dates"] as const)("leaves number and location out of %s when the API sends no phone", (variant) => {
    const row = joining();
    delete row.candidatePhone;
    delete row.candidateLocation;
    show(variant, [row]);
    for (const name of CONTACT) expect(headers()).not.toContain(name);
    expect(screen.queryByText("Pune", { exact: false })).toBeNull();
    expect(headers()).toContain("Client fee");
  });

  it.each([
    [{ billable: false }, "Not billable"],
    [{ billable: true }, null],
    [{ billable: undefined }, null],
  ] as const)("says under the client fee when the filter total leaves it out (T-2508): %j", (over, hint) => {
    show("dropped", [joining(over)]);
    const cell = screen.getAllByRole("cell").find((c) => c.textContent?.startsWith("₹25,000"));
    expect(cell?.textContent).toBe(`₹25,000${hint ?? ""}`);
  });

  it("shows a dash for a row without amounts while another row has them", () => {
    const bare = joining({ id: "j2" });
    delete bare.amounts;
    show("joined", [joining(), bare]);
    const last = screen.getAllByRole("row").at(-1)!;
    expect(within(last).queryByText("₹25,000")).toBeNull();
    expect(within(last).getAllByText("—").length).toBeGreaterThanOrEqual(4);
  });

  it("opens the edit sheet and the documents of the row", async () => {
    const row = joining();
    const on = show("dates", [row]);
    await userEvent.click(screen.getByRole("button", { name: "Edit joining of Deepa Rao" }));
    expect(on.onEdit).toHaveBeenCalledWith(row);
    await userEvent.click(screen.getAllByRole("button", { name: "Documents for Deepa Rao: 2 pending" })[0]!);
    expect(on.onDocuments).toHaveBeenCalledWith(row);
  });

  it("has no actions column for a role that neither schedules nor opens invoices", () => {
    session.role = "RECRUITER";
    show("dropped", [joining()], false);
    expect(headers()).not.toContain("Actions");
  });

  it("offers View invoice on a billed drop, and names the placement a joining replaces", () => {
    show("dropped", [joining({ billing: { invoiceId: "i1", invoiceNumber: "FA/26-27/0001", invoiceStatus: "ISSUED" }, replacementFor: { joiningId: "j0", candidateName: "Deepa K" } })], false);
    expect(screen.getByRole("link", { name: "View invoice for Deepa Rao" })).toBeTruthy();
    expect(screen.getByText("Replacement for Deepa K")).toBeTruthy();
  });

  it.each(["joined", "dropped", "dates"] as const)("starts %s with the Lineups Date, a dash when it has none (T-2515)", (variant) => {
    show(variant, [joining(), joining({ id: "j2", lineupDate: null })]);
    expect(headers()[0]).toBe("Date");
    const [, first, second] = screen.getAllByRole("row");
    expect(within(first!).getAllByRole("cell")[0]!.textContent).toBe("21 Nov 2026");
    expect(within(second!).getAllByRole("cell")[0]!.textContent).toBe("—");
  });

  it("folds the money, the replacement period and the remarks under the name for small screens (T-2515)", () => {
    show("joined", [joining({ billable: false })]);
    const name = screen.getByText("Deepa Rao").closest("td")!.textContent;
    expect(name).toContain("Client fee ₹25,000 (Not billable)");
    expect(name).toContain("Vendor ₹10,000 · Recruiter ₹2,000 · Payment 30 days");
    expect(name).toContain("Replacement period 90 days");
    expect(name).toContain("Manager remark: Call back");
  });

  it("folds no money for a role the API sends none (T-2515)", () => {
    const row = joining();
    delete row.amounts;
    show("joined", [row]);
    expect(screen.queryByText("Client fee", { exact: false })).toBeNull();
    expect(screen.queryByText("Payment 30 days", { exact: false })).toBeNull();
  });

  it.each(["BOSS", "MANAGER"] as const)("lets a %s edit the manager remark from the row (T-2515)", async (role) => {
    session.role = role;
    const row = joining();
    const on = show("joined", [row], false);
    await userEvent.click(screen.getByRole("button", { name: "Edit manager remark for Deepa Rao" }));
    expect(on.onManagerRemark).toHaveBeenCalledWith(row);
  });

  it("offers a TL no manager remark edit (T-2515)", () => {
    session.role = "TL";
    show("joined", [joining()]);
    expect(screen.queryByRole("button", { name: /Edit manager remark/ })).toBeNull();
  });

  it("says when a placement becomes billable, then offers Raise invoice, on Dropped too (T-2515)", () => {
    show("dropped", [joining({ billable: true, billableOn: "2999-01-01" }), joining({ id: "j2", billable: true, billableOn: "2026-01-01" })]);
    const [, early, due] = screen.getAllByRole("row");
    expect(within(early!).getByText("Billable from 1 Jan 2999")).toBeTruthy();
    expect(within(early!).queryByRole("link", { name: /Raise invoice/ })).toBeNull();
    expect(within(due!).getByRole("link", { name: "Raise invoice for Deepa Rao" })).toBeTruthy();
  });
});
