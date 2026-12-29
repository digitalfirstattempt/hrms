import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateEarnings } from "@/lib/query-keys";
import type { components, operations } from "@/lib/api/schema";
import { vendorFileForm, type VendorFileUpload } from "@/lib/vendor-file-form";

export type Vendor = components["schemas"]["VendorResponse"];
export type CreateVendorBody = components["schemas"]["CreateVendorDto"];
export type UpdateVendorBody = components["schemas"]["UpdateVendorDto"];
export type CreateVendorLoginBody = components["schemas"]["CreateVendorLoginDto"];
export type VendorPayout = components["schemas"]["VendorPayoutResponse"];
export type VendorDraft = components["schemas"]["VendorDraftResponse"];
export type VendorDraftData = components["schemas"]["VendorDraftData"];
export type SubmitVendorDraftBody = components["schemas"]["SubmitVendorDraftDto"];
export type VendorAgreementTerms = components["schemas"]["VendorAgreementTermsResponse"];
export type SaveVendorDraftBody = components["schemas"]["SaveVendorDraftDto"];
export type VendorListParams = NonNullable<operations["VendorsController_list"]["parameters"]["query"]>;

export type VendorStatementParams = NonNullable<operations["VendorStatementController_statement"]["parameters"]["query"]>;

export type VendorOnboardingParams = NonNullable<operations["VendorOnboardingController_list"]["parameters"]["query"]>;
export type VendorOnboardingTimelineParams = NonNullable<operations["VendorOnboardingController_timeline"]["parameters"]["query"]>;
export type VendorOnboardingItem = components["schemas"]["VendorOnboardingItem"];
export type VendorOnboardingDetail = components["schemas"]["VendorOnboardingDetail"];

export type VendorPerformanceParams = NonNullable<operations["VendorsController_performanceList"]["parameters"]["query"]>;

/** Every key of this module starts with the slug, so one invalidation refreshes the list and the open vendor. */
const VENDORS = "vendors";

/** Shared requirements shown at once in the vendor sheet. */
const REQUIREMENTS_PAGE_SIZE = 5;

/** A draft write changes the Drafts list and the onboarding tracker (open drafts are its Draft rows, T-878). */
function refreshDrafts(queryClient: QueryClient) {
  return Promise.all([queryClient.invalidateQueries({ queryKey: [VENDORS, "drafts"] }), queryClient.invalidateQueries({ queryKey: [VENDORS, "onboarding"] })]);
}

