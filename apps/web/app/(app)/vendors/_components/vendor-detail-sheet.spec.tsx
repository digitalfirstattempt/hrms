// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorDetailSheet } from "./vendor-detail-sheet";

const mocks = vi.hoisted(() => ({
  label: (name: string, p: { vendor?: { name: string }; canWrite?: boolean }) => `${name} ${p.canWrite === undefined ? "no write prop" : p.canWrite ? "can write" : "read only"} ${p.vendor?.name ?? ""}`,
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
  role: "BOSS",
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
// Each section has its own spec; here they only show whether the sheet gave them write access.
vi.mock("./vendor-caps-section", () => ({ VendorCapsSection: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("caps", p)}</p> }));
vi.mock("./vendor-agreement", () => ({ VendorAgreement: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("agreement", p)}</p> }));
vi.mock("./vendor-document-requests", () => ({ VendorDocumentRequests: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("doc-requests", p)}</p> }));
vi.mock("./vendor-commercial", () => ({ VendorCommercial: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("commercial", p)}</p> }));
vi.mock("./vendor-documents", () => ({ VendorDocuments: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("documents", p)}</p> }));
vi.mock("./vendor-identity", () => ({ VendorIdentity: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("identity", p)}</p> }));
vi.mock("./vendor-verification", () => ({ VendorVerification: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("verification", p)}</p> }));
vi.mock("./vendor-login", () => ({ VendorLogin: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("login", p)}</p> }));
vi.mock("./vendor-payouts", () => ({ VendorPayouts: () => <p>payouts</p> }));
vi.mock("./vendor-requirements", () => ({ VendorRequirements: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("requirements", p)}</p> }));
vi.mock("./vendor-seats", () => ({ VendorSeats: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("seats", p)}</p> }));
vi.mock("./vendor-suspension", () => ({ VendorSuspension: (p: { vendor?: { name: string }; canWrite?: boolean }) => <p>{mocks.label("suspension", p)}</p> }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const vendor = (over: Record<string, unknown> = {}) => ({
  id: "v1",
  code: 4,
  name: "Deepa Staffing",
  status: "ACTIVE",
  verificationStatus: "APPROVED",
  contactName: "Deepa",
  contactPhone: "9876543210",
  contactEmail: null,
  city: "Pune",
  gstin: "27AAPFU0939F1ZV",
  payoutKind: "FLAT",
  payoutBasisPoints: null,
  payoutFlatPaise: 5000000,
  payoutDays: 30,
  payoutTerms: "Paid monthly",
  replacementDays: 90,
  specialties: ["IT"],
  preferredCities: ["Pune", "Mumbai"],
  sourcingCapacity: 20,
  owner: { id: "m1", name: "Deepa Manager" },
  candidatesCount: 12,
  createdAt: "2026-10-01T10:00:00.000Z",
  archivedAt: null,
  ...over,
});

function renderSheet(props: Partial<{ vendorId: string | null; onOpenChange: (o: boolean) => void; onEdit: (v: unknown) => void }> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const onOpenChange = props.onOpenChange ?? vi.fn();
  const onEdit = props.onEdit ?? vi.fn();
  render(
    <QueryClientProvider client={client}>
      <VendorDetailSheet vendorId={props.vendorId === undefined ? "v1" : props.vendorId} onOpenChange={onOpenChange} onEdit={onEdit as never} />
    </QueryClientProvider>,
  );
  return { onOpenChange, onEdit };
}

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.role = "BOSS";
  mocks.api.GET.mockResolvedValue(ok(vendor()));
});
afterEach(cleanup);

