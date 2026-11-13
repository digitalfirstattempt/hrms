// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import * as q from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

function setup<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(hook, { wrapper: Wrapper }) };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
  api.POST.mockResolvedValue(ok({}));
  api.PUT.mockResolvedValue(ok({}));
  api.PATCH.mockResolvedValue(ok({}));
  api.DELETE.mockResolvedValue(ok({}));
});

const reads: [string, () => unknown, string, unknown][] = [
  ["useVendors", () => q.useVendors({ page: 2, pageSize: 20 }), "/vendors", { params: { query: { page: 2, pageSize: 20 } } }],
  ["useVendorPerformance", () => q.useVendorPerformance({ page: 1, pageSize: 20 }), "/vendors/performance", { params: { query: { page: 1, pageSize: 20 } } }],
  ["useVendorPayouts", () => q.useVendorPayouts("v1", 2), "/vendor-payouts", { params: { query: { vendorId: "v1", page: 2, pageSize: 5 } } }],
  ["useVendor", () => q.useVendor("v1"), "/vendors/{id}", { params: { path: { id: "v1" } } }],
  ["useVendorCaps", () => q.useVendorCaps("v1"), "/vendors/{id}/caps", { params: { path: { id: "v1" } } }],
  ["useManagerOptions", () => q.useManagerOptions(true), "/employees", { params: { query: { role: "MANAGER", pageSize: 100 } } }],
  ["useVendorDrafts", () => q.useVendorDrafts(true), "/vendors/drafts", { params: { query: { state: "OPEN", pageSize: 100 } } }],
  ["useVendorRequirements", () => q.useVendorRequirements("v1", 3), "/vendors/{id}/requirements", { params: { path: { id: "v1" }, query: { page: 3, pageSize: 5 } } }],
  ["useRequirementOptions (no search)", () => q.useRequirementOptions(""), "/requirements", { params: { query: { status: "OPEN", q: undefined, page: 1, pageSize: 6 } } }],
  ["useRequirementOptions (search)", () => q.useRequirementOptions("java"), "/requirements", { params: { query: { status: "OPEN", q: "java", page: 1, pageSize: 6 } } }],
  ["useVendorSeats", () => q.useVendorSeats("v1", 1), "/vendors/{vendorId}/seats", { params: { path: { vendorId: "v1" }, query: { page: 1, pageSize: 5 } } }],
  ["useVendorSeatEvents", () => q.useVendorSeatEvents("v1", 2), "/vendors/{vendorId}/seats/events", { params: { path: { vendorId: "v1" }, query: { page: 2, pageSize: 5 } } }],
  ["useVendorStatusChanges", () => q.useVendorStatusChanges("v1"), "/vendors/{id}/status-changes", { params: { path: { id: "v1" }, query: { page: 1, pageSize: 10 } } }],
  ["useVendorTickets", () => q.useVendorTickets({ page: 1, pageSize: 20 }), "/vendor-tickets", { params: { query: { page: 1, pageSize: 20 } } }],
  ["useVendorStatement", () => q.useVendorStatement("v1", { page: 1, pageSize: 20 }), "/vendors/{id}/statement", { params: { path: { id: "v1" }, query: { page: 1, pageSize: 20 } } }],
  ["useVendorDocuments", () => q.useVendorDocuments("v1"), "/vendors/{id}/documents", { params: { path: { id: "v1" } } }],
  ["useVendorDocumentEvents", () => q.useVendorDocumentEvents("v1"), "/vendors/{id}/documents/events", { params: { path: { id: "v1" }, query: { page: 1, pageSize: 5 } } }],
  ["useVendorBroadcasts", () => q.useVendorBroadcasts({ page: 1, pageSize: 20 }), "/vendor-broadcasts", { params: { query: { page: 1, pageSize: 20 } } }],
  ["useBroadcastRecipients", () => q.useBroadcastRecipients("b1", { page: 1, pageSize: 20 }), "/vendor-broadcasts/{id}/recipients", { params: { path: { id: "b1" }, query: { page: 1, pageSize: 20 } } }],
  ["useBroadcastJobs (no search)", () => q.useBroadcastJobs("", "OPEN"), "/requirements", { params: { query: { q: undefined, status: "OPEN", pageSize: 8 } } }],
  ["useBroadcastJobs (search)", () => q.useBroadcastJobs("qa", "CLOSED"), "/requirements", { params: { query: { q: "qa", status: "CLOSED", pageSize: 8 } } }],
  ["useVendorIdentity", () => q.useVendorIdentity("v1"), "/vendors/{id}/identity", { params: { path: { id: "v1" } } }],
  ["useVendorVerification", () => q.useVendorVerification("v1"), "/vendors/{id}/verification", { params: { path: { id: "v1" } } }],
  ["useVendorVerificationEvents", () => q.useVendorVerificationEvents("v1", 2), "/vendors/{id}/verification/events", { params: { path: { id: "v1" }, query: { page: 2, pageSize: 10 } } }],
  ["useVendorDocRequests", () => q.useVendorDocRequests("v1"), "/vendors/{vendorId}/document-requests", { params: { path: { vendorId: "v1" }, query: { pageSize: 50 } } }],
  ["useVendorDocRequestHistory", () => q.useVendorDocRequestHistory("v1", 2), "/vendors/{vendorId}/document-requests/history", { params: { path: { vendorId: "v1" }, query: { page: 2, pageSize: 10 } } }],
  ["useVendorAgreementVersions", () => q.useVendorAgreementVersions("v1", 1), "/vendors/{id}/agreements", { params: { path: { id: "v1" }, query: { page: 1, pageSize: 10 } } }],
  ["useVisibilityRanking", () => q.useVisibilityRanking(1, true), "/vendor-visibility/ranking", { params: { query: { page: 1, pageSize: 20 } } }],
  ["useVendorOnboarding", () => q.useVendorOnboarding({ page: 1, pageSize: 20 }), "/vendor-onboarding", { params: { query: { page: 1, pageSize: 20 } } }],
  ["useVendorOnboardingDetail", () => q.useVendorOnboardingDetail("v1"), "/vendor-onboarding/{vendorId}", { params: { path: { vendorId: "v1" } } }],
  ["useVendorOnboardingTimeline", () => q.useVendorOnboardingTimeline("v1", { page: 1, pageSize: 10 }), "/vendor-onboarding/{vendorId}/timeline", { params: { path: { vendorId: "v1" }, query: { page: 1, pageSize: 10 } } }],
];