/** One page of vendors (`GET /vendors`). The previous page stays on screen while the next loads. */
export function useVendors(params: VendorListParams) {
  return useQuery({
    queryKey: [VENDORS, "list", params],
    queryFn: () => unwrap(api.GET("/vendors", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of vendor performance (`GET /vendors/performance`, T-703): the same filters as the list. */
export function useVendorPerformance(params: VendorPerformanceParams) {
  return useQuery({
    queryKey: [VENDORS, "performance", params],
    queryFn: () => unwrap(api.GET("/vendors/performance", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Shown at once in the vendor sheet's Payouts section. */
const PAYOUTS_PAGE_SIZE = 5;

/** One page of one vendor's payouts, latest due day first, with its totals (`GET /vendor-payouts?vendorId=`, T-702). */
export function useVendorPayouts(vendorId: string, page: number) {
  return useQuery({
    queryKey: [VENDORS, "payouts", vendorId, page],
    queryFn: () => unwrap(api.GET("/vendor-payouts", { params: { query: { vendorId, page, pageSize: PAYOUTS_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** One vendor (`GET /vendors/:id`); archived vendors still load. */
export function useVendor(id: string) {
  return useQuery({
    queryKey: [VENDORS, "detail", id],
    queryFn: () => unwrap(api.GET("/vendors/{id}", { params: { path: { id } } })),
  });
}

/** The vendor's submission caps and what it holds against them (`GET /vendors/:id/caps`, T-880). */
export function useVendorCaps(id: string) {
  return useQuery({
    queryKey: [VENDORS, "caps", id],
    queryFn: () => unwrap(api.GET("/vendors/{id}/caps", { params: { path: { id } } })),
  });
}

/**
 * Active Managers the Owner can hand a vendor to (`GET /employees?role=MANAGER`, active only).
 * One page of `MAX_PAGE_SIZE` covers the agency; only the Owner calls it.
 */
export function useManagerOptions(enabled: boolean) {
  return useQuery({
    queryKey: [VENDORS, "managers"],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: { role: "MANAGER", pageSize: MAX_PAGE_SIZE } } })),
    enabled,
  });
}

export function useCreateVendor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateVendorBody) => unwrap(api.POST("/vendors", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/** The caller's open add-vendor drafts, latest save first (`GET /vendors/drafts`, T-875). */
export function useVendorDrafts(enabled: boolean) {
  return useQuery({
    queryKey: [VENDORS, "drafts"],
    queryFn: () => unwrap(api.GET("/vendors/drafts", { params: { query: { state: "OPEN", pageSize: MAX_PAGE_SIZE } } })),
    enabled,
  });
}

/** Creates (no `id`) or updates a draft. The saved draft is returned; drafts are not vendors, so the vendor list stays as it is. */
export function useSaveVendorDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: SaveVendorDraftBody }) =>
      id === null ? unwrap(api.POST("/vendors/drafts", { body })) : unwrap(api.PUT("/vendors/drafts/{id}", { params: { path: { id } }, body })),
    onSuccess: () => refreshDrafts(queryClient),
  });
}

/** Makes a new resume link (an earlier one stops working). The token is in the response once. */
export function useIssueVendorDraftLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/vendors/drafts/{id}/link", { params: { path: { id } } })),
    onSuccess: () => refreshDrafts(queryClient),
  });
}

export function useRevokeVendorDraftLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/vendors/drafts/{id}/link/revoke", { params: { path: { id } } })),
    onSuccess: () => refreshDrafts(queryClient),
  });
}

export function useDiscardVendorDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/vendors/drafts/{id}/discard", { params: { path: { id } } })),
    onSuccess: () => refreshDrafts(queryClient),
  });
}

/**
 * Opens a draft to carry on with: by the token of a resume link (`POST /vendors/drafts/resume`, T-875) or by the id of a
 * draft the caller can already see in a list, such as a Draft row of the onboarding tracker (`GET /vendors/drafts/:id`,
 * T-1261, D-651). The API scopes both: a Manager reaches only their own drafts.
 */
export function useResumeVendorDraft() {
  return useMutation({
    mutationFn: (draft: { token: string } | { id: string }) =>
      "token" in draft ? unwrap(api.POST("/vendors/drafts/resume", { body: { token: draft.token } })) : unwrap(api.GET("/vendors/drafts/{id}", { params: { path: { id: draft.id } } })),
  });
}

/** One open draft by id for `/vendors/new?draft=<id>` (`GET /vendors/drafts/:id`, scoped by the API like the resume above). */
export function useVendorDraft(id: string | null) {
  return useQuery({
    queryKey: [VENDORS, "drafts", "detail", id],
    queryFn: () => unwrap(api.GET("/vendors/drafts/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== null,
  });
}

/** Adds the vendor from the wizard's last step and ends its draft in one request. */
export function useSubmitVendorDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: SubmitVendorDraftBody }) => unwrap(api.POST("/vendors/drafts/{id}/submit", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

export function useUpdateVendor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateVendorBody }) => unwrap(api.PATCH("/vendors/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/** Archives a vendor (`POST /vendors/:id/archive`). There is no unarchive. */
export function useArchiveVendor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/vendors/{id}/archive", { params: { path: { id } } })),
    // Candidates show their vendor, so their cached lists refresh too.
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: [VENDORS] }), queryClient.invalidateQueries({ queryKey: ["candidates"] })]),
  });
}

