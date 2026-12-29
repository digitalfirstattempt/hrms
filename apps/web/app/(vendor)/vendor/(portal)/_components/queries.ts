import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MAX_PAGE_SIZE, VENDOR_POPUP_NOTIFICATION_KINDS, type VendorTrendPeriod } from "@fa/shared";
import { toast } from "sonner";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { errorMessage, unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { vendorFileForm, type VendorFileUpload } from "@/lib/vendor-file-form";
import { VENDOR_PORTAL } from "@/lib/vendor-session";

export type VendorSubmission = components["schemas"]["VendorSubmissionResponse"];
export type SubmitCandidateBody = components["schemas"]["SubmitCandidateDto"];
/** How many candidates the login has in all, selected and joined (T-2375): from the submissions page, never added up here. */
export type SubmissionCounts = components["schemas"]["VendorSubmissionCounts"];
/** The state and days of a candidate's payout (T-2375); null for a recruiter seat. */
export type SubmissionPayout = components["schemas"]["VendorSubmissionPayout"];
/** What is owed and paid over all the vendor's payouts (the payouts page's `totals`). */
export type PayoutTotals = components["schemas"]["VendorPayoutTotals"];
export type AssignedRequirement = components["schemas"]["PortalRequirementResponse"];
/** What this vendor is paid on one job (T-1791, T-2412c): its own term only, never the client fee or margin. */
export type JobPayoutTerm = components["schemas"]["PortalPayoutTermResponse"];
export type RequirementListParams = NonNullable<operations["VendorPortalRequirementsController_list"]["parameters"]["query"]>;
export type PortalPayout = components["schemas"]["PortalPayoutResponse"];
export type PayoutListParams = NonNullable<operations["VendorPortalPayoutsController_list"]["parameters"]["query"]>;
/** The dashboard's monthly trend, this month's numbers and stage breakdown (T-2375d). */
export type VendorTrends = components["schemas"]["VendorTrendsResponse"];
export type SubmissionListParams = NonNullable<operations["VendorPortalController_list"]["parameters"]["query"]>;

/** Every key of the vendor portal starts with this slug; `lib/vendor-session.ts` owns the session key under it. */
const SUBMISSIONS = [VENDOR_PORTAL, "submissions"] as const;

/** One page of the signed-in vendor's own submissions (`GET /vendor-portal/submissions`). */
export function useSubmissions(params: SubmissionListParams) {
  return useQuery({
    queryKey: [...SUBMISSIONS, "list", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/submissions", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** The vendor's own candidates for a picker (`GET /vendor-portal/submissions`, a small page at a time with the next page on scroll, T-2444b). */
export function useSubmissionOptions(q: string) {
  return useInfiniteQuery({
    queryKey: [...SUBMISSIONS, "options", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/vendor-portal/submissions", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/**
 * The dashboard's charts over the last `months` India months (`GET /vendor-portal/trends`, T-2375d). Keyed under the
 * submissions, so a new or put-forward candidate reads it again.
 */
export function useVendorTrends(months: VendorTrendPeriod) {
  return useQuery({
    queryKey: [...SUBMISSIONS, "trends", months],
    queryFn: () => unwrap(api.GET("/vendor-portal/trends", { params: { query: { months } } })),
    placeholderData: keepPreviousData,
  });
}

/** The status history of one of the vendor's candidates, newest first (`GET /vendor-portal/submissions/:id/status-history`, T-1903); read once the card is opened. */
export function useStatusHistory(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...SUBMISSIONS, "status-history", id],
    queryFn: () => unwrap(api.GET("/vendor-portal/submissions/{id}/status-history", { params: { path: { id }, query: { page: 1, pageSize: 20 } } })),
    enabled,
  });
}

/** The agency's own questions on the submit form (`GET /vendor-portal/submissions/form`, T-2511); read again after every submit, like the other submission reads. */
export function useSubmissionForm() {
  return useQuery({
    queryKey: [...SUBMISSIONS, "form"],
    queryFn: () => unwrap(api.GET("/vendor-portal/submissions/form")),
  });
}

/** The vendor's own submission limits and what it holds against them (`GET /vendor-portal/submissions/limits`, T-880). */
export function useSubmissionLimits() {
  return useQuery({
    queryKey: [...SUBMISSIONS, "limits"],
    queryFn: () => unwrap(api.GET("/vendor-portal/submissions/limits")),
  });
}

/** The signed PDF of the agreement version a payout was raised under (`GET /vendor-portal/payouts/:id/agreement`, T-1006). */
export function useDownloadPayoutAgreement() {
  return useMutation({
    mutationFn: (id: string) => unwrap(api.GET("/vendor-portal/payouts/{id}/agreement", { params: { path: { id } }, parseAs: "blob" })),
  });
}

/** One page of the signed-in vendor's own payouts, with its totals (`GET /vendor-portal/payouts`, T-702). */
export function usePortalPayouts(params: PayoutListParams, enabled = true) {
  return useQuery({
    queryKey: [VENDOR_PORTAL, "payouts", "list", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/payouts", { params: { query: params } })),
    placeholderData: keepPreviousData,
    // A recruiter seat gets 403 on payouts (T-886): the dashboard passes `false` for it (T-2375).
    enabled,
  });
}

/** The vendor's own payouts as expected, received, due, overdue and held, tied to the client's receipts (`GET /vendor-portal/payouts/earnings`, T-2155). */
export function usePortalPayoutEarnings(enabled = true) {
  return useQuery({
    queryKey: [VENDOR_PORTAL, "payouts", "earnings"],
    queryFn: () => unwrap(api.GET("/vendor-portal/payouts/earnings")),
    // As for the list: a recruiter seat gets 403.
    enabled,
  });
}

/** One page of the requirements assigned to the signed-in vendor (`GET /vendor-portal/requirements`, T-705). */
export function useAssignedRequirements(params: RequirementListParams) {
  return useQuery({
    queryKey: [VENDOR_PORTAL, "requirements", "list", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/requirements", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * The vendor's own payout term on a job shared with it (`GET /vendor-portal/requirements/:id/payout-term`, T-2412c):
 * `term` is `null` when none is set, so the vendor's default terms apply; its `paymentDays` come either way (T-2561). Main login only: a recruiter seat gets 403, so the card
 * renders the reader only for the main login.
 */
export function useJobPayoutTerm(id: string) {
  return useQuery({
    queryKey: [VENDOR_PORTAL, "requirements", "payout-term", id],
    queryFn: () => unwrap(api.GET("/vendor-portal/requirements/{id}/payout-term", { params: { path: { id } } })),
  });
}

/** The most requirements a page holds: the submit form's picker shows this many, then asks for a search. */
export const PICKER_SIZE = 100;

/** The vendor's assigned requirements for the submit form's picker (`GET /vendor-portal/requirements`, T-708); `q` once there are more than one page. */
export function useRequirementChoices(q: string) {
  return useQuery({
    queryKey: [VENDOR_PORTAL, "requirements", "choices", q],
    queryFn: () => unwrap(api.GET("/vendor-portal/requirements", { params: { query: { q: q || undefined, page: 1, pageSize: PICKER_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * Whether the vendor has any open assigned requirement at all, whatever is searched or paged. It reads the
 * unfiltered choices (the same cache entry as the submit form's picker), so a search with no match never
 * hides "Download all JDs" and an empty set never shows it.
 */
export function useHasAssignedRequirements() {
  const { data } = useRequirementChoices("");
  return (data?.total ?? 0) > 0;
}

/** Every assigned JD as one zip blob (`GET /vendor-portal/requirements/jds.zip`, T-708). */
export function useDownloadAllJds() {
  return useMutation({
    mutationFn: () => unwrap(api.GET("/vendor-portal/requirements/jds.zip", { parseAs: "blob" })),
  });
}

/** A requirement's JD as a text blob (`GET /vendor-portal/requirements/:id/jd`), for a download link. */
export function useDownloadJd() {
  return useMutation({
    mutationFn: (id: string) => unwrap(api.GET("/vendor-portal/requirements/{id}/jd", { params: { path: { id } }, parseAs: "blob" })),
  });
}

/** The JD file staff attached to a shared job (`GET /vendor-portal/requirements/:id/jd-file`, T-2151b), as a blob. */
export function useDownloadJdFile() {
  return useMutation({
    mutationFn: (id: string) => unwrap(api.GET("/vendor-portal/requirements/{id}/jd-file", { params: { path: { id } }, parseAs: "blob" })),
  });
}

/** Sends the resume as multipart. The generated type says `string` (binary); the real body is the file. */
function putResume(id: string, file: File) {
  return unwrap(
    api.PUT("/vendor-portal/submissions/{id}/resume", {
      params: { path: { id } },
      body: { file: "" },
      bodySerializer: () => {
        const form = new FormData();
        form.append("file", file);
        return form;
      },
    }),
  );
}

/** The candidate was saved, but its resume did not upload; the vendor can add it from "My submissions". */
export class ResumeNotUploaded extends Error {
  constructor(
    readonly submission: VendorSubmission,
    reason: unknown,
  ) {
    super(errorMessage(reason));
    this.name = "ResumeNotUploaded";
  }
}

/** The candidate and resume were saved, but a quality gate or a pre-screening answer refused the requirement (T-881, D-180). */
export class NotPutForward extends Error {
  constructor(
    readonly submission: VendorSubmission,
    reason: unknown,
  ) {
    super(errorMessage(reason));
    this.name = "NotPutForward";
  }
}

/** Puts a saved candidate into an assigned requirement's pipeline (`POST /vendor-portal/submissions/:id/submit`). */
function putForward(id: string, requirement: RequirementPayload) {
  return unwrap(
    api.POST("/vendor-portal/submissions/{id}/submit", {
      params: { path: { id } },
      body: { requirementId: requirement.id, answers: requirement.answers, ...(requirement.customFields && { customFields: requirement.customFields }), ...(requirement.clientFieldAnswers && { clientFieldAnswers: requirement.clientFieldAnswers }) },
    }),
  );
}

export type PrescreenAnswerBody = { questionId: string; answer: string };

/**
 * The requirement a candidate is put forward on: its id, the pre-screening answers and, when the job has any, the
 * agency's required-at-submission custom fields filled in the same form (T-2406, D-22406), and the answers to the
 * client's own questions (T-2457a, D-22502).
 */
export type RequirementPayload = {
  id: string;
  answers: PrescreenAnswerBody[];
  customFields?: components["schemas"]["SubmitToRequirementDto"]["customFields"];
  clientFieldAnswers?: components["schemas"]["SubmitToRequirementDto"]["clientFieldAnswers"];
};

/**
 * Submits a candidate (`POST /vendor-portal/submissions`), uploads the resume
 * (`PUT /vendor-portal/submissions/:id/resume`) and, when a requirement was chosen, puts the candidate forward
 * (`POST /vendor-portal/submissions/:id/submit`, T-881). Separate requests, like the staff candidate form: if the
 * second fails the candidate exists without a resume (`ResumeNotUploaded`); if the third fails the API's gate
 * sentence is the error (`NotPutForward`).
 */
export function useSubmitCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      body,
      resume,
      requirement,
    }: {
      body: SubmitCandidateBody;
      resume: File;
      requirement?: RequirementPayload;
    }) => {
      const submission = await unwrap(api.POST("/vendor-portal/submissions", { body }));
      try {
        await putResume(submission.id, resume);
      } catch (error) {
        throw new ResumeNotUploaded(submission, error);
      }
      if (!requirement) return submission;
      try {
        return await putForward(submission.id, requirement);
      } catch (error) {
        throw new NotPutForward(submission, error);
      }
    },
    // A refused put-forward may mean staff changed the job's questions: read them again for "Try again".
    onError: (error) => (error instanceof NotPutForward ? queryClient.invalidateQueries({ queryKey: [VENDOR_PORTAL, "requirements"] }) : undefined),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [...SUBMISSIONS] }),
  });
}

/** Adds or replaces the resume of one of the vendor's submissions. */
export function useUploadResume() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => putResume(id, file),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...SUBMISSIONS] }),
  });
}

/**
 * "Put forward" for a candidate already saved (T-881, D-180). A refusal also refetches the requirements, because a
 * stale question list is one of the reasons the API can refuse.
 */
export function usePutForward() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, requirement }: { id: string; requirement: RequirementPayload }) => putForward(id, requirement),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...SUBMISSIONS] }),
    onError: () => queryClient.invalidateQueries({ queryKey: [VENDOR_PORTAL, "requirements"] }),
  });
}