describe("read hooks", () => {
  it.each(reads)("%s calls its endpoint with the exact params", async (_name, hook, path, options) => {
    const { result } = setup(hook as () => { isSuccess: boolean });
    await waitFor(() => expect((result.current as { isSuccess: boolean }).isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith(path, options);
  });

  it("does not ask for what is disabled", async () => {
    setup(() => q.useManagerOptions(false));
    setup(() => q.useVendorDrafts(false));
    setup(() => q.useVisibilityRanking(1, false));
    setup(() => q.useVendorStatement(undefined, { page: 1, pageSize: 20 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("turns a failed read into an ApiError with the API's sentence and status", async () => {
    api.GET.mockResolvedValue(fail(404, "Vendor not found."));
    const { result } = setup(() => q.useVendor("gone"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect((result.current.error as ApiError).status).toBe(404);
    expect(result.current.error?.message).toBe("Vendor not found.");
  });
});

type Run = { hook: () => { mutateAsync: (v: never) => Promise<unknown> }; arg: unknown; method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; options?: unknown };
const body = { name: "Deepa Staffing" } as never;
const writes: [string, Run][] = [
  ["useCreateVendor", { hook: () => q.useCreateVendor(), arg: body, method: "POST", path: "/vendors", options: { body } }],
  ["useSaveVendorDraft (new)", { hook: () => q.useSaveVendorDraft(), arg: { id: null, body }, method: "POST", path: "/vendors/drafts", options: { body } }],
  ["useSaveVendorDraft (existing)", { hook: () => q.useSaveVendorDraft(), arg: { id: "d1", body }, method: "PUT", path: "/vendors/drafts/{id}", options: { params: { path: { id: "d1" } }, body } }],
  ["useIssueVendorDraftLink", { hook: () => q.useIssueVendorDraftLink(), arg: "d1", method: "POST", path: "/vendors/drafts/{id}/link", options: { params: { path: { id: "d1" } } } }],
  ["useRevokeVendorDraftLink", { hook: () => q.useRevokeVendorDraftLink(), arg: "d1", method: "POST", path: "/vendors/drafts/{id}/link/revoke", options: { params: { path: { id: "d1" } } } }],
  ["useDiscardVendorDraft", { hook: () => q.useDiscardVendorDraft(), arg: "d1", method: "POST", path: "/vendors/drafts/{id}/discard", options: { params: { path: { id: "d1" } } } }],
  ["useResumeVendorDraft (token)", { hook: () => q.useResumeVendorDraft(), arg: { token: "tok" }, method: "POST", path: "/vendors/drafts/resume", options: { body: { token: "tok" } } }],
  ["useResumeVendorDraft (id)", { hook: () => q.useResumeVendorDraft(), arg: { id: "d1" }, method: "GET", path: "/vendors/drafts/{id}", options: { params: { path: { id: "d1" } } } }],
  ["useSubmitVendorDraft", { hook: () => q.useSubmitVendorDraft(), arg: { id: "d1", body }, method: "POST", path: "/vendors/drafts/{id}/submit", options: { params: { path: { id: "d1" } }, body } }],
  ["useUpdateVendor", { hook: () => q.useUpdateVendor(), arg: { id: "v1", body }, method: "PATCH", path: "/vendors/{id}", options: { params: { path: { id: "v1" } }, body } }],
  ["useArchiveVendor", { hook: () => q.useArchiveVendor(), arg: "v1", method: "POST", path: "/vendors/{id}/archive", options: { params: { path: { id: "v1" } } } }],
  ["useCreateVendorLogin", { hook: () => q.useCreateVendorLogin("v1"), arg: { email: "a@b.c", password: "long-enough" }, method: "POST", path: "/vendors/{id}/login", options: { params: { path: { id: "v1" } }, body: { email: "a@b.c", password: "long-enough" } } }],
  ["useDownloadVendorAgreement", { hook: () => q.useDownloadVendorAgreement("v1"), arg: undefined, method: "GET", path: "/vendors/{id}/agreement", options: { params: { path: { id: "v1" } }, parseAs: "blob" } }],
  ["useShareRequirement", { hook: () => q.useShareRequirement("v1"), arg: "r1", method: "POST", path: "/vendors/{id}/requirements", options: { params: { path: { id: "v1" } }, body: { requirementId: "r1" } } }],
  ["useUnshareRequirement", { hook: () => q.useUnshareRequirement("v1"), arg: "r1", method: "DELETE", path: "/vendors/{id}/requirements/{requirementId}", options: { params: { path: { id: "v1", requirementId: "r1" } } } }],
  ["useResetVendorLogin", { hook: () => q.useResetVendorLogin("v1"), arg: "new-password", method: "POST", path: "/vendors/{id}/login/reset", options: { params: { path: { id: "v1" } }, body: { password: "new-password" } } }],
  ["useSwitchVendorSeat (off)", { hook: () => q.useSwitchVendorSeat("v1"), arg: { seatId: "s1", off: true }, method: "POST", path: "/vendors/{vendorId}/seats/{seatId}/disable", options: { params: { path: { vendorId: "v1", seatId: "s1" } } } }],
  ["useSwitchVendorSeat (on)", { hook: () => q.useSwitchVendorSeat("v1"), arg: { seatId: "s1", off: false }, method: "POST", path: "/vendors/{vendorId}/seats/{seatId}/enable", options: { params: { path: { vendorId: "v1", seatId: "s1" } } } }],
  ["useResetVendorSeat", { hook: () => q.useResetVendorSeat("v1"), arg: { seatId: "s1", password: "new-password" }, method: "POST", path: "/vendors/{vendorId}/seats/{seatId}/password", options: { params: { path: { vendorId: "v1", seatId: "s1" } }, body: { password: "new-password" } } }],
  ["useSuspendVendor", { hook: () => q.useSuspendVendor("v1"), arg: "Fraud", method: "POST", path: "/vendors/{id}/suspend", options: { params: { path: { id: "v1" } }, body: { reason: "Fraud" } } }],
  ["useReinstateVendor", { hook: () => q.useReinstateVendor("v1"), arg: "Cleared", method: "POST", path: "/vendors/{id}/reinstate", options: { params: { path: { id: "v1" } }, body: { reason: "Cleared" } } }],
  ["useReviewVendorTicket (note)", { hook: () => q.useReviewVendorTicket(), arg: { id: "t1", note: "Looking" }, method: "POST", path: "/vendor-tickets/{id}/review", options: { params: { path: { id: "t1" } }, body: { note: "Looking" } } }],
  ["useReviewVendorTicket (no note)", { hook: () => q.useReviewVendorTicket(), arg: { id: "t1" }, method: "POST", path: "/vendor-tickets/{id}/review", options: { params: { path: { id: "t1" } }, body: { note: null } } }],
  ["useResolveVendorTicket", { hook: () => q.useResolveVendorTicket(), arg: { id: "t1", outcome: "RESOLVED", note: "Paid" }, method: "POST", path: "/vendor-tickets/{id}/resolve", options: { params: { path: { id: "t1" } }, body: { outcome: "RESOLVED", note: "Paid" } } }],
  ["useDownloadVendorTicketEvidence", { hook: () => q.useDownloadVendorTicketEvidence(), arg: { id: "t1", evidenceId: "e1" }, method: "GET", path: "/vendor-tickets/{id}/evidence/{evidenceId}", options: { params: { path: { id: "t1", evidenceId: "e1" } }, parseAs: "blob" } }],
  ["useVendorStatementExport", { hook: () => q.useVendorStatementExport("v1"), arg: { from: "2026-11-01", to: "2026-11-30" }, method: "GET", path: "/vendors/{id}/statement/export", options: { params: { path: { id: "v1" }, query: { from: "2026-11-01", to: "2026-11-30" } }, parseAs: "blob" } }],
  ["useVerifyVendorDocument", { hook: () => q.useVerifyVendorDocument("v1"), arg: { kind: "PAN", note: "ok" }, method: "POST", path: "/vendors/{id}/documents/{kind}/verify", options: { params: { path: { id: "v1", kind: "PAN" } }, body: { note: "ok" } } }],
  ["useReportVendorDocumentChange", { hook: () => q.useReportVendorDocumentChange("v1"), arg: { kind: "PAN", note: null }, method: "POST", path: "/vendors/{id}/documents/{kind}/change", options: { params: { path: { id: "v1", kind: "PAN" } }, body: { note: null } } }],
  ["useSetVendorDocumentSchedule", { hook: () => q.useSetVendorDocumentSchedule("v1"), arg: { kind: "PAN", reviewIntervalDays: 90, expiresOn: "2027-01-01" }, method: "PUT", path: "/vendors/{id}/documents/{kind}/schedule", options: { params: { path: { id: "v1", kind: "PAN" } }, body: { reviewIntervalDays: 90, expiresOn: "2027-01-01" } } }],
  ["useSendBroadcast", { hook: () => q.useSendBroadcast(), arg: body, method: "POST", path: "/vendor-broadcasts", options: { body } }],
  ["useUpdateVendorIdentity", { hook: () => q.useUpdateVendorIdentity("v1"), arg: body, method: "PATCH", path: "/vendors/{id}/identity", options: { params: { path: { id: "v1" } }, body } }],
  ["useRevealVendorIdentity", { hook: () => q.useRevealVendorIdentity("v1"), arg: "PAN", method: "POST", path: "/vendors/{id}/identity/reveal", options: { params: { path: { id: "v1" } }, body: { field: "PAN" } } }],
  ["useDecideVendorStep", { hook: () => q.useDecideVendorStep("v1"), arg: body, method: "POST", path: "/vendors/{id}/verification/steps", options: { params: { path: { id: "v1" } }, body } }],
  ["useApproveVendor", { hook: () => q.useApproveVendor("v1"), arg: null, method: "POST", path: "/vendors/{id}/verification/approve", options: { params: { path: { id: "v1" } }, body: { note: null } } }],
  ["useRejectVendor", { hook: () => q.useRejectVendor("v1"), arg: "Bad PAN", method: "POST", path: "/vendors/{id}/verification/reject", options: { params: { path: { id: "v1" } }, body: { reason: "Bad PAN" } } }],
  ["useReopenVendor", { hook: () => q.useReopenVendor("v1"), arg: "Fixed", method: "POST", path: "/vendors/{id}/verification/reopen", options: { params: { path: { id: "v1" } }, body: { reason: "Fixed" } } }],
  ["useAddVendorAgreement", { hook: () => q.useAddVendorAgreement("v1"), arg: body, method: "POST", path: "/vendors/{id}/agreements", options: { params: { path: { id: "v1" } }, body } }],
  ["useVoidVendorAgreement", { hook: () => q.useVoidVendorAgreement("v1"), arg: { agreementId: "a1", reason: "Wrong" }, method: "POST", path: "/vendors/{id}/agreements/{agreementId}/void", options: { params: { path: { id: "v1", agreementId: "a1" } }, body: { reason: "Wrong" } } }],
  ["useDownloadVersionPdf", { hook: () => q.useDownloadVersionPdf("v1"), arg: "a1", method: "GET", path: "/vendors/{id}/agreements/{agreementId}/file", options: { params: { path: { id: "v1", agreementId: "a1" } }, parseAs: "blob" } }],
  ["useDownloadDocRequestFile", { hook: () => q.useDownloadDocRequestFile("v1"), arg: { id: "d1", fileId: "f1" }, method: "GET", path: "/vendors/{vendorId}/document-requests/{id}/files/{fileId}", options: { params: { path: { vendorId: "v1", id: "d1", fileId: "f1" } }, parseAs: "blob" } }],
];

describe("write hooks", () => {
  it.each(writes)("%s sends the exact request", async (_name, run) => {
    const { result } = setup(run.hook);
    await act(async () => {
      await result.current.mutateAsync(run.arg as never);
    });
    expect(api[run.method]).toHaveBeenCalledWith(run.path, run.options);
  });

  it("shows the API's 402, 403 and 409 sentences as ApiError", async () => {
    for (const [status, message] of [[402, "Plan limit reached."], [403, "Not allowed."], [409, "Already done."]] as const) {
      api.POST.mockResolvedValueOnce(fail(status, message));
      const { result } = setup(() => q.useSuspendVendor("v1"));
      let error: unknown;
      await act(async () => {
        error = await result.current.mutateAsync("Fraud").catch((e: unknown) => e);
      });
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(status);
      expect((error as ApiError).message).toBe(message);
    }
  });

  it("refreshes drafts and the onboarding tracker after a draft write, and candidates after an archive", async () => {
    const draft = setup(() => q.useDiscardVendorDraft());
    const spy = vi.spyOn(draft.client, "invalidateQueries");
    await act(async () => {
      await draft.result.current.mutateAsync("d1");
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendors", "drafts"] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendors", "onboarding"] });
    const archive = setup(() => q.useArchiveVendor());
    const archiveSpy = vi.spyOn(archive.client, "invalidateQueries");
    await act(async () => {
      await archive.result.current.mutateAsync("v1");
    });
    expect(archiveSpy).toHaveBeenCalledWith({ queryKey: ["candidates"] });
  });

  it("uploads the agreement and a version PDF as multipart", async () => {
    const file = new File(["%PDF"], "agreement.pdf", { type: "application/pdf" });
    const agreement = setup(() => q.useUploadVendorAgreement("v1"));
    await act(async () => {
      await agreement.result.current.mutateAsync(file);
    });
    const [path, options] = api.PUT.mock.calls[0] as [string, { bodySerializer: () => FormData }];
    expect(path).toBe("/vendors/{id}/agreement");
    expect(options.bodySerializer().get("file")).toBe(file);
    const version = setup(() => q.useUploadVersionPdf("v1"));
    await act(async () => {
      await version.result.current.mutateAsync({ agreementId: "a1", file });
    });
    const [versionPath, versionOptions] = api.PUT.mock.calls[1] as [string, { bodySerializer: () => FormData }];
    expect(versionPath).toBe("/vendors/{id}/agreements/{agreementId}/file");
    expect(versionOptions.bodySerializer().get("file")).toBe(file);
    const evidence = setup(() => q.useUploadVendorTicketEvidence());
    await act(async () => {
      await evidence.result.current.mutateAsync({ id: "t1", file });
    });
    const [evidencePath, evidenceOptions] = api.POST.mock.calls[0] as [string, { bodySerializer: () => FormData }];
    expect(evidencePath).toBe("/vendor-tickets/{id}/evidence");
    expect(evidenceOptions.bodySerializer().get("file")).toBe(file);
  });

  it.each([
    ["comment", "/vendors/{vendorId}/document-requests/{id}/comment", { comment: "Hi" }],
    ["request-correction", "/vendors/{vendorId}/document-requests/{id}/request-correction", { comment: "Hi" }],
    ["accept", "/vendors/{vendorId}/document-requests/{id}/accept", { comment: "Hi" }],
    ["cancel", "/vendors/{vendorId}/document-requests/{id}/cancel", { comment: "Hi" }],
  ] as const)("document request step %s posts to its own route", async (step, path, requestBody) => {
    const { result } = setup(() => q.useDocRequestWrite("v1"));
    await act(async () => {
      await result.current.step.mutateAsync({ id: "d1", step, comment: "Hi" });
    });
    expect(api.POST).toHaveBeenCalledWith(path, { params: { path: { vendorId: "v1", id: "d1" } }, body: requestBody });
  });

  it("sends an empty comment for comment and correction steps without text, and null for accept and cancel", async () => {
    const { result } = setup(() => q.useDocRequestWrite("v1"));
    await act(async () => {
      await result.current.step.mutateAsync({ id: "d1", step: "comment", comment: null });
      await result.current.step.mutateAsync({ id: "d1", step: "request-correction", comment: null });
      await result.current.step.mutateAsync({ id: "d1", step: "accept", comment: null });
      await result.current.step.mutateAsync({ id: "d1", step: "cancel", comment: null });
    });
    const bodies = api.POST.mock.calls.map((call) => (call[1] as { body: unknown }).body);
    expect(bodies).toEqual([{ comment: "" }, { comment: "" }, { comment: null }, { comment: null }]);
  });

  it("creates a document request", async () => {
    const { result } = setup(() => q.useDocRequestWrite("v1"));
    await act(async () => {
      await result.current.create.mutateAsync({ label: "PAN card" } as never);
    });
    expect(api.POST).toHaveBeenCalledWith("/vendors/{vendorId}/document-requests", { params: { path: { vendorId: "v1" } }, body: { label: "PAN card" } });
  });
});
