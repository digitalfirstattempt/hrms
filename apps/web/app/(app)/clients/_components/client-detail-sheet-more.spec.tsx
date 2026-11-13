// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientDetailSheet } from "./client-detail-sheet";

const mocks = vi.hoisted(() => ({
  role: "BOSS" as string,
  perms: {} as Record<string, boolean>,
  useClient: vi.fn(),
  archive: { mutate: vi.fn(), isPending: false },
  approval: vi.fn(),
  terms: vi.fn(),
  rate: vi.fn(),
  escalations: vi.fn(),
  contacts: vi.fn(),
  agreements: vi.fn(),
  deployments: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: (m: string, a: string) => mocks.perms[`${m}.${a}`] ?? true }));
vi.mock("./queries", () => ({ useClient: mocks.useClient, useArchiveClient: () => mocks.archive }));
vi.mock("./client-approval", () => ({ ClientApproval: (props: Record<string, unknown>) => {
  mocks.approval(props);
  return <p>approval section</p>;
} }));
vi.mock("./client-commercial-terms", () => ({ ClientCommercialTerms: (props: Record<string, unknown>) => {
  mocks.terms(props);
  return <p>terms section</p>;
} }));
vi.mock("./client-rate-escalations", () => ({ ClientRateEscalations: (props: Record<string, unknown>) => {
  mocks.rate(props);
  return <p>rate section</p>;
} }));
vi.mock("./client-escalations", () => ({ ClientEscalations: (props: Record<string, unknown>) => {
  mocks.escalations(props);
  return <p>escalations section</p>;
} }));
vi.mock("./client-contacts", () => ({ ClientContacts: (props: Record<string, unknown>) => {
  mocks.contacts(props);
  return <p>contacts section</p>;
} }));
vi.mock("./client-agreements", () => ({ ClientAgreements: (props: Record<string, unknown>) => {
  mocks.agreements(props);
  return <p>agreements section</p>;
} }));
vi.mock("./client-deployments", () => ({ ClientDeployments: (props: Record<string, unknown>) => {
  mocks.deployments(props);
  return <p>deployments section</p>;
} }));
vi.mock("./client-history", () => ({ ClientHistory: () => <p>history section</p> }));

const clientData = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  code: 7,
  name: "Deepa Foods",
  status: "ACTIVE",
  approvalStatus: "APPROVED",
  archivedAt: null,
  archivedBy: null,
  manager: { id: "m1", name: "Deepa Manager" },
  industry: "FMCG",
  city: "Pune",
  state: "Maharashtra",
  address: "Baner\nPune",
  gstin: "27AAPFU0939F1ZV",
  serviceType: "PAYROLL_STAFFING",
  feePaise: 2500050,
  feeModel: "PER_JOINING",
  billingDays: 45,
  creditDays: 30,
  targetJoinings: 20,
  contractStartsOn: "2026-01-01",
  contractEndsOn: "2026-12-31",
  contractEndsInDays: 6,
  closingDate: "2026-12-31",
  // 19:00 UTC on 12 Nov is 00:30 on 13 Nov in India
  createdAt: "2026-11-12T19:00:00.000Z",
  ...over,
});
const onOpenChange = vi.fn();
const onEdit = vi.fn();
const show = (clientId: string | null = "c1") => render(<ClientDetailSheet clientId={clientId} onOpenChange={onOpenChange} onEdit={onEdit} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
  mocks.perms = {};
  mocks.archive.isPending = false;
  mocks.useClient.mockReturnValue({ data: clientData(), error: null });
});
afterEach(cleanup);

describe("ClientDetailSheet reading", () => {
  it("renders nothing without a client id", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a loading state and the API error", () => {
    mocks.useClient.mockReturnValue({ data: undefined, error: null });
    const loading = show();
    expect(screen.getByText("Loading client")).toBeTruthy();
    loading.unmount();
    mocks.useClient.mockReturnValue({ data: undefined, error: new ApiError(500, ["Client failed to load."]) });
    show();
    expect(screen.getByText(/Client failed to load\./)).toBeTruthy();
  });

  it("prints the code, badges, contract chip, fields in INR and India time, and the manager as you when it is me", () => {
    show();
    expect(screen.getByText("CLI-0007")).toBeTruthy();
    expect(screen.getByText("Contract ends in 6 days")).toBeTruthy();
    expect(screen.getByText("FMCG · Pune")).toBeTruthy();
    expect(screen.getByText(/25,000\.50/)).toBeTruthy();
    expect(screen.getByText("Payroll Staffing")).toBeTruthy();
    expect(screen.getByText("Per joining")).toBeTruthy();
    expect(screen.getByText("27AAPFU0939F1ZV")).toBeTruthy();
    expect(screen.getAllByText("Thu, 31 Dec, 2026")).toHaveLength(2);
    expect(screen.getByText(/13 Nov, /)).toBeTruthy();
    expect(screen.getByText("Deepa Manager")).toBeTruthy();
    cleanup();
    mocks.useClient.mockReturnValue({ data: clientData({ manager: { id: "me", name: "Deepa Owner" } }), error: null });
    show();
    expect(screen.getByText("Deepa Owner (you)")).toBeTruthy();
  });

  it("shows dashes and a plain description for a client with no optional values", () => {
    mocks.useClient.mockReturnValue({
      data: clientData({ industry: null, city: null, state: null, address: null, gstin: null, feePaise: null, billingDays: null, creditDays: null, targetJoinings: null, contractStartsOn: null, contractEndsOn: null, closingDate: null, contractEndsInDays: null }),
      error: null,
    });
    show();
    expect(screen.getByText("Client details and contacts.")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(10);
    expect(screen.queryByText(/Contract ends in/)).toBeNull();
  });
});