export type PortalSubmissionCheck = components["schemas"]["PortalSubmissionCheck"];
export type PortalTicket = components["schemas"]["PortalTicketResponse"];
export type RaiseTicketBody = components["schemas"]["RaiseVendorTicketDto"];
export type TicketListParams = NonNullable<operations["VendorPortalTicketsController_list"]["parameters"]["query"]>;

const TICKETS = [VENDOR_PORTAL, "tickets"] as const;

/** One page of the signed-in vendor's own support tickets (`GET /vendor-portal/tickets`, T-884). */
export function usePortalTickets(params: TicketListParams) {
  return useQuery({
    queryKey: [...TICKETS, "list", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/tickets", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Raises a ticket about one of the vendor's own candidates or payouts (`POST /vendor-portal/tickets`). */
export function useRaiseTicket() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RaiseTicketBody) => unwrap(api.POST("/vendor-portal/tickets", { body })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TICKETS }),
  });
}

/** Adds an evidence file to a live ticket (`POST /vendor-portal/tickets/:id/evidence`, multipart). */
export function useUploadTicketEvidence() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      unwrap(
        api.POST("/vendor-portal/tickets/{id}/evidence", {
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
    onSettled: () => queryClient.invalidateQueries({ queryKey: TICKETS }),
  });
}

