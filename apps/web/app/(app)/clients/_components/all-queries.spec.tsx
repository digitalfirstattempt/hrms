// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PAGE_SIZE } from "@fa/shared";
import { ApiError } from "@/lib/api/errors";
import * as agreements from "./agreement-queries";
import * as minimum from "./billing-minimum-queries";
import * as deployments from "./client-deployment-queries";
import * as commercial from "./commercial-queries";
import * as onboarding from "./onboarding-queries";
import * as clients from "./queries";
import * as renewals from "./renewal-queries";
import * as siteBilling from "./site-billing-queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("sonner", () => ({ toast }));

const ok = (data: unknown = {}) => Promise.resolve({ data, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => Promise.resolve({ error: { message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  for (const method of [api.GET, api.POST, api.PATCH, api.PUT]) method.mockReturnValue(ok());
});

type Read = [name: string, hook: () => { isSuccess: boolean }, path: string, options: unknown];

/** Every read hook asks the right path with the right params and path ids. */
const reads: Read[] = [
  ["useClients", () => clients.useClients({ page: 2, pageSize: 20, q: "deepa" } as never), "/clients", { params: { query: { page: 2, pageSize: 20, q: "deepa" } } }],
  ["useClient", () => clients.useClient("c1"), "/clients/{id}", { params: { path: { id: "c1" } } }],
  ["useClientChanges", () => clients.useClientChanges("c1", 3), "/clients/{id}/changes", { params: { path: { id: "c1" }, query: { page: 3 } } }],
  ["useManagerOptions", () => clients.useManagerOptions(true), "/employees", { params: { query: { role: "MANAGER", pageSize: MAX_PAGE_SIZE } } }],
  ["useClientContacts primary", () => clients.useClientContacts("c1", 2), "/clients/{clientId}/contacts", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
  [
    "useClientContacts escalation order",
    () => clients.useClientContacts("c1", 1, "escalation"),
    "/clients/{clientId}/contacts",
    { params: { path: { clientId: "c1" }, query: { page: 1, pageSize: MAX_PAGE_SIZE, order: "escalation" } } },
  ],
  ["useClientEscalations", () => clients.useClientEscalations("c1", 2), "/clients/{clientId}/escalations", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
  ["useOpenEscalations", () => clients.useOpenEscalations(2, 5), "/client-escalations", { params: { query: { status: "OPEN", page: 2, pageSize: 5 } } }],
  ["useClientApprovalChanges", () => clients.useClientApprovalChanges("c1", 2), "/clients/{id}/approval-changes", { params: { path: { id: "c1" }, query: { page: 2 } } }],
  ["useClientAgreements", () => agreements.useClientAgreements("c1", 2), "/clients/{clientId}/agreements", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
  ["useAgreementVersions", () => agreements.useAgreementVersions("c1", "a1", 2, true), "/clients/{clientId}/agreements/{id}/versions", { params: { path: { clientId: "c1", id: "a1" }, query: { page: 2 } } }],
  ["useBillingMinimum", () => minimum.useBillingMinimum("c1"), "/clients/{clientId}/billing-minimum", { params: { path: { clientId: "c1" } } }],
  ["useMinimumExceptions", () => minimum.useMinimumExceptions("c1", 2), "/clients/{clientId}/billing-minimum/exceptions", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
  ["useMinimumChanges", () => minimum.useMinimumChanges("c1", 2, true), "/clients/{clientId}/billing-minimum/changes", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
  ["useMinimumRequests", () => minimum.useMinimumRequests("c1", 2), "/clients/{clientId}/billing-minimum/requests", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
  ["useClientDeployments", () => deployments.useClientDeployments("c1", "ACTIVE", 2, 10), "/deployments", { params: { query: { clientId: "c1", status: "ACTIVE", page: 2, pageSize: 10 } } }],
  ["useClientCommercial", () => commercial.useClientCommercial("c1"), "/clients/{clientId}/commercial-terms", { params: { path: { clientId: "c1" } } }],
  ["useCommercialHistory", () => commercial.useCommercialHistory("c1", 2, true), "/clients/{clientId}/commercial-terms/history", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
  ["useStaffingQuote", () => commercial.useStaffingQuote("c1", "2026-10", true), "/clients/{clientId}/commercial-terms/staffing-quote", { params: { path: { clientId: "c1" }, query: { month: "2026-10" } } }],
  ["useFeeRevisions", () => commercial.useFeeRevisions("c1", 2), "/clients/{clientId}/fee-revisions", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
  ["useOnboardingSubmissions", () => onboarding.useOnboardingSubmissions({ page: 2 } as never), "/client-onboarding/submissions", { params: { query: { page: 2 } } }],
  ["useOnboardingSubmission", () => onboarding.useOnboardingSubmission("s1"), "/client-onboarding/submissions/{id}", { params: { path: { id: "s1" } } }],
  ["useOnboardingInvites", () => onboarding.useOnboardingInvites({ page: 1 } as never, true), "/client-onboarding/invites", { params: { query: { page: 1 } } }],
  ["useAgreementRenewals", () => renewals.useAgreementRenewals({ view: "EXPIRING", q: "x", page: 2, pageSize: 20 } as never), "/agreement-renewals", { params: { query: { view: "EXPIRING", q: "x", page: 2, pageSize: 20 } } }],
  ["useRenewalChanges", () => renewals.useRenewalChanges("c1", "a1", 2, true), "/clients/{clientId}/agreements/{id}/renewal-changes", { params: { path: { clientId: "c1", id: "a1" }, query: { page: 2 } } }],
  ["useRateEscalationWorklist", () => renewals.useRateEscalationWorklist({ due: true, page: 1, pageSize: 20 }), "/rate-escalations", { params: { query: { due: true, page: 1, pageSize: 20 } } }],
  ["useClientRateEscalations", () => renewals.useClientRateEscalations("c1", 2), "/clients/{clientId}/rate-escalations", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
  ["useEscalationChanges", () => renewals.useEscalationChanges("c1", "e1", 2, true), "/clients/{clientId}/rate-escalations/{id}/changes", { params: { path: { clientId: "c1", id: "e1" }, query: { page: 2 } } }],
  ["useSiteBilling", () => siteBilling.useSiteBilling("c1"), "/clients/{clientId}/site-billing", { params: { path: { clientId: "c1" } } }],
  ["useSiteBillingChanges", () => siteBilling.useSiteBillingChanges("c1", 2, true), "/clients/{clientId}/site-billing/changes", { params: { path: { clientId: "c1" }, query: { page: 2 } } }],
];

describe("client read hooks", () => {
  it.each(reads)("%s calls its route with the right params", async (_name, hook, path, options) => {
    const { result } = renderHook(hook, { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith(path, options);
  });

  it("does not call the API for disabled lookups", () => {
    renderHook(() => clients.useManagerOptions(false), { wrapper });
    renderHook(() => agreements.useAgreementVersions("c1", "a1", 1, false), { wrapper });
    renderHook(() => minimum.useMinimumChanges("c1", 1, false), { wrapper });
    renderHook(() => commercial.useCommercialHistory("c1", 1, false), { wrapper });
    renderHook(() => commercial.useStaffingQuote("c1", "2026-10", false), { wrapper });
    renderHook(() => onboarding.useOnboardingSubmission(null), { wrapper });
    renderHook(() => onboarding.useOnboardingInvites({ page: 1 } as never, false), { wrapper });
    renderHook(() => renewals.useRenewalChanges("c1", "a1", 1, false), { wrapper });
    renderHook(() => renewals.useEscalationChanges("c1", "e1", 1, false), { wrapper });
    renderHook(() => siteBilling.useSiteBillingChanges("c1", 1, false), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("throws the API sentence and status when a read is refused", async () => {
    api.GET.mockReturnValue(fail(403, "Not your client."));
    const { result } = renderHook(() => clients.useClient("c1"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect((result.current.error as ApiError).status).toBe(403);
    expect((result.current.error as ApiError).messages).toEqual(["Not your client."]);
  });
});

type Write = [name: string, hook: () => { mutateAsync: (arg: never) => Promise<unknown> }, arg: unknown, method: "POST" | "PATCH" | "PUT", path: string, options: unknown, invalidates: string[]];

const writes: Write[] = [
  ["useCreateClient", () => clients.useCreateClient(), { name: "Deepa Foods" }, "POST", "/clients", { body: { name: "Deepa Foods" } }, ["clients"]],
  ["useUpdateClient", () => clients.useUpdateClient(), { id: "c1", body: { name: "New" } }, "PATCH", "/clients/{id}", { params: { path: { id: "c1" } }, body: { name: "New" } }, ["clients"]],
  ["useArchiveClient", () => clients.useArchiveClient(), "c1", "POST", "/clients/{id}/archive", { params: { path: { id: "c1" } } }, ["clients"]],
  ["useCreateContact", () => clients.useCreateContact("c1"), { name: "Deepa" }, "POST", "/clients/{clientId}/contacts", { params: { path: { clientId: "c1" } }, body: { name: "Deepa" } }, ["clients"]],
  ["useUpdateContact", () => clients.useUpdateContact("c1"), { id: "k1", body: { isPrimary: true } }, "PATCH", "/clients/{clientId}/contacts/{id}", { params: { path: { clientId: "c1", id: "k1" } }, body: { isPrimary: true } }, ["clients"]],
  ["useArchiveContact", () => clients.useArchiveContact("c1"), "k1", "POST", "/clients/{clientId}/contacts/{id}/archive", { params: { path: { clientId: "c1", id: "k1" } } }, ["clients"]],
  ["useRaiseEscalation", () => clients.useRaiseEscalation("c1"), "Late payment", "POST", "/clients/{clientId}/escalations", { params: { path: { clientId: "c1" } }, body: { note: "Late payment" } }, ["clients"]],
  ["useResolveEscalation", () => clients.useResolveEscalation("c1"), { id: "e1", note: "Paid" }, "POST", "/clients/{clientId}/escalations/{id}/resolve", { params: { path: { clientId: "c1", id: "e1" } }, body: { note: "Paid" } }, ["clients"]],
  ["useDecideApproval", () => clients.useDecideApproval("c1"), { decision: "APPROVE" }, "POST", "/clients/{id}/approval", { params: { path: { id: "c1" } }, body: { decision: "APPROVE" } }, ["clients"]],
  ["useCreateAgreement", () => agreements.useCreateAgreement("c1"), { title: "MSA" }, "POST", "/clients/{clientId}/agreements", { params: { path: { clientId: "c1" } }, body: { title: "MSA" } }, ["clients", "agreements"]],
  ["useUpdateAgreement", () => agreements.useUpdateAgreement("c1"), { id: "a1", body: { title: "MSA 2" } }, "PATCH", "/clients/{clientId}/agreements/{id}", { params: { path: { clientId: "c1", id: "a1" } }, body: { title: "MSA 2" } }, ["clients", "agreements"]],
  ["useArchiveAgreement", () => agreements.useArchiveAgreement("c1"), "a1", "POST", "/clients/{clientId}/agreements/{id}/archive", { params: { path: { clientId: "c1", id: "a1" } } }, ["clients", "agreements"]],
  ["useSetMinimum", () => minimum.useSetMinimum("c1"), { minMonthlyPaise: 1500000 }, "PUT", "/clients/{clientId}/billing-minimum", { params: { path: { clientId: "c1" } }, body: { minMonthlyPaise: 1500000 } }, ["clients", "commercial", "c1"]],
  ["useAddException", () => minimum.useAddException("c1"), { month: "2026-10-01", kind: "WAIVED", reason: "Closed" }, "POST", "/clients/{clientId}/billing-minimum/exceptions", { params: { path: { clientId: "c1" } }, body: { month: "2026-10-01", kind: "WAIVED", reason: "Closed" } }, ["clients", "commercial", "c1"]],
  ["useRequestException", () => minimum.useRequestException("c1"), { month: "2026-10-01", kind: "WAIVED", reason: "Closed" }, "POST", "/clients/{clientId}/billing-minimum/requests", { params: { path: { clientId: "c1" } }, body: { month: "2026-10-01", kind: "WAIVED", reason: "Closed" } }, ["clients", "commercial", "c1"]],
  ["useApproveRequest", () => minimum.useApproveRequest("c1"), "r1", "POST", "/clients/{clientId}/billing-minimum/requests/{id}/approve", { params: { path: { clientId: "c1", id: "r1" } }, body: {} }, ["clients", "commercial", "c1"]],
  ["useRejectRequest", () => minimum.useRejectRequest("c1"), { id: "r1", reason: "No" }, "POST", "/clients/{clientId}/billing-minimum/requests/{id}/reject", { params: { path: { clientId: "c1", id: "r1" } }, body: { reason: "No" } }, ["clients", "commercial", "c1"]],
  ["useWithdrawRequest", () => minimum.useWithdrawRequest("c1"), "r1", "POST", "/clients/{clientId}/billing-minimum/requests/{id}/withdraw", { params: { path: { clientId: "c1", id: "r1" } } }, ["clients", "commercial", "c1"]],
  ["useCancelException", () => minimum.useCancelException("c1"), { id: "x1", reason: "Mistake" }, "POST", "/clients/{clientId}/billing-minimum/exceptions/{id}/cancel", { params: { path: { clientId: "c1", id: "x1" } }, body: { reason: "Mistake" } }, ["clients", "commercial", "c1"]],
  ["useBulkExit", () => deployments.useBulkExit(), { ids: ["d1"] }, "POST", "/deployments/bulk-exit", { body: { ids: ["d1"] } }, ["employees"]],
  ["useSetCommercial", () => commercial.useSetCommercial("c1"), { feeModel: "PERCENT" }, "PUT", "/clients/{clientId}/commercial-terms", { params: { path: { clientId: "c1" } }, body: { feeModel: "PERCENT" } }, ["clients"]],
  ["useRequestRevision", () => commercial.useRequestRevision("c1"), { reason: "Raise" }, "POST", "/clients/{clientId}/fee-revisions", { params: { path: { clientId: "c1" } }, body: { reason: "Raise" } }, ["clients", "commercial", "c1"]],
  ["useDecideRevision approve", () => commercial.useDecideRevision("c1"), { id: "f1", decision: { action: "approve" } }, "POST", "/clients/{clientId}/fee-revisions/{id}/approve", { params: { path: { clientId: "c1", id: "f1" } }, body: {} }, ["clients"]],
  ["useDecideRevision reject", () => commercial.useDecideRevision("c1"), { id: "f1", decision: { action: "reject", note: "No" } }, "POST", "/clients/{clientId}/fee-revisions/{id}/reject", { params: { path: { clientId: "c1", id: "f1" } }, body: { note: "No" } }, ["clients"]],
  ["useDecideRevision cancel", () => commercial.useDecideRevision("c1"), { id: "f1", decision: { action: "cancel" } }, "POST", "/clients/{clientId}/fee-revisions/{id}/cancel", { params: { path: { clientId: "c1", id: "f1" } } }, ["clients"]],
  ["useCreateOnboardingInvite", () => onboarding.useCreateOnboardingInvite(), { label: "Deepa Foods" }, "POST", "/client-onboarding/invites", { body: { label: "Deepa Foods" } }, ["client-onboarding", "invites"]],
  ["useRevokeOnboardingInvite", () => onboarding.useRevokeOnboardingInvite(), "i1", "POST", "/client-onboarding/invites/{id}/revoke", { params: { path: { id: "i1" } } }, ["client-onboarding"]],
  ["useApproveOnboarding", () => onboarding.useApproveOnboarding("s1"), { managerId: "m1" }, "POST", "/client-onboarding/submissions/{id}/approve", { params: { path: { id: "s1" } }, body: { managerId: "m1" } }, ["clients"]],
  ["useRejectOnboarding", () => onboarding.useRejectOnboarding("s1"), "Incomplete", "POST", "/client-onboarding/submissions/{id}/reject", { params: { path: { id: "s1" } }, body: { reason: "Incomplete" } }, ["client-onboarding"]],
  ["useMarkRenewal", () => renewals.useMarkRenewal("c1"), { id: "a1", status: "LAPSED", note: "Gone" }, "POST", "/clients/{clientId}/agreements/{id}/renewal-status", { params: { path: { clientId: "c1", id: "a1" } }, body: { status: "LAPSED", note: "Gone" } }, ["clients"]],
  ["useCreateEscalation", () => renewals.useCreateEscalation("c1"), { percent: 5 }, "POST", "/clients/{clientId}/rate-escalations", { params: { path: { clientId: "c1" } }, body: { percent: 5 } }, ["clients"]],
  ["useEscalationStep propose", () => renewals.useEscalationStep("c1"), { id: "e1", step: { action: "propose", effectiveFrom: "2027-01-01" } }, "POST", "/clients/{clientId}/rate-escalations/{id}/propose", { params: { path: { clientId: "c1", id: "e1" } }, body: { effectiveFrom: "2027-01-01" } }, ["clients"]],
  ["useEscalationStep skip", () => renewals.useEscalationStep("c1"), { id: "e1", step: { action: "skip", note: "Later" } }, "POST", "/clients/{clientId}/rate-escalations/{id}/skip", { params: { path: { clientId: "c1", id: "e1" } }, body: { note: "Later" } }, ["clients"]],
  ["useEscalationStep end", () => renewals.useEscalationStep("c1"), { id: "e1", step: { action: "end", note: "Done" } }, "POST", "/clients/{clientId}/rate-escalations/{id}/end", { params: { path: { clientId: "c1", id: "e1" } }, body: { note: "Done" } }, ["clients"]],
  ["useSetSiteBilling", () => siteBilling.useSetSiteBilling("c1"), { mode: "PER_SITE" }, "PUT", "/clients/{clientId}/site-billing", { params: { path: { clientId: "c1" } }, body: { mode: "PER_SITE" } }, ["clients", "site-billing", "c1"]],
];

describe("client write hooks", () => {
  it.each(writes)("%s sends the exact request and refreshes the right cache", async (_name, hook, arg, method, path, options, invalidates) => {
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(hook, { wrapper });
    await act(() => result.current.mutateAsync(arg as never));
    expect(api[method]).toHaveBeenCalledWith(path, options);
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: invalidates }));
  });

  it("converts a refused write into an ApiError carrying the API sentence", async () => {
    api.POST.mockReturnValue(fail(409, "Client name already exists."));
    const { result } = renderHook(() => clients.useCreateClient(), { wrapper });
    await expect(act(() => result.current.mutateAsync({ name: "Dup" } as never))).rejects.toMatchObject({ status: 409, messages: ["Client name already exists."] });
  });

  it("toasts when an onboarding is approved or rejected", async () => {
    const approve = renderHook(() => onboarding.useApproveOnboarding("s1"), { wrapper });
    await act(() => approve.result.current.mutateAsync({} as never));
    expect(toast.success).toHaveBeenCalledWith("Approved. The client was added.");
    const reject = renderHook(() => onboarding.useRejectOnboarding("s1"), { wrapper });
    await act(() => reject.result.current.mutateAsync("No"));
    expect(toast.success).toHaveBeenCalledWith("Submission rejected.");
  });

  it("refreshes invoices as well when site billing changes", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => siteBilling.useSetSiteBilling("c1"), { wrapper });
    await act(() => result.current.mutateAsync({} as never));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["invoices"] }));
  });
});

describe("file hooks", () => {
  const file = new File(["pdf"], "msa.pdf", { type: "application/pdf" });

  it("uploads an agreement version as a multipart form with the file field", async () => {
    const { result } = renderHook(() => agreements.useUploadAgreementVersion("c1"), { wrapper });
    await act(() => result.current.mutateAsync({ id: "a1", file }));
    const [path, options] = api.POST.mock.calls[0]! as [string, { params: unknown; bodySerializer: () => FormData }];
    expect(path).toBe("/clients/{clientId}/agreements/{id}/versions");
    expect(options.params).toEqual({ path: { clientId: "c1", id: "a1" } });
    expect((options.bodySerializer().get("file") as File).name).toBe("msa.pdf");
  });

  it("downloads an agreement version and an onboarding document as blobs", async () => {
    const download = renderHook(() => agreements.useDownloadAgreementVersion("c1"), { wrapper });
    await act(() => download.result.current.mutateAsync({ id: "a1", version: 2 }));
    expect(api.GET).toHaveBeenCalledWith("/clients/{clientId}/agreements/{id}/versions/{version}/file", { params: { path: { clientId: "c1", id: "a1", version: 2 } }, parseAs: "blob" });
    const doc = renderHook(() => onboarding.useDownloadOnboardingDocument(), { wrapper });
    await act(() => doc.result.current.mutateAsync({ submissionId: "s1", documentId: "d1" }));
    expect(api.GET).toHaveBeenCalledWith("/client-onboarding/submissions/{id}/documents/{documentId}", { params: { path: { id: "s1", documentId: "d1" } }, parseAs: "blob" });
  });

  it("renews an agreement with only the fields that were filled", async () => {
    const { result } = renderHook(() => renewals.useRenewAgreement("c1"), { wrapper });
    await act(() => result.current.mutateAsync({ id: "a1", file, expiresOn: "2027-03-31", effectiveOn: null, note: null, alsoMoveClientContractEnd: false }));
    const bare = (api.POST.mock.calls[0]![1] as { bodySerializer: () => FormData }).bodySerializer();
    expect([...bare.keys()].sort()).toEqual(["expiresOn", "file"]);
    expect(bare.get("expiresOn")).toBe("2027-03-31");
    await act(() => result.current.mutateAsync({ id: "a1", file, expiresOn: "2027-03-31", effectiveOn: "2026-04-01", note: "Renewed", alsoMoveClientContractEnd: true }));
    const full = (api.POST.mock.calls[1]![1] as { bodySerializer: () => FormData }).bodySerializer();
    expect(full.get("effectiveOn")).toBe("2026-04-01");
    expect(full.get("note")).toBe("Renewed");
    expect(full.get("alsoMoveClientContractEnd")).toBe("true");
    expect(api.POST.mock.calls[0]![0]).toBe("/clients/{clientId}/agreements/{id}/renew");
  });
});