/** Gives the vendor its portal login (`POST /vendors/:id/login`, T-701). One per vendor. */
export function useCreateVendorLogin(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateVendorLoginBody) => unwrap(api.POST("/vendors/{id}/login", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/** Replaces the signed agreement (`PUT /vendors/:id/agreement`, multipart; T-704). */
export function useUploadVendorAgreement(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) =>
      unwrap(
        api.PUT("/vendors/{id}/agreement", {
          params: { path: { id } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/** The signed agreement as a blob (`GET /vendors/:id/agreement`), for a download link. */
export function useDownloadVendorAgreement(id: string) {
  return useMutation({
    mutationFn: () => unwrap(api.GET("/vendors/{id}/agreement", { params: { path: { id } }, parseAs: "blob" })),
  });
}

/** The requirements shared with a vendor (`GET /vendors/:id/requirements`, T-705); Owner and Manager. */
export function useVendorRequirements(id: string, page: number) {
  return useQuery({
    queryKey: [VENDORS, "requirements", id, page],
    queryFn: () => unwrap(api.GET("/vendors/{id}/requirements", { params: { path: { id }, query: { page, pageSize: REQUIREMENTS_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** Open requirements to pick from when sharing a job (`GET /requirements?status=OPEN&q=`), at most a handful at once. */
export function useRequirementOptions(q: string) {
  return useQuery({
    queryKey: [VENDORS, "requirement-options", q],
    queryFn: () => unwrap(api.GET("/requirements", { params: { query: { status: "OPEN", q: q || undefined, page: 1, pageSize: 6 } } })),
  });
}

/** Shares a requirement with the vendor (`POST /vendors/:id/requirements`). */
export function useShareRequirement(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requirementId: string) => unwrap(api.POST("/vendors/{id}/requirements", { params: { path: { id } }, body: { requirementId } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS, "requirements", id] }),
  });
}

/** Stops sharing a requirement with the vendor (`DELETE /vendors/:id/requirements/:requirementId`). */
export function useUnshareRequirement(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requirementId: string) => unwrap(api.DELETE("/vendors/{id}/requirements/{requirementId}", { params: { path: { id, requirementId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS, "requirements", id] }),
  });
}

/** Sets a new password on the vendor's login (`POST /vendors/:id/login/reset`); its open sessions end. */
export function useResetVendorLogin(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => unwrap(api.POST("/vendors/{id}/login/reset", { params: { path: { id } }, body: { password } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

export type VendorSeat = components["schemas"]["VendorSeatResponse"];
export type VendorSeatEvent = components["schemas"]["VendorSeatEventResponse"];

const SEATS_PAGE_SIZE = 5;
const SEAT_EVENTS_PAGE_SIZE = 5;

/** One page of a vendor's recruiter seats (`GET /vendors/:id/seats`, T-1140). Owner and Manager only. */
export function useVendorSeats(vendorId: string, page: number) {
  return useQuery({
    queryKey: [VENDORS, "seats", vendorId, "list", page],
    queryFn: () => unwrap(api.GET("/vendors/{vendorId}/seats", { params: { path: { vendorId }, query: { page, pageSize: SEATS_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the vendor's seat audit trail, newest first (`GET /vendors/:id/seats/events`, T-1140). */
export function useVendorSeatEvents(vendorId: string, page: number) {
  return useQuery({
    queryKey: [VENDORS, "seats", vendorId, "events", page],
    queryFn: () => unwrap(api.GET("/vendors/{vendorId}/seats/events", { params: { path: { vendorId }, query: { page, pageSize: SEAT_EVENTS_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** Switches a seat off or on (`POST /vendors/:id/seats/:seatId/disable|enable`): its sessions end either way. */
export function useSwitchVendorSeat(vendorId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ seatId, off }: { seatId: string; off: boolean }) =>
      unwrap(
        api.POST(off ? "/vendors/{vendorId}/seats/{seatId}/disable" : "/vendors/{vendorId}/seats/{seatId}/enable", {
          params: { path: { vendorId, seatId } },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS, "seats", vendorId] }),
  });
}

/** Sets a new password on a seat (`POST /vendors/:id/seats/:seatId/password`); its open sessions end. */
export function useResetVendorSeat(vendorId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ seatId, password }: { seatId: string; password: string }) =>
      unwrap(api.POST("/vendors/{vendorId}/seats/{seatId}/password", { params: { path: { vendorId, seatId } }, body: { password } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS, "seats", vendorId] }),
  });
}

/** Suspends a vendor (`POST /vendors/:id/suspend`, T-854): its portal access stops at once. */
export function useSuspendVendor(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => unwrap(api.POST("/vendors/{id}/suspend", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/** Lifts a suspension (`POST /vendors/:id/reinstate`, T-854). */
export function useReinstateVendor(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => unwrap(api.POST("/vendors/{id}/reinstate", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/** Shown at once in the vendor sheet's History. */
const STATUS_CHANGES_PAGE_SIZE = 10;

/** The vendor's suspend and reinstate log, newest first (`GET /vendors/:id/status-changes`, T-854). */
export function useVendorStatusChanges(id: string) {
  return useQuery({
    queryKey: [VENDORS, "status-changes", id],
    queryFn: () => unwrap(api.GET("/vendors/{id}/status-changes", { params: { path: { id }, query: { page: 1, pageSize: STATUS_CHANGES_PAGE_SIZE } } })),
  });
}

export type VendorTicket = components["schemas"]["VendorTicketResponse"];
export type VendorTicketListParams = NonNullable<operations["VendorTicketsController_list"]["parameters"]["query"]>;

const TICKETS = [VENDORS, "tickets"] as const;

/** One page of vendor support tickets in the caller's scope (`GET /vendor-tickets`, T-884). */
export function useVendorTickets(params: VendorTicketListParams) {
  return useQuery({
    queryKey: [...TICKETS, "list", params],
    queryFn: () => unwrap(api.GET("/vendor-tickets", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

function useRefreshTickets() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: TICKETS });
}

/** Takes an open ticket into review (`POST /vendor-tickets/:id/review`); the note, if any, is shown to the vendor. */
export function useReviewVendorTicket() {
  const refresh = useRefreshTickets();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string }) =>
      unwrap(api.POST("/vendor-tickets/{id}/review", { params: { path: { id } }, body: { note: note || null } })),
    onSettled: refresh,
  });
}

/** Ends a ticket as resolved or rejected with the note the vendor reads (`POST /vendor-tickets/:id/resolve`). */
export function useResolveVendorTicket() {
  const refresh = useRefreshTickets();
  return useMutation({
    mutationFn: ({ id, outcome, note }: { id: string; outcome: "RESOLVED" | "REJECTED"; note: string }) =>
      unwrap(api.POST("/vendor-tickets/{id}/resolve", { params: { path: { id } }, body: { outcome, note } })),
    onSettled: refresh,
  });
}

/** Adds an evidence file (`POST /vendor-tickets/:id/evidence`, multipart). */
export function useUploadVendorTicketEvidence() {
  const refresh = useRefreshTickets();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      unwrap(
        api.POST("/vendor-tickets/{id}/evidence", {
          params: { path: { id } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSettled: refresh,
  });
}

/** An evidence file as a blob (`GET /vendor-tickets/:id/evidence/:evidenceId`), for a download link. */
export function useDownloadVendorTicketEvidence() {
  return useMutation({
    mutationFn: ({ id, evidenceId }: { id: string; evidenceId: string }) =>
      unwrap(api.GET("/vendor-tickets/{id}/evidence/{evidenceId}", { params: { path: { id, evidenceId } }, parseAs: "blob" })),
  });
}

/** One page of a vendor's statement (`GET /vendors/:id/statement`, T-853): lines with a running balance, totals over the range. */
export function useVendorStatement(vendorId: string | undefined, params: VendorStatementParams) {
  return useQuery({
    queryKey: [VENDORS, "statement", vendorId, params],
    queryFn: () => unwrap(api.GET("/vendors/{id}/statement", { params: { path: { id: vendorId as string }, query: params } })),
    enabled: Boolean(vendorId),
    placeholderData: keepPreviousData,
  });
}

/** The statement's CSV for a range (`GET /vendors/:id/statement/export`, T-853): the file as a blob, saved by the caller. */
export function useVendorStatementExport(vendorId: string) {
  return useMutation({
    mutationFn: (params: Pick<VendorStatementParams, "from" | "to">) =>
      unwrap(api.GET("/vendors/{id}/statement/export", { params: { path: { id: vendorId }, query: params }, parseAs: "blob" })),
  });
}

export type VendorDocument = components["schemas"]["VendorDocumentResponse"];
export type VendorDocumentKind = VendorDocument["kind"];

/** Shown at once in the document history. */
const DOCUMENT_EVENTS_PAGE_SIZE = 5;

/** The vendor's four documents with their review state (`GET /vendors/:id/documents`, T-885). */
export function useVendorDocuments(id: string) {
  return useQuery({
    queryKey: [VENDORS, "documents", id],
    queryFn: () => unwrap(api.GET("/vendors/{id}/documents", { params: { path: { id } } })),
  });
}

/** The latest re-verifications, reported changes and schedule changes of the vendor's documents. */
export function useVendorDocumentEvents(id: string) {
  return useQuery({
    queryKey: [VENDORS, "documents", id, "events"],
    queryFn: () => unwrap(api.GET("/vendors/{id}/documents/events", { params: { path: { id }, query: { page: 1, pageSize: DOCUMENT_EVENTS_PAGE_SIZE } } })),
  });
}

/** Marks a document re-verified (`POST /vendors/:id/documents/:kind/verify`). */
export function useVerifyVendorDocument(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { kind: VendorDocumentKind; note?: string | null }) =>
      unwrap(api.POST("/vendors/{id}/documents/{kind}/verify", { params: { path: { id, kind: v.kind } }, body: { note: v.note } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/** Records a changed detail, which makes the document due today (`POST /vendors/:id/documents/:kind/change`). */
export function useReportVendorDocumentChange(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { kind: VendorDocumentKind; note?: string | null }) =>
      unwrap(api.POST("/vendors/{id}/documents/{kind}/change", { params: { path: { id, kind: v.kind } }, body: { note: v.note } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/** Sets a document's review interval and expiry day (`PUT /vendors/:id/documents/:kind/schedule`). */
export function useSetVendorDocumentSchedule(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { kind: VendorDocumentKind; reviewIntervalDays?: number; expiresOn?: string | null }) =>
      unwrap(
        api.PUT("/vendors/{id}/documents/{kind}/schedule", {
          params: { path: { id, kind: v.kind } },
          body: { reviewIntervalDays: v.reviewIntervalDays, expiresOn: v.expiresOn },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

export type VendorBroadcast = components["schemas"]["VendorBroadcastSummary"];
export type VendorBroadcastRecipient = components["schemas"]["VendorBroadcastRecipient"];
export type CreateBroadcastBody = components["schemas"]["CreateVendorBroadcastDto"];
export type BroadcastListParams = NonNullable<operations["VendorBroadcastsController_list"]["parameters"]["query"]>;
export type BroadcastRecipientParams = NonNullable<operations["VendorBroadcastsController_recipients"]["parameters"]["query"]>;

const BROADCASTS = [VENDORS, "broadcasts"] as const;

/** One page of vendor broadcasts in the caller's scope (`GET /vendor-broadcasts`, T-890). */
export function useVendorBroadcasts(params: BroadcastListParams) {
  return useQuery({
    queryKey: [...BROADCASTS, "list", params],
    queryFn: () => unwrap(api.GET("/vendor-broadcasts", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Who got one broadcast and who has opened it (`GET /vendor-broadcasts/:id/recipients`). */
export function useBroadcastRecipients(id: string, params: BroadcastRecipientParams) {
  return useQuery({
    queryKey: [...BROADCASTS, "recipients", id, params],
    queryFn: () => unwrap(api.GET("/vendor-broadcasts/{id}/recipients", { params: { path: { id }, query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Sends a broadcast (`POST /vendor-broadcasts`); the sender is the session user. */
export function useSendBroadcast() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateBroadcastBody) => unwrap(api.POST("/vendor-broadcasts", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BROADCASTS }),
  });
}

/** Jobs to announce: open ones for a new or updated job, closed ones for a closure (`GET /requirements?status=`, a small page at a time with the next page on scroll, T-2444b). */
export function useBroadcastJobs(q: string, status: "OPEN" | "CLOSED") {
  return useInfiniteQuery({
    queryKey: ["requirement-picker", "broadcast", status, q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/requirements", { params: { query: { q: q || undefined, status, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** Active vendors to tick for a broadcast (`GET /vendors`, a small page at a time with the next page on scroll, T-2444b). */
export function useBroadcastVendors(q: string) {
  return useInfiniteQuery({
    queryKey: [VENDORS, "broadcast-options", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/vendors", { params: { query: { q: q || undefined, status: "ACTIVE", page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

export type VendorIdentity = components["schemas"]["VendorIdentityResponse"];
export type UpdateVendorIdentityBody = components["schemas"]["UpdateVendorIdentityDto"];
export type VendorVerification = components["schemas"]["VendorVerificationResponse"];

/** The vendor's identity and bank details, masked (`GET /vendors/:id/identity`, T-846, D-294). */
export function useVendorIdentity(id: string) {
  return useQuery({
    queryKey: [VENDORS, "identity", id],
    queryFn: () => unwrap(api.GET("/vendors/{id}/identity", { params: { path: { id } } })),
  });
}

export function useUpdateVendorIdentity(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateVendorIdentityBody) => unwrap(api.PATCH("/vendors/{id}/identity", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/**
 * One plain value (`POST /vendors/:id/identity/reveal`, logged by the API). A mutation with `gcTime: 0`: the value is never in
 * the query cache, only in the component that shows it.
 */
export function useRevealVendorIdentity(id: string) {
  return useMutation({
    gcTime: 0,
    mutationFn: (field: components["schemas"]["RevealVendorIdentityDto"]["field"]) =>
      unwrap(api.POST("/vendors/{id}/identity/reveal", { params: { path: { id } }, body: { field } })),
  });
}

/** The onboarding review: stage and the three steps (`GET /vendors/:id/verification`, T-846, D-295). */
export function useVendorVerification(id: string) {
  return useQuery({
    queryKey: [VENDORS, "verification", id],
    queryFn: () => unwrap(api.GET("/vendors/{id}/verification", { params: { path: { id } } })),
  });
}

/** Shown at once in the review log. */
const VERIFICATION_EVENTS_PAGE_SIZE = 10;

export function useVendorVerificationEvents(id: string, page: number) {
  return useQuery({
    queryKey: [VENDORS, "verification-events", id, page],
    queryFn: () => unwrap(api.GET("/vendors/{id}/verification/events", { params: { path: { id }, query: { page, pageSize: VERIFICATION_EVENTS_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** A review write refreshes the vendor, its list row and the review (every key starts with the slug). */
function useRefreshVendors() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [VENDORS] });
}

export function useDecideVendorStep(id: string) {
  const refresh = useRefreshVendors();
  return useMutation({
    mutationFn: (body: components["schemas"]["DecideVendorStepDto"]) =>
      unwrap(api.POST("/vendors/{id}/verification/steps", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

export function useApproveVendor(id: string) {
  const refresh = useRefreshVendors();
  return useMutation({
    mutationFn: (note: string | null) => unwrap(api.POST("/vendors/{id}/verification/approve", { params: { path: { id } }, body: { note } })),
    onSuccess: refresh,
  });
}

export function useRejectVendor(id: string) {
  const refresh = useRefreshVendors();
  return useMutation({
    mutationFn: (reason: string) => unwrap(api.POST("/vendors/{id}/verification/reject", { params: { path: { id } }, body: { reason } })),
    onSuccess: refresh,
  });
}

export function useReopenVendor(id: string) {
  const refresh = useRefreshVendors();
  return useMutation({
    mutationFn: (reason: string) => unwrap(api.POST("/vendors/{id}/verification/reopen", { params: { path: { id } }, body: { reason } })),
    onSuccess: refresh,
  });
}

export type VendorDocRequest = components["schemas"]["VendorDocRequestResponse"];
export type CreateVendorDocRequestBody = components["schemas"]["CreateVendorDocRequestDto"];

/** Requests shown at once in a vendor's sheet; the API allows at most 20 open ones, so one page holds them. */
const DOC_REQUESTS_PAGE_SIZE = 50;
const DOC_HISTORY_PAGE_SIZE = 10;

/** A vendor's document requests (`GET /vendors/:vendorId/document-requests`, T-877). */
export function useVendorDocRequests(vendorId: string) {
  return useQuery({
    queryKey: [VENDORS, "doc-requests", vendorId],
    queryFn: () => unwrap(api.GET("/vendors/{vendorId}/document-requests", { params: { path: { vendorId }, query: { pageSize: DOC_REQUESTS_PAGE_SIZE } } })),
  });
}

/** The vendor's whole document history, newest first, a page at a time. */
export function useVendorDocRequestHistory(vendorId: string, page: number) {
  return useQuery({
    queryKey: [VENDORS, "doc-request-history", vendorId, page],
    queryFn: () => unwrap(api.GET("/vendors/{vendorId}/document-requests/history", { params: { path: { vendorId }, query: { page, pageSize: DOC_HISTORY_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

export type DocRequestStep = "comment" | "request-correction" | "accept" | "cancel";

/**
 * A staff write on a document request. It refreshes every vendors key: the review's approve button depends on the open
 * requests, and the history and the list change too.
 */
export function useDocRequestWrite(vendorId: string) {
  const refresh = useRefreshVendors();
  return {
    create: useMutation({
      mutationFn: (body: CreateVendorDocRequestBody) => unwrap(api.POST("/vendors/{vendorId}/document-requests", { params: { path: { vendorId } }, body })),
      onSuccess: refresh,
    }),
    step: useMutation({
      mutationFn: ({ id, step, comment }: { id: string; step: DocRequestStep; comment: string | null }) => {
        const params = { params: { path: { vendorId, id } } };
        if (step === "comment") return unwrap(api.POST("/vendors/{vendorId}/document-requests/{id}/comment", { ...params, body: { comment: comment ?? "" } }));
        if (step === "request-correction") return unwrap(api.POST("/vendors/{vendorId}/document-requests/{id}/request-correction", { ...params, body: { comment: comment ?? "" } }));
        if (step === "accept") return unwrap(api.POST("/vendors/{vendorId}/document-requests/{id}/accept", { ...params, body: { comment } }));
        return unwrap(api.POST("/vendors/{vendorId}/document-requests/{id}/cancel", { ...params, body: { comment } }));
      },
      onSuccess: refresh,
    }),
  };
}

/** One version of a request's file as a blob, for a download link. */
export function useDownloadDocRequestFile(vendorId: string) {
  return useMutation({
    mutationFn: ({ id, fileId }: { id: string; fileId: string }) =>
      unwrap(api.GET("/vendors/{vendorId}/document-requests/{id}/files/{fileId}", { params: { path: { vendorId, id, fileId } }, parseAs: "blob" })),
  });
}


export type VendorAgreementVersion = components["schemas"]["VendorAgreementVersionResponse"];
export type VendorAgreementBody = components["schemas"]["CreateVendorAgreementDto"];

const AGREEMENT_PAGE_SIZE = 10;

/** One page of the vendor's commercial agreement versions, latest first (`GET /vendors/:id/agreements`, T-847). */
export function useVendorAgreementVersions(id: string, page: number) {
  return useQuery({
    queryKey: [VENDORS, "agreements", id, page],
    queryFn: () => unwrap(api.GET("/vendors/{id}/agreements", { params: { path: { id }, query: { page, pageSize: AGREEMENT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** A new agreement version: the payouts raised after it starts, and the forecast, follow it (`POST /vendors/:id/agreements`). */
export function useAddVendorAgreement(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: VendorAgreementBody) => unwrap(api.POST("/vendors/{id}/agreements", { params: { path: { id } }, body })),
    onSuccess: () => invalidateEarnings(queryClient),
  });
}

/** Voids a version that has not started (`POST /vendors/:id/agreements/:agreementId/void`). */
export function useVoidVendorAgreement(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agreementId, reason }: { agreementId: string; reason: string }) =>
      unwrap(api.POST("/vendors/{id}/agreements/{agreementId}/void", { params: { path: { id, agreementId } }, body: { reason } })),
    onSuccess: () => invalidateEarnings(queryClient),
  });
}

/** Attaches or replaces the signed PDF of one version (`PUT /vendors/:id/agreements/:agreementId/file`, multipart; T-1006). */
export function useUploadVersionPdf(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agreementId, file }: { agreementId: string; file: File }) =>
      unwrap(
        api.PUT("/vendors/{id}/agreements/{agreementId}/file", {
          params: { path: { id, agreementId } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS, "agreements", id] }),
  });
}

/** The signed PDF of one version as a blob (`GET /vendors/:id/agreements/:agreementId/file`). */
export function useDownloadVersionPdf(id: string) {
  return useMutation({
    mutationFn: (agreementId: string) => unwrap(api.GET("/vendors/{id}/agreements/{agreementId}/file", { params: { path: { id, agreementId } }, parseAs: "blob" })),
  });
}

/** The vendors by success rate with their tier under the Owner's visibility rule (`GET /vendor-visibility/ranking`, T-883, D-360). Owner and Manager. */
export function useVisibilityRanking(page: number, enabled: boolean) {
  return useQuery({
    queryKey: [VENDORS, "visibility-ranking", page],
    queryFn: () => unwrap(api.GET("/vendor-visibility/ranking", { params: { query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** The onboarding tracker (`GET /vendor-onboarding`, T-878): one page and the count of every state. */
export function useVendorOnboarding(params: VendorOnboardingParams) {
  return useQuery({
    queryKey: [VENDORS, "onboarding", "list", params],
    queryFn: () => unwrap(api.GET("/vendor-onboarding", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One vendor's progress (`GET /vendor-onboarding/:vendorId`). */
export function useVendorOnboardingDetail(vendorId: string) {
  return useQuery({
    queryKey: [VENDORS, "onboarding", "detail", vendorId],
    queryFn: () => unwrap(api.GET("/vendor-onboarding/{vendorId}", { params: { path: { vendorId } } })),
  });
}

/** One vendor's onboarding timeline, newest first (`GET /vendor-onboarding/:vendorId/timeline`). */
export function useVendorOnboardingTimeline(vendorId: string, params: VendorOnboardingTimelineParams) {
  return useQuery({
    queryKey: [VENDORS, "onboarding", "timeline", vendorId, params],
    queryFn: () => unwrap(api.GET("/vendor-onboarding/{vendorId}/timeline", { params: { path: { vendorId }, query: params } })),
    placeholderData: keepPreviousData,
  });
}

export type RecruiterVendorCount = components["schemas"]["RecruiterVendorCount"];

/** The recruiters the caller may map vendors to, with how many vendors each holds (`GET /vendor-recruiters/counts`, T-1902). */
export function useVendorRecruiterOptions(enabled = true) {
  return useQuery({
    queryKey: [VENDORS, "recruiters"],
    enabled,
    queryFn: () => unwrap(api.GET("/vendor-recruiters/counts", { params: { query: { page: 1, pageSize: MAX_PAGE_SIZE } } })),
  });
}

/** Maps a vendor to a recruiter, or takes it off with `null` (`PUT /vendor-recruiters/:vendorId`, T-1902). */
export function useSetVendorRecruiter(vendorId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (recruiterId: string | null) => unwrap(api.PUT("/vendor-recruiters/{vendorId}", { params: { path: { vendorId } }, body: { recruiterId } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

export type VendorCover = components["schemas"]["VendorCoverResponse"];

/** One page of a vendor's recruiter covers, newest first (`GET /vendors/:id/covers`, Owner and Manager, T-2315). */
export function useVendorCovers(vendorId: string, page: number) {
  return useQuery({
    queryKey: [VENDORS, "covers", vendorId, page],
    queryFn: () => unwrap(api.GET("/vendors/{id}/covers", { params: { path: { id: vendorId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Sets up a recruiter cover (`POST /vendors/:id/covers`). A cover that starts today re-maps the vendor, so the module refreshes. */
export function useCreateVendorCover(vendorId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["CreateVendorCoverDto"]) => unwrap(api.POST("/vendors/{id}/covers", { params: { path: { id: vendorId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

/** Ends a recruiter cover now (`POST /vendors/:id/covers/:coverId/cancel`). */
export function useCancelVendorCover(vendorId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (coverId: string) => unwrap(api.POST("/vendors/{id}/covers/{coverId}/cancel", { params: { path: { id: vendorId, coverId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}

export type VendorDocumentRow = components["schemas"]["VendorDocumentRow"];

const ALL_DOCUMENTS_PAGE_SIZE = 10;

/**
 * Every file the vendor has (`GET /vendors/:vendorId/documents/all`, T-2461, D-22461): a page of uploaded files plus the
 * request files and agreement PDFs. Under the vendors slug, so a request step or an agreement upload refreshes it too.
 */
export function useVendorAllDocuments(vendorId: string, page: number, archived: boolean) {
  return useQuery({
    queryKey: [VENDORS, "all-documents", vendorId, page, archived],
    queryFn: () =>
      unwrap(
        api.GET("/vendors/{vendorId}/documents/all", {
          params: { path: { vendorId }, query: { page, pageSize: ALL_DOCUMENTS_PAGE_SIZE, archived: archived || undefined } },
        }),
      ),
    placeholderData: keepPreviousData,
  });
}

/** Uploads a vendor file (`POST /vendors/:vendorId/files`, multipart). */
export function useUploadVendorFile(vendorId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (upload: VendorFileUpload) =>
      unwrap(
        api.POST("/vendors/{vendorId}/files", {
          params: { path: { vendorId } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "", kind: upload.kind, title: upload.title },
          bodySerializer: () => vendorFileForm(upload),
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS, "all-documents", vendorId] }),
  });
}

/** Archives a vendor file (`POST /vendors/:vendorId/files/:fileId/archive`). */
export function useArchiveVendorFile(vendorId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fileId: string) => unwrap(api.POST("/vendors/{vendorId}/files/{fileId}/archive", { params: { path: { vendorId, fileId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS, "all-documents", vendorId] }),
  });
}

/** Any row of the "All documents" list as a blob, through that source's own download route (each logs the read). */
export function useDownloadVendorDocument(vendorId: string) {
  return useMutation({
    mutationFn: (row: VendorDocumentRow) => {
      if (row.source === "FILE") {
        return unwrap(api.GET("/vendors/{vendorId}/files/{fileId}/download", { params: { path: { vendorId, fileId: row.id } }, parseAs: "blob" }));
      }
      if (row.source === "REQUEST" && row.requestId) {
        return unwrap(api.GET("/vendors/{vendorId}/document-requests/{id}/files/{fileId}", { params: { path: { vendorId, id: row.requestId, fileId: row.id } }, parseAs: "blob" }));
      }
      if (row.agreementId) {
        return unwrap(api.GET("/vendors/{id}/agreements/{agreementId}/file", { params: { path: { id: vendorId, agreementId: row.agreementId } }, parseAs: "blob" }));
      }
      return unwrap(api.GET("/vendors/{id}/agreement", { params: { path: { id: vendorId } }, parseAs: "blob" }));
    },
  });
}