/** An evidence file as a blob (`GET /vendor-portal/tickets/:id/evidence/:evidenceId`), for a download link. */
export function useDownloadTicketEvidence() {
  return useMutation({
    mutationFn: ({ id, evidenceId }: { id: string; evidenceId: string }) =>
      unwrap(api.GET("/vendor-portal/tickets/{id}/evidence/{evidenceId}", { params: { path: { id, evidenceId } }, parseAs: "blob" })),
  });
}

export type RespondBody = components["schemas"]["RespondToRequirementDto"];

/** Accepts, shows interest in or declines a job (`PUT /vendor-portal/requirements/:id/response`, T-879). */
export function useRespondToRequirement(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RespondBody) => unwrap(api.PUT("/vendor-portal/requirements/{id}/response", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDOR_PORTAL, "requirements"] }),
  });
}

export type PortalBroadcast = components["schemas"]["PortalBroadcast"];
export type BroadcastListParams = NonNullable<operations["VendorPortalBroadcastsController_list"]["parameters"]["query"]>;

const BROADCASTS = [VENDOR_PORTAL, "broadcasts"] as const;

/** One page of the signed-in vendor's own broadcasts and its unread count (`GET /vendor-portal/broadcasts`, T-890). */
export function usePortalBroadcasts(params: BroadcastListParams) {
  return useQuery({
    queryKey: [...BROADCASTS, "list", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/broadcasts", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Marks one broadcast seen (`POST /vendor-portal/broadcasts/:id/seen`); staff see it as the delivery's read time. */
export function useMarkBroadcastSeen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/vendor-portal/broadcasts/{id}/seen", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BROADCASTS }),
  });
}

export type PortalJobOpenNotice = components["schemas"]["PortalJobOpenNotice"];

const JOB_OPEN_NOTICES = [VENDOR_PORTAL, "job-open-notices"] as const;

/** Unseen "this job is now open to you" notices of the signed-in vendor (`GET /vendor-portal/job-open-notices`, T-1111, D-925). */
export function usePortalJobOpenNotices(params: { page: number; pageSize: number }) {
  return useQuery({
    queryKey: [...JOB_OPEN_NOTICES, "list", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/job-open-notices", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Marks one notice seen (`POST /vendor-portal/job-open-notices/:id/seen`); it leaves the list. */
export function useMarkJobOpenNoticeSeen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/vendor-portal/job-open-notices/{id}/seen", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: JOB_OPEN_NOTICES }),
  });
}

export type PortalNotification = components["schemas"]["PortalNotification"];

const NOTIFICATIONS = [VENDOR_PORTAL, "notifications"] as const;

/** Unread portal notices of the signed-in vendor (`GET /vendor-portal/notifications`, T-2153, D-22153). */
export function usePortalNotifications(params: { page: number; pageSize: number }) {
  return useQuery({
    queryKey: [...NOTIFICATIONS, "list", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/notifications", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** How often the portal's reminder popup looks for new notices while the tab is visible (the staff bell's interval). */
const POPUP_POLL_MS = 60_000;

/** Unread vendor popup notices (T-2343, D-22343): joined, payout due and paid; `ReminderPopup` shows the oldest. */
export function usePortalPopupNotifications() {
  return useQuery({
    queryKey: [...NOTIFICATIONS, "popups"],
    queryFn: () =>
      unwrap(
        api.GET("/vendor-portal/notifications", {
          params: { query: { unread: true, kinds: [...VENDOR_POPUP_NOTIFICATION_KINDS], pageSize: MAX_PAGE_SIZE } },
        }),
      ),
    refetchInterval: POPUP_POLL_MS,
  });
}

/** Marks one notice read (`POST /vendor-portal/notifications/:id/read`); it leaves the list. */
export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/vendor-portal/notifications/{id}/read", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: NOTIFICATIONS }),
  });
}

export type PortalVerification = components["schemas"]["PortalVerificationResponse"];

/** The signed-in vendor's own onboarding review (`GET /vendor-portal/verification`, T-846, D-296). */
export function usePortalVerification(enabled = true) {
  return useQuery({
    enabled,
    queryKey: [VENDOR_PORTAL, "verification"],
    queryFn: () => unwrap(api.GET("/vendor-portal/verification")),
  });
}

/** The vendor's Submit for approval (`POST /vendor-portal/verification/submit`, T-2067, D-2290); main login only. */
export function useSubmitForApproval() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/vendor-portal/verification/submit")),
    onSuccess: (verification) => queryClient.setQueryData([VENDOR_PORTAL, "verification"], verification),
    // A 409 means a document or the agreement changed: read the checks again.
    onError: () => queryClient.invalidateQueries({ queryKey: [VENDOR_PORTAL, "verification"] }),
  });
}