describe("ClientDetailSheet sections by role", () => {
  it("the Owner sees every section and may write", () => {
    show();
    for (const name of ["approval section", "terms section", "rate section", "escalations section", "contacts section", "agreements section", "deployments section", "history section"]) {
      expect(screen.getByText(name)).toBeTruthy();
    }
    expect(mocks.terms).toHaveBeenCalledWith({ clientId: "c1", canWrite: true });
    expect(mocks.deployments).toHaveBeenCalledWith({ clientId: "c1", canWrite: true, maySeeSettlement: true });
    expect(mocks.approval.mock.calls[0]![0].canDecide).toBe(true);
  });

  it("a Manager sees escalations and deployments but no settlement", () => {
    mocks.role = "MANAGER";
    show();
    expect(screen.getByText("escalations section")).toBeTruthy();
    expect(mocks.deployments).toHaveBeenCalledWith({ clientId: "c1", canWrite: true, maySeeSettlement: false });
  });

  it("a TL reads their Manager's client: rate schedule and agreements read-only, no escalations or deployments", () => {
    mocks.role = "TL";
    show();
    expect(screen.getByText("rate section")).toBeTruthy();
    expect(screen.getByText("agreements section")).toBeTruthy();
    expect(screen.queryByText("escalations section")).toBeNull();
    expect(screen.queryByText("deployments section")).toBeNull();
    expect(mocks.terms).toHaveBeenCalledWith({ clientId: "c1", canWrite: false });
    expect(mocks.contacts).toHaveBeenCalledWith({ clientId: "c1", canWrite: false });
    expect(mocks.agreements).toHaveBeenCalledWith({ clientId: "c1", canWrite: false });
  });

  it("Accounts reads clients and deployments and sees settlements, but cannot write", () => {
    mocks.role = "ACCOUNTS";
    show();
    expect(screen.getByText("rate section")).toBeTruthy();
    expect(screen.queryByText("escalations section")).toBeNull();
    expect(mocks.deployments).toHaveBeenCalledWith({ clientId: "c1", canWrite: false, maySeeSettlement: true });
    expect(mocks.rate).toHaveBeenCalledWith({ clientId: "c1", canWrite: false });
  });

  it("a Recruiter sees contacts and history only", () => {
    mocks.role = "RECRUITER";
    show();
    expect(screen.getByText("contacts section")).toBeTruthy();
    expect(screen.getByText("history section")).toBeTruthy();
    for (const name of ["rate section", "escalations section", "agreements section", "deployments section"]) expect(screen.queryByText(name)).toBeNull();
  });
});

describe("ClientDetailSheet archive and edit", () => {
  it("Edit hands the client to the caller", async () => {
    await userEvent.setup().click(show() && screen.getByRole("button", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }));
  });

  it("archives after a confirm and toasts; an API error is toasted and the sheet stays", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Archive/ }));
    expect(screen.getByText("Archive Deepa Foods?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Archive client" }));
    expect(mocks.archive.mutate).toHaveBeenCalledWith("c1", expect.any(Object));
    const opts = mocks.archive.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void; onError: (e: unknown) => void };
    opts.onError(new ApiError(409, ["Client has live deployments."]));
    expect(toast.error).toHaveBeenCalledWith("Client has live deployments.");
    opts.onSuccess({ name: "Deepa Foods" });
    expect(toast.success).toHaveBeenCalledWith("Deepa Foods archived.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("an archived client says who archived it and hides every write control", () => {
    mocks.useClient.mockReturnValue({ data: clientData({ archivedAt: "2026-11-13T04:30:00.000Z", archivedBy: { id: "u1", name: "Deepa Owner" } }), error: null });
    show();
    expect(screen.getByText(/Archived on 13 Nov, .* by Deepa Owner\. It is hidden from the list/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit|Archive/ })).toBeNull();
    expect(mocks.terms).toHaveBeenCalledWith({ clientId: "c1", canWrite: false });
    expect(mocks.approval.mock.calls[0]![0].canDecide).toBe(false);
    expect(mocks.deployments).toHaveBeenCalledWith(expect.objectContaining({ canWrite: false }));
  });

  it("an archive made before the archiver was recorded names no one", () => {
    mocks.useClient.mockReturnValue({ data: clientData({ archivedAt: "2026-11-13T04:30:00.000Z", archivedBy: null }), error: null });
    show();
    expect(screen.getByText(/Archived on 13 Nov, [^b]*\. It is hidden/)).toBeTruthy();
    expect(screen.queryByText(/ by /)).toBeNull();
  });

  it("the permission builder can hide Edit, Archive and the approval decision one by one", () => {
    mocks.perms = { "clients.edit": false, "clients.delete": false, "clients.approve": false };
    show();
    expect(screen.queryByRole("button", { name: /Edit|Archive/ })).toBeNull();
    expect(mocks.approval.mock.calls[0]![0].canDecide).toBe(false);
  });
});
