import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { assignEach } from "@/app/(app)/leads/_components/assign-each";
import { INTERVIEWS, type Lineup } from "@/lib/interviews";
import { invalidateStageDependents } from "@/lib/query-keys";
import type { components, operations } from "@/lib/api/schema";

export type Candidate = components["schemas"]["CandidateResponse"];
export type CreateCandidateBody = components["schemas"]["CreateCandidateDto"];
export type UpdateCandidateBody = components["schemas"]["UpdateCandidateDto"];
export type CandidateListParams = NonNullable<operations["CandidatesController_list"]["parameters"]["query"]>;
export type CandidateNote = components["schemas"]["CandidateNoteResponse"];
export type CandidateHistoryItem = components["schemas"]["CandidateHistoryResponse"];
export type CandidateInterview = components["schemas"]["InterviewResponse"];
export type CandidateJoining = components["schemas"]["JoiningResponse"];
export type CandidateIncentive = components["schemas"]["IncentiveResponse"];
export type CandidateReplacementCase = components["schemas"]["ReplacementCaseResponse"];
export type DuplicateCheck = components["schemas"]["CandidateDuplicatesResponse"];
export type CandidateImportPreview = components["schemas"]["CandidateImportPreviewResponse"];
export type CandidateImportResult = components["schemas"]["CandidateImportResponse"];
export type CandidateImportRejected = components["schemas"]["CandidateImportRejected"];
export type DuplicateParams = NonNullable<operations["CandidatesController_checkDuplicates"]["parameters"]["query"]>;

/**
 * Every key of this module starts with the slug (the pipeline board's keys too, T-304), so one
 * invalidation refreshes the list, the open candidate and the board.
 */
const CANDIDATES = "candidates";