export type PortalAgreement = components["schemas"]["PortalAgreementResponse"];

/** The agreement in force and whether this vendor accepted it (`GET /vendor-portal/agreement`, T-1717, T-1740); main login only. */
export function usePortalAgreement(enabled: boolean) {
  return useQuery({
    queryKey: [VENDOR_PORTAL, "agreement"],
    queryFn: () => unwrap(api.GET("/vendor-portal/agreement")),
    enabled,
  });
}

/** The PDF of the version in force as a blob (`GET /vendor-portal/agreement/pdf`, T-2066); main login only. */
export function useDownloadAgreementPdf() {
  return useMutation({
    mutationFn: () => unwrap(api.GET("/vendor-portal/agreement/pdf", { parseAs: "blob" })),
  });
}

/** The vendor accepts the version in force itself (`POST /vendor-portal/agreement`, T-1718); the answer opens the portal. */
export function useAcceptAgreement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (version: number) => unwrap(api.POST("/vendor-portal/agreement", { body: { version } })),
    onSuccess: (agreement) => queryClient.setQueryData([VENDOR_PORTAL, "agreement"], agreement),
    // A 409 means the version changed under the vendor: read the new text.
    onError: () => queryClient.invalidateQueries({ queryKey: [VENDOR_PORTAL, "agreement"] }),
  });
}