describe("VendorDetailSheet", () => {
  it("renders nothing without a vendor id", () => {
    renderSheet({ vendorId: null });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.api.GET).not.toHaveBeenCalled();
  });

  it("shows the vendor's fields, code, badges and links to the statement and the onboarding tracker", async () => {
    renderSheet();
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Deepa Staffing", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    expect(within(dialog).getByText("VEN-0004")).toBeTruthy();
    expect(within(dialog).getByText("27AAPFU0939F1ZV")).toBeTruthy();
    expect(within(dialog).getByText("Pune, Mumbai")).toBeTruthy();
    expect(within(dialog).getByText("Paid monthly")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: /Statement/ }).getAttribute("href")).toBe("/vendors/statement?vendor=v1");
    expect(within(dialog).getByRole("link", { name: /Onboarding/ }).getAttribute("href")).toBe("/vendors/onboarding?open=v1");
    expect(within(dialog).getByText("Deepa Manager")).toBeTruthy();
  });

  it("marks the signed-in person's own vendor with (you), and prints dashes and a hint for missing details", async () => {
    mocks.api.GET.mockResolvedValue(ok(vendor({ owner: { id: "me", name: "Deepa Owner" }, payoutKind: null, contactEmail: null, gstin: null, specialties: [], preferredCities: [], sourcingCapacity: null, payoutTerms: null })));
    renderSheet();
    expect(await screen.findByText("Deepa Owner (you)")).toBeTruthy();
    expect(screen.getByText(/No payout terms yet\./)).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThan(2);
  });

  it("gives the Owner write access to every section and the Edit and Archive buttons", async () => {
    const { onEdit } = renderSheet();
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/verification can write/)).toBeTruthy();
    for (const name of ["doc-requests", "identity", "commercial", "agreement", "documents", "requirements", "login", "seats", "suspension"]) {
      expect(within(dialog).getByText(new RegExp(`^${name} can write`))).toBeTruthy();
    }
    expect(within(dialog).getByText("caps no write prop Deepa Staffing")).toBeTruthy();
    await userEvent.setup().click(within(dialog).getByRole("button", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "v1" }));
  });

  it("gives Accounts read-only sections, no Edit, no Archive, no requirements and no seats", async () => {
    mocks.role = "ACCOUNTS";
    renderSheet();
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/verification read only/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /Edit|Archive/ })).toBeNull();
    expect(within(dialog).queryByText(/^requirements /)).toBeNull();
    expect(within(dialog).queryByText(/^seats /)).toBeNull();
    expect(within(dialog).queryByRole("link", { name: /Onboarding/ })).toBeNull();
  });

  it("shows an archived vendor read-only with the archive note", async () => {
    mocks.api.GET.mockResolvedValue(ok(vendor({ archivedAt: "2026-11-01T10:00:00.000Z" })));
    renderSheet();
    expect(await screen.findByText(/It is hidden from the list and can no longer be edited\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit|Archive/ })).toBeNull();
    expect(screen.getByText(/verification read only/)).toBeTruthy();
  });

  it("asks before archiving, archives, toasts and closes the sheet", async () => {
    mocks.api.POST.mockResolvedValue(ok({ name: "Deepa Staffing" }));
    const { onOpenChange } = renderSheet();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Archive/ }));
    expect(await screen.findByText("Archive Deepa Staffing?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Archive vendor" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/vendors/{id}/archive", { params: { path: { id: "v1" } } }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Staffing archived."));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("toasts the API's sentence when archiving is refused and keeps the sheet open", async () => {
    mocks.api.POST.mockResolvedValue(fail(409, "The vendor has open payouts."));
    const { onOpenChange } = renderSheet();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Archive/ }));
    await user.click(screen.getByRole("button", { name: "Archive vendor" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("The vendor has open payouts."));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("shows loading, then the API's sentence for a 404", async () => {
    mocks.api.GET.mockResolvedValue(fail(404, "Vendor not found."));
    renderSheet();
    expect(await screen.findByText("Vendor not found.")).toBeTruthy();
    expect(screen.getByText("The vendor could not be loaded.")).toBeTruthy();
  });

  it("shows the loading state before the vendor arrives", async () => {
    mocks.api.GET.mockReturnValue(new Promise(() => undefined));
    renderSheet();
    expect(await screen.findByText("Loading vendor")).toBeTruthy();
  });
});