/** One page of candidates (`GET /candidates`). The previous page stays on screen while the next loads. */
export function useCandidates(params: CandidateListParams) {
  return useQuery({
    queryKey: [CANDIDATES, "list", params],
    queryFn: () => unwrap(api.GET("/candidates", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Candidates to pick a duplicate from (`GET /candidates`, a small page at a time with the next page on scroll, T-2444b). */
export function useMergeCandidateOptions(q: string) {
  return useInfiniteQuery({
    queryKey: [CANDIDATES, "merge-options", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/candidates", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** One candidate (`GET /candidates/:id`). */
export function useCandidate(id: string) {
  return useQuery({
    queryKey: [CANDIDATES, "detail", id],
    queryFn: () => unwrap(api.GET("/candidates/{id}", { params: { path: { id } } })),
  });
}

/** Rows on one page of the candidate's pipeline list in the detail sheet. */
const SUBMISSIONS_SHOWN = 5;

/** One page of the candidate's submissions, latest change first (`GET /submissions?candidateId=`, T-038). */
export function useCandidateSubmissions(id: string, page: number) {
  return useQuery({
    // Under the board's key prefix, so a move or an add on the board refreshes it (T-304).
    queryKey: [CANDIDATES, "pipeline", "candidate", id, page],
    queryFn: () => unwrap(api.GET("/submissions", { params: { query: { candidateId: id, page, pageSize: SUBMISSIONS_SHOWN } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the candidate's notes, newest first (`GET /candidates/:id/notes`, T-793). Only called for roles that may read them. */
export function useCandidateNotes(id: string, page: number) {
  return useQuery({
    queryKey: [CANDIDATES, "notes", id, page],
    queryFn: () => unwrap(api.GET("/candidates/{candidateId}/notes", { params: { path: { candidateId: id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Adds a note (`POST /candidates/:id/notes`). */
export function useAddCandidateNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: string }) =>
      unwrap(api.POST("/candidates/{candidateId}/notes", { params: { path: { candidateId: id } }, body: { body } })),
    onSuccess: (_note, { id }) => queryClient.invalidateQueries({ queryKey: [CANDIDATES, "notes", id] }),
  });
}

/** Archives one of the caller's own notes (`POST /candidates/:id/notes/:noteId/archive`); it leaves the list. */
export function useArchiveCandidateNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, noteId }: { id: string; noteId: string }) =>
      unwrap(api.POST("/candidates/{candidateId}/notes/{noteId}/archive", { params: { path: { candidateId: id, noteId } } })),
    onSuccess: (_note, { id }) => queryClient.invalidateQueries({ queryKey: [CANDIDATES, "notes", id] }),
  });
}

/**
 * One page of the candidate's history, newest first (`GET /candidates/:id/history`, T-809): the stage moves and
 * post-interview outcome changes (T-2504) of all their submissions, with reassigns. Under the candidates slug, so a
 * stage move on the board, an approved request or a new outcome refreshes it.
 */
export function useCandidateHistory(id: string, page: number) {
  return useQuery({
    queryKey: [CANDIDATES, "history", id, page],
    queryFn: () => unwrap(api.GET("/candidates/{candidateId}/history", { params: { path: { candidateId: id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * One page of the candidate's interviews across their submissions, newest first (`GET /interviews?candidateId=`, T-809).
 * Under the interviews slug, so scheduling or changing an interview refreshes it.
 */
export function useCandidateInterviews(id: string, page: number) {
  return useQuery({
    queryKey: [INTERVIEWS, "candidate", id, page],
    queryFn: () => unwrap(api.GET("/interviews", { params: { query: { candidateId: id, page } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the candidate's joinings (`GET /joinings?candidateId=`, T-1638). Under the joinings slug, so scheduling a joining refreshes it. */
export function useCandidateJoinings(id: string, page: number) {
  return useQuery({
    queryKey: ["joinings", "candidate", id, page],
    queryFn: () => unwrap(api.GET("/joinings", { params: { query: { candidateId: id, page } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the candidate's line-up rows of one kind (`GET /interviews?candidateId=&lineup=`, T-1655): the rows the line-up counts count. */
export function useCandidateLineup(id: string, lineup: Lineup, page: number) {
  return useQuery({
    queryKey: [INTERVIEWS, "candidate", id, "lineup", lineup, page],
    queryFn: () => unwrap(api.GET("/interviews", { params: { query: { candidateId: id, lineup, page } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the candidate's vendor payouts (`GET /vendor-payouts?candidateId=`, T-1655), with the API's due and paid totals. Only for roles that read payouts. */
export function useCandidatePayouts(id: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: ["vendors", "payouts", "candidate", id, page],
    queryFn: () => unwrap(api.GET("/vendor-payouts", { params: { query: { candidateId: id, page } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** One page of the incentives the candidate's joinings earned, monthly slabs that counted them included (`GET /incentives?candidateId=`, T-1655), in the caller's incentive scope. */
export function useCandidateIncentives(id: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: ["incentives", "candidate", id, page],
    queryFn: () => unwrap(api.GET("/incentives", { params: { query: { candidateId: id, page } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** One page of the replacement cases of the candidate's dropped placements (`GET /replacement-cases?candidateId=`, T-1655). */
export function useCandidateReplacementCases(id: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: ["joinings", "replacement-cases", "candidate", id, page],
    queryFn: () => unwrap(api.GET("/replacement-cases", { params: { query: { candidateId: id, page } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * Staff matching `q` for the owner filter (`GET /employees`, sorted by name). One page of
 * `MAX_PAGE_SIZE`; the filter offers a search box when there are more (T-719). Recruiters only see
 * their own candidates, so they never call it.
 */
export function useOwnerOptions(enabled: boolean, q: string) {
  return useQuery({
    queryKey: [CANDIDATES, "owners", q],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: { q: q || undefined, pageSize: MAX_PAGE_SIZE } } })),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** One person by id (`GET /employees/:id`), to name the owner filter's choice when it is not on the current page. */
export function useOwnerName(id: string | undefined) {
  return useQuery({
    queryKey: [CANDIDATES, "owner", id],
    queryFn: () => unwrap(api.GET("/employees/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== undefined,
  });
}

/** Vendors matching `q` (`GET /vendors`), in the caller's vendor scope, for the vendor filter (T-2048). Only called for roles that may read vendors. */
export function useVendorFilterOptions(enabled: boolean, q: string) {
  return useQuery({
    queryKey: [CANDIDATES, "vendors", q],
    queryFn: () => unwrap(api.GET("/vendors", { params: { query: { q: q || undefined, pageSize: MAX_PAGE_SIZE } } })),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** One vendor by id (`GET /vendors/:id`), to name the vendor filter's choice when it is not on the current page. */
export function useVendorFilterName(id: string | undefined) {
  return useQuery({
    queryKey: [CANDIDATES, "vendor", id],
    queryFn: () => unwrap(api.GET("/vendors/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== undefined,
  });
}

export function useCreateCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCandidateBody) => unwrap(api.POST("/candidates", { body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

export function useUpdateCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateCandidateBody }) => unwrap(api.PATCH("/candidates/{id}", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Archives a candidate (`POST /candidates/:id/archive`). */
export function useArchiveCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/candidates/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/**
 * Whether a phone number or email already belongs to a candidate (`GET /candidates/duplicates`).
 * Called on blur of those fields, not as a query, so the form decides when to ask.
 */
export function useCheckDuplicates() {
  return useMutation({
    mutationFn: (query: DuplicateParams) => unwrap(api.GET("/candidates/duplicates", { params: { query } })),
  });
}

/** Replaces the resume (`PUT /candidates/:id/resume`, multipart). */
export function useUploadResume() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      unwrap(
        api.PUT("/candidates/{id}/resume", {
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CANDIDATES] }),
  });
}

/** Reads a resume for name, phone, email, date of birth, gender, skills and education (`POST /candidates/resume-parse`, multipart); nothing is stored. */
export function useParseResume() {
  return useMutation({
    mutationFn: (file: File) =>
      unwrap(
        api.POST("/candidates/resume-parse", {
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
  });
}

/** The resume file as a blob (`GET /candidates/:id/resume`), for a download link. */
export function useDownloadResume() {
  return useMutation({
    mutationFn: (id: string) => unwrap(api.GET("/candidates/{id}/resume", { params: { path: { id } }, parseAs: "blob" })),
  });
}

export type CandidateContact = components["schemas"]["CandidateContactResponse"];
export type CreateCandidateContactBody = components["schemas"]["CreateCandidateContactDto"];
export type ReengagementItem = components["schemas"]["ReengagementItem"];
export type ReengagementParams = NonNullable<operations["ReengagementController_list"]["parameters"]["query"]>;

/** One page of past candidates to approach again, in the caller's scope (`GET /re-engagement`, T-843). */
export function useReengagement(params: ReengagementParams) {
  return useQuery({
    queryKey: [CANDIDATES, "reengagement", params],
    queryFn: () => unwrap(api.GET("/re-engagement", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the candidate's contact log, newest first (`GET /candidates/:id/contacts`). */
export function useCandidateContacts(id: string, page: number) {
  return useQuery({
    queryKey: [CANDIDATES, "contacts", id, page],
    queryFn: () => unwrap(api.GET("/candidates/{candidateId}/contacts", { params: { path: { candidateId: id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * Logs a contact (`POST /candidates/:id/contacts`). The re-engagement list refreshes, since the candidate may now wait out the cool-down.
 * The candidate's pipeline gate (the duplicate check's latest outcome) is dropped, so Add to requirement never shows the old outcome (T-2356).
 */
export function useLogCandidateContact() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: CreateCandidateContactBody & { id: string }) =>
      unwrap(api.POST("/candidates/{candidateId}/contacts", { params: { path: { candidateId: id } }, body })),
    onSuccess: (_contact, { id }) => {
      queryClient.removeQueries({ queryKey: [CANDIDATES, "pipeline", "duplicate-check", id] });
      return invalidateStageDependents(queryClient);
    },
  });
}

export type BulkCandidateContactBody = components["schemas"]["BulkCandidateContactDto"];
export type BulkContactResult = components["schemas"]["BulkContactResponse"];

/**
 * The same contact for many ticked candidates (`POST /candidate-contacts/bulk`, T-2458). The API checks each one and names the
 * refused ones; the list, the re-engagement list and every contact log are refreshed.
 */
export function useLogCandidateContacts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkCandidateContactBody) => unwrap(api.POST("/candidate-contacts/bulk", { body })),
    onSuccess: (_result, { candidateIds }) => {
      for (const id of candidateIds) queryClient.removeQueries({ queryKey: [CANDIDATES, "pipeline", "duplicate-check", id] });
      return invalidateStageDependents(queryClient);
    },
  });
}

/** Reverses a do-not-contact (`POST /candidates/:id/contacts/:contactId/reverse`, Owner only). The candidate can be listed again. */
export function useReverseCandidateContact() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, contactId, reason }: { id: string; contactId: string; reason: string }) =>
      unwrap(api.POST("/candidates/{candidateId}/contacts/{contactId}/reverse", { params: { path: { candidateId: id, contactId } }, body: { reason } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

export type ConsentSummary = components["schemas"]["ConsentSummaryResponse"];
export type CreateConsentBody = components["schemas"]["CreateConsentDto"];
export type CreatePrivacyRequestBody = components["schemas"]["CreatePrivacyRequestDto"];

/** The newest consent answer per purpose (`GET /candidates/:id/consent`, T-839). */
export function useCandidateConsent(id: string) {
  return useQuery({
    queryKey: [CANDIDATES, "consent", id],
    queryFn: () => unwrap(api.GET("/candidates/{candidateId}/consent", { params: { path: { candidateId: id } } })),
  });
}

/** Records consent given or withdrawn (`POST /candidates/:id/consent`). */
export function useRecordConsent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: CreateConsentBody & { id: string }) =>
      unwrap(api.POST("/candidates/{candidateId}/consent", { params: { path: { candidateId: id } }, body })),
    onSuccess: (_event, { id }) => queryClient.invalidateQueries({ queryKey: [CANDIDATES, "consent", id] }),
  });
}

/** The candidate's data subject requests, newest first (`GET /candidates/:id/privacy-requests`). */
export function useCandidatePrivacyRequests(id: string) {
  return useQuery({
    queryKey: [CANDIDATES, "privacy-requests", id],
    queryFn: () => unwrap(api.GET("/candidates/{candidateId}/privacy-requests", { params: { path: { candidateId: id } } })),
  });
}

/** Logs a request to see or erase the data (`POST /candidates/:id/privacy-requests`). The Owner's queue refreshes. */
export function useLogPrivacyRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: CreatePrivacyRequestBody & { id: string }) =>
      unwrap(api.POST("/candidates/{candidateId}/privacy-requests", { params: { path: { candidateId: id } }, body })),
    onSuccess: (_request, { id }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [CANDIDATES, "privacy-requests", id] }),
        queryClient.invalidateQueries({ queryKey: ["privacy"] }),
      ]),
  });
}

export type MergePreview = components["schemas"]["MergePreviewResponse"];
export type CandidateMerge = components["schemas"]["CandidateMergeResponse"];

/** What merging a duplicate into this candidate would move and what blocks it (`GET /candidates/:id/merge-preview`, T-841). */
export function useMergePreview(id: string, loserId: string | null) {
  return useQuery({
    queryKey: [CANDIDATES, "merge-preview", id, loserId],
    queryFn: () =>
      unwrap(api.GET("/candidates/{candidateId}/merge-preview", { params: { path: { candidateId: id }, query: { loserId: loserId ?? "" } } })),
    enabled: loserId !== null,
    // The preview is a read of live rows: never show a stale one next to the confirm button.
    staleTime: 0,
    gcTime: 0,
  });
}

/** Merges that involved this candidate, newest first (`GET /candidates/:id/merges`). */
export function useCandidateMerges(id: string, page: number) {
  return useQuery({
    queryKey: [CANDIDATES, "merges", id, page],
    queryFn: () => unwrap(api.GET("/candidates/{candidateId}/merges", { params: { path: { candidateId: id }, query: { page } } })),
  });
}

/** Folds a duplicate into this candidate (`POST /candidates/:id/merge`). Every candidate key refreshes: the list, both sheets, the board. */
export function useMergeCandidates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; loserId: string; reason: string }) =>
      unwrap(api.POST("/candidates/{candidateId}/merge", { params: { path: { candidateId: id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/**
 * The people the caller may hand this candidate to (`GET /candidates/:id/reassign-options`, T-2446), by name; the API
 * leaves out the current owner and anyone the caller may not pick. Only asked for while the dialog is open,
 * a small page at a time with the next page on scroll (T-2444b).
 */
export function useReassignOptions(id: string, q: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [CANDIDATES, "reassign-options", id, q],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/candidates/{candidateId}/reassign-options", { params: { path: { candidateId: id }, query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** Hands a candidate to another recruiter (`POST /candidates/:id/reassign`, T-2446). Every candidate key refreshes: the list, the sheet, its history. */
export function useReassignCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ownerId }: { id: string; ownerId: string }) =>
      unwrap(api.POST("/candidates/{candidateId}/reassign", { params: { path: { candidateId: id } }, body: { ownerId } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/**
 * Bulk reassign on the list (T-2446b): loops the single-row `POST /candidates/:id/reassign` with `assignEach`, so each
 * refused candidate (400 / 404 / 409) is kept with the API's sentence and the rest still go; a stop (401, 403, network)
 * throws `AssignStoppedError` with the part-way outcome. Every candidate key refreshes once it settles.
 */
export function useBulkReassignCandidates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ candidates, ownerId }: { candidates: readonly Candidate[]; ownerId: string }) =>
      assignEach(candidates, (candidate) => unwrap(api.POST("/candidates/{candidateId}/reassign", { params: { path: { candidateId: candidate.id } }, body: { ownerId } }))),
    onSettled: () => invalidateStageDependents(queryClient),
  });
}

/** Takes a merge back (`POST /candidates/:id/merges/:mergeId/undo`, T-996, Owner only). Every candidate key refreshes: both records and their history. */
export function useUndoMerge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, mergeId, ...body }: { id: string; mergeId: string; reason: string }) =>
      unwrap(api.POST("/candidates/{candidateId}/merges/{mergeId}/undo", { params: { path: { candidateId: id, mergeId } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
    // A refusal such as "already undone" means the row on screen is stale: reload the history so its button goes.
    onError: () => queryClient.invalidateQueries({ queryKey: [CANDIDATES, "merges"] }),
  });
}

/** What the import needs besides the file: the column choices, where a consent column's "yes" came from, and whether to only check. */
export type CandidateImportInput = {
  file: File;
  mapping: Record<string, string>;
  /** Custom candidate field id to the file's column (T-987). */
  customMapping?: Record<string, string>;
  consentSource?: string;
  validateOnly: boolean;
  /** One vendor for every row, with the confirmation that the candidates agreed to be represented (T-985). */
  vendorId?: string;
  /** An open requirement every added candidate is put forward for (T-985). */
  requirementId?: string;
};

/** Reads a CSV or Excel file and suggests a column mapping (`POST /candidates/import/preview`, multipart field `file`). Nothing is saved. */
export function usePreviewCandidateImport() {
  return useMutation({
    mutationFn: (file: File) =>
      unwrap(
        api.POST("/candidates/import/preview", {
          // The generated type only knows the field exists; the real body is the form below. No Content-Type: the browser adds the boundary.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
  });
}

/** Imports (or, with `validateOnly`, checks) the file (`POST /candidates/import`). Rejected rows come back in the result, not as an error. */
export function useImportCandidates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, mapping, customMapping, consentSource, validateOnly, vendorId, requirementId }: CandidateImportInput) =>
      unwrap(
        api.POST("/candidates/import", {
          body: { file: "", mapping: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            form.append("mapping", JSON.stringify(mapping));
            if (customMapping && Object.keys(customMapping).length > 0) form.append("customMapping", JSON.stringify(customMapping));
            if (consentSource) form.append("consentSource", consentSource);
            form.append("validateOnly", String(validateOnly));
            if (vendorId) {
              form.append("vendorId", vendorId);
              form.append("vendorConsent", "true");
            }
            if (requirementId) form.append("requirementId", requirementId);
            return form;
          },
        }),
      ),
    onSuccess: (result) => (result.validateOnly ? undefined : invalidateStageDependents(queryClient)),
  });
}

/** Active vendors the caller may use as an import's source, by name or code (`GET /vendors`, a small page at a time with the next page on scroll, T-2444b). Owner and Manager only (T-985). */
export function useImportVendorOptions(enabled: boolean, q: string) {
  return useInfiniteQuery({
    queryKey: [CANDIDATES, "import-vendor-options", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/vendors", { params: { query: { q: q || undefined, status: "ACTIVE", page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    enabled,
    placeholderData: keepPreviousData,
  });
}

export type JobApplication = components["schemas"]["JobApplicationResponse"];
/** A colleague's application outside the caller's scope: name, job, call status, picker and aligned client only (T-2517). */
export type LimitedJobApplication = components["schemas"]["LimitedJobApplicationResponse"];
/** A row of the list; `limited` tells which. Every write answers a full `JobApplication`. */
export type ListedJobApplication = JobApplication | LimitedJobApplication;
export type JobApplicationParams = NonNullable<operations["JobApplicationsController_list"]["parameters"]["query"]>;

/** One page of applications sent through public job links, in the caller's scope or, with `everyone`, the agency's (`GET /job-applications`, T-1645, T-2517). */
export function useJobApplications(params: JobApplicationParams) {
  return useQuery({
    queryKey: ["job-applications", params],
    queryFn: () => unwrap(api.GET("/job-applications", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** The application the last write answered with; no request of its own. */
const LAST_WRITTEN_APPLICATION = ["job-applications", "last-written"] as const;

/**
 * The application as the caller's last write on it left it (T-2507). The view keeps an open application on screen with it
 * when the write (the first open, a call, a pick) takes the row out of the filtered list.
 */
export function useLastWrittenApplication() {
  return useQuery<JobApplication>({ queryKey: LAST_WRITTEN_APPLICATION, queryFn: skipToken }).data;
}

export type ApplicationSourceCounts = components["schemas"]["ApplicationSourceCountsResponse"];
export type ApplicationSourceCountsParams = NonNullable<operations["JobApplicationsController_sources"]["parameters"]["query"]>;

/** Applications per source for the day and job filters on screen (`GET /job-applications/sources`, FLOW-019). */
export function useApplicationSourceCounts(params: ApplicationSourceCountsParams) {
  return useQuery({
    queryKey: ["job-applications", "sources", params],
    queryFn: () => unwrap(api.GET("/job-applications/sources", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Saves or clears the staff remark on an application (`PUT /job-applications/:id/remark`, T-1737). */
export function useSetApplicationRemark() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, remark }: { id: string; remark: string | null }) =>
      unwrap(api.PUT("/job-applications/{id}/remark", { params: { path: { id } }, body: { remark } })),
    onSuccess: (row) => {
      queryClient.setQueryData(LAST_WRITTEN_APPLICATION, row);
      return queryClient.invalidateQueries({ queryKey: ["job-applications"] });
    },
  });
}

export type ApplicationCallStatusBody = components["schemas"]["SetCallStatusDto"];
export type ApplicationCallChange = components["schemas"]["JobApplicationCallChangeResponse"];

/** Logs a call on an application (`PUT /job-applications/:id/call-status`, T-2472); the first call also picks it (T-2473). */
export function useSetApplicationCallStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ApplicationCallStatusBody }) =>
      unwrap(api.PUT("/job-applications/{id}/call-status", { params: { path: { id } }, body })),
    // A converted application's call is also the candidate's last outcome (T-2494), so Candidates refreshes too.
    onSuccess: (row) => {
      queryClient.setQueryData(LAST_WRITTEN_APPLICATION, row);
      return invalidateStageDependents(queryClient);
    },
  });
}

/** The calls logged on one application, newest first, one page (`GET /job-applications/:id/call-log`, T-2472). */
export function useApplicationCallLog(id: string, page = 1) {
  return useQuery({
    queryKey: ["job-applications", "call-log", id, page],
    queryFn: () => unwrap(api.GET("/job-applications/{id}/call-log", { params: { path: { id }, query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** Picks an application for the caller (`POST /job-applications/:id/pick`, T-2473); 409 when somebody else has. */
export function usePickApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/job-applications/{id}/pick", { params: { path: { id } } })),
    onSuccess: (row) => {
      queryClient.setQueryData(LAST_WRITTEN_APPLICATION, row);
      return queryClient.invalidateQueries({ queryKey: ["job-applications"] });
    },
  });
}

/** Turns an application into a candidate owned by the caller (`POST /job-applications/:id/convert`, T-1712). */
export function useConvertApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/job-applications/{id}/convert", { params: { path: { id } } })),
    onSuccess: (row) => {
      queryClient.setQueryData(LAST_WRITTEN_APPLICATION, row);
      return invalidateStageDependents(queryClient);
    },
  });
}

export type ConvertAndSubmitBody = components["schemas"]["ConvertAndSubmitDto"];

/**
 * Makes the candidate and puts them forward on the application's job in one step, logging the Interested contact the
 * caller confirms (`POST /job-applications/:id/convert-and-submit`, T-2095).
 */
export function useConvertAndSubmitApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ConvertAndSubmitBody }) =>
      unwrap(api.POST("/job-applications/{id}/convert-and-submit", { params: { path: { id } }, body })),
    onSuccess: (row) => {
      queryClient.setQueryData(LAST_WRITTEN_APPLICATION, row);
      return invalidateStageDependents(queryClient);
    },
  });
}

/** The resume sent with an application, as a blob (`GET /job-applications/:id/resume`, T-1712). */
export function useDownloadApplicationResume() {
  return useMutation({
    mutationFn: (id: string) => unwrap(api.GET("/job-applications/{id}/resume", { params: { path: { id } }, parseAs: "blob" })),
  });
}

/** Jobs to pick from in the Applications job filter (`GET /requirements`, newest first, one page). */
export function useApplicationJobOptions() {
  return useQuery({
    queryKey: ["job-applications", "job-options"],
    queryFn: () => unwrap(api.GET("/requirements", { params: { query: { page: 1, pageSize: MAX_PAGE_SIZE } } })),
  });
}

/** Records that staff opened an application (`POST /job-applications/:id/view`); the first open stamps the view time. */
export function useViewJobApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/job-applications/{id}/view", { params: { path: { id } } })),
    onSuccess: (row) => {
      queryClient.setQueryData(LAST_WRITTEN_APPLICATION, row);
      return queryClient.invalidateQueries({ queryKey: ["job-applications"] });
    },
  });
}