/** The signed-in vendor's own specialties, preferred cities and sourcing capacity (`GET /vendor-portal/profile`, T-960, D-408); main login only. */
export function usePortalProfile() {
  return useQuery({
    queryKey: [VENDOR_PORTAL, "profile"],
    queryFn: () => unwrap(api.GET("/vendor-portal/profile")),
  });
}

export type PortalDocRequest = components["schemas"]["PortalDocRequestResponse"];

const DOC_REQUESTS = [VENDOR_PORTAL, "document-requests"] as const;

/** The signed-in vendor's own document requests (`GET /vendor-portal/document-requests`, T-877). One page holds them: staff may have at most 20 open. */
export function usePortalDocRequests() {
  return useQuery({
    queryKey: [...DOC_REQUESTS, "list"],
    queryFn: () => unwrap(api.GET("/vendor-portal/document-requests", { params: { query: { pageSize: 50 } } })),
  });
}

/** Sends the file, or a corrected one, for a request (`POST /vendor-portal/document-requests/:id/file`, multipart). */
export function useUploadDocRequestFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      unwrap(
        api.POST("/vendor-portal/document-requests/{id}/file", {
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
    onSettled: () => queryClient.invalidateQueries({ queryKey: DOC_REQUESTS }),
  });
}

/** One of the vendor's own files as a blob, for a download link. */
export function useDownloadDocRequestFile() {
  return useMutation({
    mutationFn: ({ id, fileId }: { id: string; fileId: string }) =>
      unwrap(api.GET("/vendor-portal/document-requests/{id}/files/{fileId}", { params: { path: { id, fileId } }, parseAs: "blob" })),
  });
}

