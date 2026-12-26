// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { LineupRow } from "./lineups";
import { LineupsView } from "./lineups-view";

const mocks = vi.hoisted(() => ({ me: { id: "me", role: "BOSS" as Role }, useLineups: vi.fn(), manager: vi.fn(), reference: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => mocks.me }));
vi.mock("@/lib/permissions", () => ({ useCan: () => false }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: () => null, setParams: vi.fn(), page: 1 }) }));
vi.mock("@/lib/lineup-remarks", () => ({
  useSetManagerRemark: () => ({ mutate: mocks.manager, isPending: false, error: null }),
  useSetReferenceRemark: () => ({ mutate: mocks.reference, isPending: false, error: null }),
}));
vi.mock("./queries", () => ({ useLineups: mocks.useLineups, useSetPostInterviewStatus: () => ({ mutate: vi.fn(), isPending: false, error: null }) }));

const row = (over: Partial<LineupRow> = {}): LineupRow =>
  ({
    id: "sub-1",
    interviewAt: null,
    interviewTimeSet: true,
    lineupDate: "2026-12-13",
    candidate: { id: "c1", code: 7, name: "Deepa Rao", phone: "9876543210", currentLocation: "Pune" },
    requirement: { id: "r1", code: 12, title: "Telecaller", client: { id: "k1", name: "Deepa Textiles" } },
    owner: { id: "u1", name: "Deepa Recruiter" },
    vendor: { id: "v1", name: "Deepa Staffing" },
    stage: "JOINED",
    status: null,
    postInterviewStatus: "SELECTED",
    postInterviewNote: null,
    joiningDate: "2026-12-15",
    employeeCode: "EMP-9",
    lastWorkingDay: null,
    referenceRemark: "Known well",
    vendorRemark: "DOJ sure",
    managerRemark: "Good fit",
    payoutPaise: null,
    payoutBucket: null,
    paymentTermsDays: 30,
    dueOn: null,
    dueInDays: null,
    replacement: false,
    inMonthlySlab: false,
    expectedPaise: null,
    expectedDueOn: null,
    expectedDueInDays: null,
    expectedState: null,
    expectedWaitingPaise: null,
    ...over,
  }) as LineupRow;
const MONEY = { clientFeePaise: 5_000_000, vendorPayoutPaise: 1_000_000, billed: false, billable: true, replacementDays: 90, replacementFor: { joiningId: "j0", candidateName: "Deepa K" } };

function show(item: LineupRow, role: Role = "BOSS") {
  mocks.me = { id: "me", role };
  mocks.useLineups.mockReturnValue({ data: { items: [item], total: 1, page: 1, pageSize: 20 }, isPending: false, isFetching: false, error: null });
  render(<LineupsView />);
  return screen.getByText("Deepa Rao").closest("td")!.textContent;
}

beforeEach(installDomPolyfills);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LineupsView replacement and small screens (T-2515)", () => {
  it("gives the Owner a Replacement column, the candidate replaced, and folds all of it under the name", () => {
    const name = show(row(MONEY));
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toContain("Replacement");
    expect(screen.getByRole("cell", { name: "90 days" })).toBeTruthy();
    for (const text of ["Replacement for Deepa K", "Replacement period 90 days", "Client fee ₹50,000", "Vendor payout ₹10,000", "Emp ID EMP-9", "Reference Deepa Staffing", "Reference remark: Known well", "Vendor remark: DOJ sure", "Manager remark: Good fit"]) {
      expect(name).toContain(text);
    }
  });

  it.each(["TL", "RECRUITER"] as const)("folds the remarks but no money or replacement period for a %s", (role) => {
    const name = show(row(), role);
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).not.toContain("Replacement");
    expect(name).toContain("Manager remark: Good fit");
    for (const text of ["Client fee", "Vendor payout", "Replacement period"]) expect(name).not.toContain(text);
  });

  it("has no vendor remark line for a candidate with no vendor", () => {
    expect(show(row({ vendor: null, vendorRemark: null }))).not.toContain("Vendor remark");
  });

  it("shows no action menu when the outcome is the Manager's and the row is not the caller's (T-2537)", () => {
    show(row({ postInterviewStatus: "SELECTED", owner: { id: "someone-else", name: "Deepa" } }), "TL");
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
    cleanup();
    show(row({ postInterviewStatus: "HR_SELECT", owner: { id: "someone-else", name: "Deepa" } }), "TL");
    expect(screen.getByRole("button", { name: /Actions for/ })).toBeTruthy();
  });

  it("opens the shared remark dialog on the row's manager remark and saves it to the submission", async () => {
    show(row(MONEY));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Actions for Deepa Rao" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit manager remark" }));
    const box = screen.getByRole("textbox", { name: "Remark" }) as HTMLTextAreaElement;
    expect(box.value).toBe("Good fit");
    await user.clear(box);
    await user.type(box, " Call back ");
    await user.click(screen.getByRole("button", { name: "Save remark" }));
    expect(mocks.manager).toHaveBeenCalledWith({ id: "sub-1", body: { remark: "Call back" } }, expect.anything());
    expect(mocks.reference).not.toHaveBeenCalled();
  });
});
