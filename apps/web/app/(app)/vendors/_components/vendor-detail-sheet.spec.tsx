// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorDetailSheet } from "./vendor-detail-sheet";

const mocks = vi.hoisted(() => ({ role: "MANAGER", values: {} as Record<string, unknown>, useCustomFields: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => false }));
vi.mock("@/lib/custom-field-list", () => ({ useCustomFields: mocks.useCustomFields }));
vi.mock("./queries", () => ({
  useVendor: () => ({
    data: {
      id: "v1", code: 7, name: "Deepa Staffing", city: "Pune", status: "ACTIVE", archivedAt: null, owner: { id: "u1", name: "Deepa" }, registrationSource: "STAFF",
      candidatesCount: 0, createdAt: "2026-12-01T00:00:00.000Z", specialties: [], preferredCities: [], sourcingCapacity: null, contactName: "Deepa", contactEmail: null,
      contactPhone: "+919876543210", alternatePhone: null, baseState: null, basePin: null, workingLocations: [], registeredAddress: null, payoutKind: null, payoutBasisPoints: null,
      payoutFlatPaise: null, payoutDays: null, replacementDays: null, gstin: null, payoutTerms: null, recruiter: null, customFields: mocks.values,
    },
    error: null,
  }),
  useArchiveVendor: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("./vendor-caps-section", () => ({ VendorCapsSection: () => null }));
vi.mock("./vendor-agreement", () => ({ VendorAgreement: () => null }));
vi.mock("./vendor-all-documents", () => ({ VendorAllDocuments: () => null }));
vi.mock("./vendor-document-requests", () => ({ VendorDocumentRequests: () => null }));
vi.mock("./vendor-commercial", () => ({ VendorCommercial: () => null }));
vi.mock("./vendor-documents", () => ({ VendorDocuments: () => null }));
vi.mock("./vendor-identity", () => ({ VendorIdentity: () => null }));
vi.mock("./vendor-verification", () => ({ VendorVerification: () => null }));
vi.mock("./vendor-agreement-badge", () => ({ VendorAgreementBadge: () => null }));
vi.mock("./vendor-verification-badge", () => ({ VendorVerificationBadge: () => null }));
vi.mock("./vendor-login", () => ({ VendorLogin: () => null }));
vi.mock("./vendor-covers", () => ({ VendorCovers: () => null }));
vi.mock("./vendor-recruiter", () => ({ VendorRecruiter: () => null }));
vi.mock("./vendor-payouts", () => ({ VendorPayouts: () => null }));
vi.mock("./vendor-requirements", () => ({ VendorRequirements: () => null }));
vi.mock("./vendor-seats", () => ({ VendorSeats: () => null }));
vi.mock("./vendor-status-badge", () => ({ VendorStatusBadge: () => null }));
vi.mock("./vendor-suspension", () => ({ VendorSuspension: () => null }));

const FIELDS = [
  { id: "f1", label: "Remote", type: "BOOLEAN", options: [], hint: null },
  { id: "f2", label: "Grade", type: "SELECT", options: ["A"], hint: null },
];
const show = () => render(<VendorDetailSheet vendorId="v1" onOpenChange={vi.fn()} onEdit={vi.fn()} />);

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "MANAGER";
  mocks.values = {};
  mocks.useCustomFields.mockReset().mockReturnValue({ data: { items: FIELDS } });
});
afterEach(cleanup);

describe("VendorDetailSheet custom fields (T-2427)", () => {
  it("prints each live vendor field with its value, a dash when empty, and no value of a field it was not given", () => {
    mocks.values = { f1: false, archived: "Old value" };
    show();
    const section = screen.getByRole("region", { name: "Additional details" });
    expect(within(section).getByText("Remote").parentElement?.textContent).toBe("RemoteNo");
    expect(within(section).getByText("Grade").parentElement?.textContent).toBe("Grade—");
    expect(screen.queryByText("Old value")).toBeNull();
    expect(mocks.useCustomFields).toHaveBeenCalledWith("VENDOR");
  });

  it("shows the values to Accounts too, which reads vendors (D-22425)", () => {
    mocks.role = "ACCOUNTS";
    mocks.values = { f1: true };
    show();
    const section = screen.getByRole("region", { name: "Additional details" });
    expect(within(section).getByText("Remote").parentElement?.textContent).toBe("RemoteYes");
    expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
  });

  it("shows no section when the agency has no field", () => {
    mocks.useCustomFields.mockReturnValue({ data: { items: [] } });
    show();
    expect(screen.queryByText("Additional details")).toBeNull();
  });
});