export type PortalDocumentRow = components["schemas"]["VendorDocumentRow"];

const MY_FILES = [VENDOR_PORTAL, "files"] as const;
const MY_FILES_PAGE_SIZE = 10;

/** Every file the vendor has (`GET /vendor-portal/files/all`, T-2461, D-22461): its files a page at a time, plus its request files. */
export function usePortalAllDocuments(page: number) {
  return useQuery({
    queryKey: [...MY_FILES, "all", page],
    queryFn: () => unwrap(api.GET("/vendor-portal/files/all", { params: { query: { page, pageSize: MY_FILES_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** The vendor uploads a document unasked (`POST /vendor-portal/files`, multipart). */
export function useUploadPortalFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (upload: VendorFileUpload) =>
      unwrap(
        api.POST("/vendor-portal/files", {
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "", kind: upload.kind, title: upload.title },
          bodySerializer: () => vendorFileForm(upload),
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MY_FILES }),
  });
}

/** Any row of "My documents" as a blob, through its source's portal route. */
export function useDownloadPortalDocument() {
  return useMutation({
    mutationFn: (row: PortalDocumentRow) => {
      if (row.source === "AGREEMENT") return unwrap(api.GET("/vendor-portal/files/agreement", { parseAs: "blob" }));
      if (row.source === "REQUEST" && row.requestId) {
        return unwrap(api.GET("/vendor-portal/document-requests/{id}/files/{fileId}", { params: { path: { id: row.requestId, fileId: row.id } }, parseAs: "blob" }));
      }
      return unwrap(api.GET("/vendor-portal/files/{fileId}/download", { params: { path: { fileId: row.id } }, parseAs: "blob" }));
    },
  });
}

export type VendorSeat = components["schemas"]["VendorSeatResponse"];
export type SeatListParams = NonNullable<operations["VendorPortalSeatsController_list"]["parameters"]["query"]>;
type CreateSeatBody = components["schemas"]["CreateVendorSeatDto"];
const SEATS = [VENDOR_PORTAL, "seats"] as const;

/** One page of the main login's recruiter seats (`GET /vendor-portal/seats`, T-886). Main login only: a seat gets 403. */
export function useSeats(params: SeatListParams) {
  return useQuery({
    queryKey: [...SEATS, "list", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/seats", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Makes a recruiter seat (`POST /vendor-portal/seats`). */
export function useCreateSeat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateSeatBody) => unwrap(api.POST("/vendor-portal/seats", { body })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: SEATS }),
  });
}

/** Sets a seat's new password (`POST /vendor-portal/seats/:id/password`); its open sessions end. */
export function useResetSeatPassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) =>
      unwrap(api.POST("/vendor-portal/seats/{id}/password", { params: { path: { id } }, body: { password } })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: SEATS }),
  });
}

