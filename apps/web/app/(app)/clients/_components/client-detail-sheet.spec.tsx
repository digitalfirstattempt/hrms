// @vitest-environment jsdom
import type { PermissionAction, PermissionModule } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientDetailSheet } from "./client-detail-sheet";

const mocks = vi.hoisted(() => ({ fields: [] as unknown[], values: {} as Record<string, unknown>, role: "MANAGER", perms: {} as Record<string, boolean>, basis: null as string | null, billingTerms: null as unknown, sourcing: null as string | null, serviceType: "PERMANENT", feeModel: "PERCENT" as string | null, dropPayoutRule: "PRO_RATA" as "ZERO" | "PRO_RATA" | "FULL" }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/custom-field-list", () => ({ useCustomFields: (entity: string) => ({ data: entity === "CLIENT" ? { items: mocks.fields } : undefined }) }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/permissions", async () => {
  const byRole = await import("@/lib/testing/permissions");
  // The role's default unless the test names an Owner override.
  return { useCan: (m: PermissionModule, a: PermissionAction) => mocks.perms[`${m}.${a}`] ?? byRole.useCan(m, a) };
});
vi.mock("./queries", () => ({
  useClient: () => ({
    data: {
      id: "c1", code: 1, name: "Deepa Foods", status: "ACTIVE", approvalStatus: "PENDING", archivedAt: null, archivedBy: null,
      manager: { id: "u1", name: "Deepa" }, industry: null, city: null, state: null, address: null, gstin: null,
      locations: [{ city: "Pune", state: "Maharashtra", address: "Hinjewadi" }, { city: "Nashik", state: null, address: null }],
      serviceType: mocks.serviceType, feePaise: null, sourcingFeePaise: null, sourcingFeeBasisPoints: 833, feeCtcBasis: mocks.basis, sourcingFeeCtcBasis: mocks.sourcing, feeModel: mocks.feeModel, billingDays: null, creditDays: null, paymentTerms: { days: 30, source: "DEFAULT" }, targetJoinings: null,
      billingCycle: "QUARTERLY", replacementConditions: "One free replacement.", dropPayoutRule: mocks.dropPayoutRule,
      contractStartsOn: null, contractEndsOn: null, contractEndsInDays: null, contractEndsFrom: null, billingTerms: mocks.billingTerms, closingDate: null, createdAt: "2026-01-01T00:00:00.000Z",
      customFields: mocks.values,
      approvalDecidedBy: null, approvalDecidedAt: null, approvalReason: null,
    },
    error: null,
  }),
  useArchiveClient: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("./client-approval", () => ({
  ClientApproval: ({ canDecide }: { canDecide: boolean }) => (canDecide ? <button type="button">Approve</button> : null),
}));
vi.mock("./client-commercial-terms", () => ({ ClientCommercialTerms: () => null }));
vi.mock("./client-rate-escalations", () => ({ ClientRateEscalations: () => null }));
vi.mock("./client-escalations", () => ({ ClientEscalations: () => null }));
vi.mock("./client-fee-edits", () => ({ ClientFeeEdits: () => null }));
vi.mock("./client-commercial-edits", () => ({ ClientCommercialEdits: () => null }));
vi.mock("./client-contacts", () => ({ ClientContacts: () => null }));
vi.mock("./client-covers", () => ({ ClientCovers: () => null }));
vi.mock("./client-submission-fields", () => ({
  ClientSubmissionFields: ({ canSet }: { canSet: boolean }) => <p>{canSet ? "Submission fields editable" : "Submission fields read-only"}</p>,
}));
vi.mock("./client-custom-fields", () => ({
  ClientCustomFields: ({ canEdit }: { canEdit: boolean }) => <p>{canEdit ? "Client fields editable" : "Client fields read-only"}</p>,
}));
vi.mock("./client-agreements", () => ({ ClientAgreements: () => null }));
vi.mock("./client-documents", () => ({ ClientDocuments: () => null }));
vi.mock("./client-gst-certificate", () => ({ ClientGstCertificate: () => null }));
vi.mock("./client-history", () => ({ ClientHistory: () => null }));
vi.mock("./client-deployments", () => ({ ClientDeployments: () => null }));

beforeEach(() => {
  installDomPolyfills();
  mocks.fields = [];
  mocks.values = {};
  mocks.role = "MANAGER";
  mocks.perms = {};
  mocks.basis = null;
  mocks.sourcing = null;
  mocks.serviceType = "PERMANENT";
  mocks.feeModel = "PERCENT";
  mocks.dropPayoutRule = "PRO_RATA";
});
afterEach(cleanup);

const show = () => render(<ClientDetailSheet clientId="c1" onOpenChange={vi.fn()} onEdit={vi.fn()} />);

const field = (id: string, label: string, type: string, options: string[] = []) => ({ id, label, type, options, hint: null, entity: "CLIENT", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false });

describe("ClientDetailSheet custom fields (T-2425)", () => {
  it.each(["BOSS", "MANAGER", "TL", "ACCOUNTS"])("prints each live field for a %s, with a dash for an empty one", (role) => {
    mocks.role = role;
    mocks.fields = [field("b", "Has portal", "BOOLEAN"), field("z", "Zones", "MULTISELECT", ["N", "S"]), field("d", "Renews on", "DATE"), field("e", "Brief", "TEXTAREA")];
    mocks.values = { b: false, z: ["N", "S"], d: "2026-12-31", gone: "archived value" };
    show();
    const group = screen.getByRole("region", { name: "Additional details" });
    const value = (label: string) => within(group).getByText(label).nextElementSibling?.textContent;
    expect(value("Has portal")).toBe("No");
    expect(value("Zones")).toBe("N, S");
    expect(value("Renews on")).toBe("31 Dec 2026");
    expect(value("Brief")).toBe("—");
    // A value whose field is archived or hidden from the role has no row.
    expect(within(group).queryByText("archived value")).toBeNull();
  });

  it("has no group while the agency has no client fields", () => {
    show();
    expect(screen.queryByText("Additional details")).toBeNull();
  });
});

describe("ClientDetailSheet fields (T-2347)", () => {
  it("prints the billing cycle label and the replacement conditions", () => {
    show();
    expect(screen.getByText("Billing cycle")).toBeTruthy();
    expect(screen.getByText("Quarterly")).toBeTruthy();
    expect(screen.getByText("One free replacement.")).toBeTruthy();
  });

  it.each([
    ["ZERO", "Zero"],
    ["PRO_RATA", "Pro rata by days served"],
    ["FULL", "Full"],
  ] as const)("prints the drop payout rule %s as its label (T-2367)", (rule, label) => {
    mocks.dropPayoutRule = rule;
    show();
    expect(screen.getByText("Drop payout rule")).toBeTruthy();
    expect(screen.getByText(label)).toBeTruthy();
  });
});

describe("ClientDetailSheet fee model (T-2344c)", () => {
  it("shows the fee model of a recruitment client", () => {
    mocks.serviceType = "RECRUITMENT";
    mocks.feeModel = "PER_JOINING";
    show();
    expect(screen.getByText("Fee earned")).toBeTruthy();
    expect(screen.getByText("Per joining")).toBeTruthy();
  });

  it("has no fee model row for a payroll staffing client", () => {
    mocks.serviceType = "PAYROLL_STAFFING";
    mocks.feeModel = null;
    show();
    expect(screen.queryByText("Fee earned")).toBeNull();
  });
});

describe("ClientDetailSheet fee (T-2507)", () => {
  it("shows the fee billing uses with its basis and agreement", () => {
    mocks.basis = "MONTHLY_CTC";
    mocks.billingTerms = { model: "PERCENT_OF_CTC", feePaise: null, feeBasisPoints: 1000, feeBase: null, feeCtcBasis: "MONTHLY_CTC", agreement: { id: "a1", title: "Deepa MSA" } };
    show();
    mocks.billingTerms = null;
    expect(screen.getByText("10% of monthly CTC")).toBeTruthy();
    expect(screen.getByText("Agreement: Deepa MSA")).toBeTruthy();
    expect(screen.getByText("Fee worked out on")).toBeTruthy();
  });

  it("leaves the money rows out for a Team Lead, who gets none from the API (T-2508)", () => {
    mocks.role = "TL";
    show();
    for (const label of ["Fee", "Fee worked out on", "Sourcing fee"]) expect(screen.queryByText(label)).toBeNull();
    expect(screen.getByText("Payment days")).toBeTruthy();
  });

  it("shows the default payment days billing uses when the client has none (T-2508)", () => {
    show();
    expect(screen.getByText("Payment days").nextElementSibling?.textContent).toBe("30 (default)");
  });
});

describe("ClientDetailSheet required submission fields (T-2322)", () => {
  it("is editable for a Manager and the Owner", () => {
    show();
    expect(screen.getByText("Submission fields editable")).toBeTruthy();
    cleanup();
    mocks.role = "BOSS";
    show();
    expect(screen.getByText("Submission fields editable")).toBeTruthy();
  });

  it("is read-only for a Team Lead", () => {
    mocks.role = "TL";
    show();
    expect(screen.getByText("Submission fields read-only")).toBeTruthy();
  });
});

describe("ClientDetailSheet client's own submission fields (T-2457)", () => {
  it("is editable for a Manager and the Owner", () => {
    show();
    expect(screen.getByText("Client fields editable")).toBeTruthy();
    cleanup();
    mocks.role = "BOSS";
    show();
    expect(screen.getByText("Client fields editable")).toBeTruthy();
  });

  it.each(["TL", "RECRUITER", "ACCOUNTS"])("is not shown (and not loaded) for %s", (role) => {
    mocks.role = role;
    show();
    expect(screen.queryByText(/Client fields/)).toBeNull();
  });
});

describe("ClientDetailSheet permissions", () => {
  it("shows Edit, Archive and Approve when all are allowed", () => {
    show();
    expect(screen.getByRole("button", { name: /Edit/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Archive/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("hides Edit when edit is blocked but keeps Archive", () => {
    mocks.perms = { "clients.edit": false };
    show();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Archive/ })).toBeTruthy();
  });

  it("hides Archive when delete is blocked but keeps Edit", () => {
    mocks.perms = { "clients.delete": false };
    show();
    expect(screen.queryByRole("button", { name: /Archive/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Edit/ })).toBeTruthy();
  });

  it("hides the approval decision when approve is blocked", () => {
    mocks.perms = { "clients.approve": false };
    show();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});

describe("ClientDetailSheet locations (T-2051)", () => {
  it("lists every location with its state and address, and names the cities in the header", () => {
    show();
    expect(screen.getByText("Pune, Maharashtra")).toBeTruthy();
    expect(screen.getByText("Hinjewadi")).toBeTruthy();
    expect(screen.getByText("Nashik")).toBeTruthy();
    expect(screen.getByText("Pune, Nashik")).toBeTruthy();
  });
});

describe("ClientDetailSheet sourcing fee (T-2053)", () => {
  it("shows a percent sourcing fee as a share of the annual CTC", () => {
    show();
    expect(screen.getByText("8.33% of annual CTC (the fee basis)")).toBeTruthy();
  });

  it("names the client's fee basis next to the percent (T-2306)", () => {
    mocks.basis = "TAKE_HOME";
    show();
    expect(screen.getByText("8.33% of monthly take-home (the fee basis)")).toBeTruthy();
    cleanup();
    mocks.basis = "MONTHLY_CTC";
    show();
    expect(screen.getByText("8.33% of monthly CTC (the fee basis)")).toBeTruthy();
  });

  it("shows the sourcing basis of its own, apart from the fee basis (T-2312)", () => {
    mocks.basis = "MONTHLY_CTC";
    mocks.sourcing = "TAKE_HOME";
    show();
    expect(screen.getByText("8.33% of monthly take-home")).toBeTruthy();
  });
});