/** Sets or clears a seat's cap on open submissions (`POST /vendor-portal/seats/:id/cap`, T-1141); null removes it. */
export function useSetSeatCap() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, maxOpenSubmissions }: { id: string; maxOpenSubmissions: number | null }) =>
      unwrap(api.POST("/vendor-portal/seats/{id}/cap", { params: { path: { id } }, body: { maxOpenSubmissions } })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: SEATS }),
  });
}

/** Switches a seat off or on (`POST /vendor-portal/seats/:id/disable|enable`). */
export function useSetSeatDisabled() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, disabled }: { id: string; disabled: boolean }) =>
      unwrap(api.POST(disabled ? "/vendor-portal/seats/{id}/disable" : "/vendor-portal/seats/{id}/enable", { params: { path: { id } } })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: SEATS }),
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** The vendor's own turnaround clocks (`GET /vendor-portal/sla`, T-1906, D-1931). Read only. */
export function usePortalSla(params: NonNullable<operations["VendorPortalSlaController_list"]["parameters"]["query"]>) {
  return useQuery({
    queryKey: [VENDOR_PORTAL, "sla", params],
    queryFn: () => unwrap(api.GET("/vendor-portal/sla", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export type PortalIdentity = components["schemas"]["PortalIdentityResponse"];
export type PortalUpdateIdentityBody = components["schemas"]["PortalUpdateIdentityDto"];

/** The vendor's own identity, tax and bank details, numbers masked (`GET /vendor-portal/identity`, T-2340, D-22340). */
export function usePortalIdentity() {
  return useQuery({
    queryKey: [VENDOR_PORTAL, "identity"],
    queryFn: () => unwrap(api.GET("/vendor-portal/identity")),
  });
}

/** Changes them while the vendor may (`PUT /vendor-portal/identity`); main login only. The checks to submit follow. */
export function useUpdatePortalIdentity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PortalUpdateIdentityBody) => unwrap(api.PUT("/vendor-portal/identity", { body })),
    onSuccess: (identity) => {
      queryClient.setQueryData([VENDOR_PORTAL, "identity"], identity);
      return queryClient.invalidateQueries({ queryKey: [VENDOR_PORTAL, "verification"] });
    },
    // A 409 means the review moved on: read whether it may still change them.
    onError: () => queryClient.invalidateQueries({ queryKey: [VENDOR_PORTAL, "identity"] }),
  });
}

export type VendorLineupRow = components["schemas"]["VendorLineupRow"];
export type VendorLineupParams = NonNullable<operations["VendorPortalController_lineups"]["parameters"]["query"]>;

/** Every vendor Lineups key starts with the portal slug (T-2471), so signing out clears it with the rest. */
const LINEUPS = [VENDOR_PORTAL, "lineups"] as const;

/** One page of the vendor's own candidates after the interview (`GET /vendor-portal/submissions/lineups`, T-2471). */
export function usePortalLineups(params: VendorLineupParams) {
  return useQuery({
    queryKey: [...LINEUPS, params],
    queryFn: () => unwrap(api.GET("/vendor-portal/submissions/lineups", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * The vendor's own remark on one of its submissions (`PATCH /vendor-portal/submissions/:id/reference-remark`); the API
 * writes it to `vendorRemark`, apart from the staff owner's remark (T-2480).
 */
export function useSetPortalReferenceRemark() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, remark }: { id: string; remark: string | null }) =>
      unwrap(api.PATCH("/vendor-portal/submissions/{id}/reference-remark", { params: { path: { id } }, body: { remark } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: LINEUPS }),
  });
}
