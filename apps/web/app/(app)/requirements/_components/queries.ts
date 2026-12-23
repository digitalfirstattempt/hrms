import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, type PositionOutcome, type Stage } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PICKER_PAGE_SIZE, nextPickerPage } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { invalidateStageDependents } from "@/lib/query-keys";

export type VacancyInventory = components["schemas"]["VacancyInventoryPage"];
export type Requirement = components["schemas"]["RequirementResponse"];
export type CreateRequirementBody = components["schemas"]["CreateRequirementDto"];
export type UpdateRequirementBody = components["schemas"]["UpdateRequirementDto"];
export type RequirementListParams = NonNullable<operations["RequirementsController_list"]["parameters"]["query"]>;
export type PipelineCandidate = components["schemas"]["PipelineCandidate"];
export type Employee = components["schemas"]["EmployeeResponse"];
export type AssignmentChange = components["schemas"]["AssignmentChangeResponse"];
export type JobDescriptionBody = components["schemas"]["DraftJobDescriptionDto"];
export type VendorResponsePage = components["schemas"]["RequirementVendorResponsePage"];
export type VendorResponseFilter = NonNullable<operations["RequirementsController_vendorResponsesOf"]["parameters"]["query"]>["response"];
export type StatusRequest = components["schemas"]["RequirementStatusRequestResponse"];
export type StatusRequestBody = components["schemas"]["CreateRequirementStatusRequestDto"];
export type RequirementChange = components["schemas"]["RequirementChangeResponse"];
export type ReplacementDaysRequest = components["schemas"]["ReplacementDaysRequestResponse"];
export type ReplacementDaysRequestBody = components["schemas"]["CreateReplacementDaysRequestDto"];

/** Every key of this module starts with the slug, so one invalidation refreshes the list and the open requirement. */
const REQUIREMENTS = "requirements";

/** One page of requirements (`GET /requirements`). The previous page stays on screen while the next loads. */
export function useRequirements(params: RequirementListParams) {
  return useQuery({
    queryKey: [REQUIREMENTS, "list", params],
    queryFn: () => unwrap(api.GET("/requirements", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Vacancies by state, in total and one page of clients (`GET /requirements/inventory`, T-838, D-195). */
export function useVacancyInventory(page: number) {
  return useQuery({
    // Starts with the slug, so any requirement or stage change refreshes the counts.
    queryKey: [REQUIREMENTS, "inventory", page],
    queryFn: () => unwrap(api.GET("/requirements/inventory", { params: { query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** One requirement (`GET /requirements/:id`); archived ones still load. */
export function useRequirement(id: string) {
  return useQuery({
    queryKey: [REQUIREMENTS, "detail", id],
    queryFn: () => unwrap(api.GET("/requirements/{id}", { params: { path: { id } } })),
  });
}

/**
 * One page of a requirement's candidates by stage (`GET /requirements/:id/pipeline`, T-794), all stages or one. The page also
 * carries the count of every stage. The key is listed in `STAGE_DEPENDENT_KEYS`, so a stage move on the board refreshes it.
 */
export function useRequirementPipeline(id: string, stage: Stage | undefined, page: number, outcome?: PositionOutcome) {
  return useQuery({
    queryKey: [REQUIREMENTS, "pipeline", id, stage ?? "all", outcome ?? "any", page],
    queryFn: () =>
      unwrap(
        api.GET("/requirements/{id}/pipeline", { params: { path: { id }, query: { stage, outcome, page, pageSize: DEFAULT_PAGE_SIZE } } }),
      ),
    placeholderData: keepPreviousData,
  });
}

/** One page of status, openings, priority and fee edits, newest first (`GET /requirements/:id/changes`, D-067). */
export function useRequirementChanges(id: string, page: number) {
  return useQuery({
    // Starts with the slug, so a save refreshes the log.
    queryKey: [REQUIREMENTS, "changes", id, page],
    queryFn: () => unwrap(api.GET("/requirements/{id}/changes", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of who was put on and taken off a requirement, newest first (`GET /requirements/:id/assignment-changes`, D-062). */
export function useAssignmentChanges(id: string, page: number) {
  return useQuery({
    // Starts with the slug, so an assign or remove refreshes the trail.
    queryKey: [REQUIREMENTS, "assignment-changes", id, page],
    queryFn: () => unwrap(api.GET("/requirements/{id}/assignment-changes", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Matches a picker shows at once; the person searches for the rest. */
export const PICKER_SIZE = 8;

/**
 * Clients matching `q` (`GET /clients`, sorted by name), in the caller's scope. `status` = `ACTIVE`
 * for the add form (the API only takes active clients). One page only (T-719): the client filter asks
 * for `MAX_PAGE_SIZE` and offers a search box when there are more, the add form's picker asks for
 * `PICKER_SIZE` and always searches. Recruiters can't read clients, so they never call it.
 */
export function useClientOptions(
  enabled: boolean,
  q: string,
  { status, approvalStatus, pageSize = MAX_PAGE_SIZE }: { status?: "ACTIVE"; approvalStatus?: "APPROVED"; pageSize?: number } = {},
) {
  return useQuery({
    queryKey: [REQUIREMENTS, "clients", status ?? "all", approvalStatus ?? "any", q, pageSize],
    queryFn: () => unwrap(api.GET("/clients", { params: { query: { q: q || undefined, status, approvalStatus, pageSize } } })),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** One client by id (`GET /clients/:id`), to name the client filter's choice when it is not on the current page. */
export function useClientName(id: string | undefined) {
  return useQuery({
    queryKey: [REQUIREMENTS, "client", id],
    queryFn: () => unwrap(api.GET("/clients/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== undefined,
  });
}

/** One person by id (`GET /employees/:id`), to name the assignee filter's choice when it is not on the current page. */
export function useStaffName(id: string | undefined) {
  return useQuery({
    queryKey: [REQUIREMENTS, "staff-name", id],
    queryFn: () => unwrap(api.GET("/employees/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== undefined,
  });
}

export type AssignablePerson = components["schemas"]["AssignablePersonResponse"];

/**
 * The active team leads and recruiters the caller may put on a requirement, matching `q`, a small page at a time with the
 * next page on scroll (`GET /reports/workload/assignable-people`, T-2454). The API applies the caller's line (D-015), sorts
 * by name, leaves out whoever is already on `excludeRequirementId`, and returns each person's load. Pair it with `pagedPicker`.
 */
export function useAssignablePeopleOptions(enabled: boolean, q: string, excludeRequirementId?: string) {
  return useInfiniteQuery({
    queryKey: [REQUIREMENTS, "assignable-people", q, excludeRequirementId ?? null],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET("/reports/workload/assignable-people", {
          params: { query: { q: q || undefined, excludeRequirementId, page: pageParam, pageSize: PICKER_PAGE_SIZE } },
        }),
      ),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** Every client in the caller's scope matching `q`, a small page at a time, for the list's client filter (`GET /clients`, T-2454). */
export function useClientFilterOptions(q: string) {
  return useInfiniteQuery({
    queryKey: [REQUIREMENTS, "client-filter", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/clients", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/**
 * Open jobs and capacity of the people the assign picker lists (`GET /reports/workload/assignees`, T-2070), so it can
 * suggest the one with the most room and warn before going past a capacity. The API leaves out anyone the caller
 * may not assign. Keyed under the slug, so an assign refreshes it.
 */
export function useAssigneeLoad(userIds: string[]) {
  return useQuery({
    queryKey: [REQUIREMENTS, "assignee-load", userIds],
    queryFn: () => unwrap(api.GET("/reports/workload/assignees", { params: { query: { userIds } } })),
    enabled: userIds.length > 0,
    placeholderData: keepPreviousData,
  });
}

export function useCreateRequirement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateRequirementBody) => unwrap(api.POST("/requirements", { body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

export function useUpdateRequirement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateRequirementBody }) =>
      unwrap(api.PATCH("/requirements/{id}", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Archives a requirement (`POST /requirements/:id/archive`). There is no unarchive. */
export function useArchiveRequirement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/requirements/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Publishes a requirement to every active vendor, or withdraws it (`POST /requirements/:id/vendor-publication`, D-210). */
export function useSetVendorPublication(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (published: boolean) =>
      unwrap(api.POST("/requirements/{id}/vendor-publication", { params: { path: { id: requirementId } }, body: { published } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

/** One page of what vendors answered on a job (`GET /requirements/:id/vendor-responses`, T-879, D-259), with the count of each answer. */
export function useRequirementVendorResponses(id: string, response: VendorResponseFilter, page: number) {
  return useQuery({
    queryKey: [REQUIREMENTS, "vendor-responses", id, response ?? "all", page],
    queryFn: () =>
      unwrap(api.GET("/requirements/{id}/vendor-responses", { params: { path: { id }, query: { response, page, pageSize: DEFAULT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

export type ApprovalStep = { action: "submit-for-approval" } | { action: "approve" } | { action: "reject"; reason: string };

/** Submits a requirement for approval, approves it or rejects it with a reason (`POST /requirements/:id/...`, D-234 to D-236). */
export function useRequirementApproval(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (step: ApprovalStep) => {
      const params = { params: { path: { id: requirementId } } };
      if (step.action === "submit-for-approval") return unwrap(api.POST("/requirements/{id}/submit-for-approval", params));
      if (step.action === "approve") return unwrap(api.POST("/requirements/{id}/approve", params));
      return unwrap(api.POST("/requirements/{id}/reject", { ...params, body: { reason: step.reason } }));
    },
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Approves or rejects the JD's fee override (T-2151, D-2451): `POST /requirements/:id/commercial/approve|reject`. */
export function useDecideCommercial(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (step: { action: "approve" } | { action: "reject"; reason: string }) => {
      const params = { params: { path: { id: requirementId } } };
      if (step.action === "approve") return unwrap(api.POST("/requirements/{id}/commercial/approve", params));
      return unwrap(api.POST("/requirements/{id}/commercial/reject", { ...params, body: { reason: step.reason } }));
    },
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Adds or replaces the JD file (`PUT /requirements/:id/jd-file`, multipart; T-2151): the detail sheet, and the add form once the create returns the id. */
export function useUploadJdFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      unwrap(
        api.PUT("/requirements/{id}/jd-file", {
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

/** Removes the JD file without a replacement (`DELETE /requirements/:id/jd-file`, T-2151b); the API logs a change. */
export function useRemoveJdFile(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.DELETE("/requirements/{id}/jd-file", { params: { path: { id: requirementId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

/** The JD file as a blob (`GET /requirements/:id/jd-file`), for a download. */
export function useDownloadJdFile(requirementId: string) {
  return useMutation({
    mutationFn: () => unwrap(api.GET("/requirements/{id}/jd-file", { params: { path: { id: requirementId } }, parseAs: "blob" })),
  });
}

/** Puts a team lead or recruiter on a requirement (`POST /requirements/:id/assignments`). */
export function useAssign(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      unwrap(api.POST("/requirements/{id}/assignments", { params: { path: { id: requirementId } }, body: { userId } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

export type BulkAssignBody = components["schemas"]["BulkAssignRequirementDto"];

/**
 * Sends a requirement to many team leads, recruiters and vendors in one request (`POST /requirements/:id/assignments/bulk`,
 * T-2445). All or nothing; targets already on it come back as skipped. Refreshes the requirement and every vendor's shared list.
 */
export function useAssignMany(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkAssignBody) => unwrap(api.POST("/requirements/{id}/assignments/bulk", { params: { path: { id: requirementId } }, body })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] });
      void queryClient.invalidateQueries({ queryKey: ["vendors", "requirements"] });
    },
  });
}

/**
 * Takes many team leads, recruiters and vendors off a requirement in one request (`POST /requirements/:id/assignments/bulk-remove`,
 * T-2454). All or nothing; anyone not on it comes back as skipped. Refreshes the requirement and every vendor's shared list.
 */
export function useUnassignMany(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkAssignBody) => unwrap(api.POST("/requirements/{id}/assignments/bulk-remove", { params: { path: { id: requirementId } }, body })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] });
      void queryClient.invalidateQueries({ queryKey: ["vendors", "requirements"] });
    },
  });
}

/** Takes someone off a requirement (`DELETE /requirements/:id/assignments/:userId`). */
export function useUnassign(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      unwrap(api.DELETE("/requirements/{id}/assignments/{userId}", { params: { path: { id: requirementId, userId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

/** Whether the server has an AI key (`GET /assistant/job-description/status`, T-801). Off for roles that may not ask for a draft. */
export function useJobDescriptionStatus(enabled: boolean) {
  return useQuery({
    queryKey: [REQUIREMENTS, "job-description-status"],
    queryFn: () => unwrap(api.GET("/assistant/job-description/status")),
    enabled,
  });
}

/** Asks for a job description draft (`POST /assistant/job-description`, T-801). Nothing is saved: the text only fills the form field. */
export function useDraftJobDescription() {
  return useMutation({
    mutationFn: (body: JobDescriptionBody) => unwrap(api.POST("/assistant/job-description", { body })),
  });
}

export type CreatePrescreenQuestionBody = components["schemas"]["CreatePrescreenQuestionDto"];
export type UpdatePrescreenQuestionBody = components["schemas"]["UpdatePrescreenQuestionDto"];

/** Adds a pre-screening question (`POST /requirements/:id/prescreen-questions`, T-888). Under the requirements slug, so the list refreshes. */
export function useCreatePrescreenQuestion(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreatePrescreenQuestionBody) =>
      unwrap(api.POST("/requirements/{requirementId}/prescreen-questions", { params: { path: { requirementId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

export function useUpdatePrescreenQuestion(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdatePrescreenQuestionBody }) =>
      unwrap(api.PATCH("/requirements/{requirementId}/prescreen-questions/{id}", { params: { path: { requirementId, id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

export function useArchivePrescreenQuestion(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      unwrap(api.POST("/requirements/{requirementId}/prescreen-questions/{id}/archive", { params: { path: { requirementId, id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

export type JobVisibility = components["schemas"]["JobVisibilityResponse"];
export type VisibilityOverride = components["schemas"]["VisibilityOverrideRow"];
export type VisibilityOverrideInput = components["schemas"]["SetVisibilityOverrideDto"];

/** Who sees a published job now: the rule, the publication time and the overrides (`GET /requirements/:id/vendor-visibility`, T-883, D-361). */
export function useJobVisibility(id: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: [REQUIREMENTS, "visibility", id, page],
    queryFn: () => unwrap(api.GET("/requirements/{id}/vendor-visibility", { params: { path: { id }, query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** Sets an override (`PUT`) or clears it (`POST .../clear`); each needs a reason, the API keeps it in the log. */
export function useVisibilityOverride(id: string) {
  const queryClient = useQueryClient();
  const done = () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS, "visibility", id] });
  const set = useMutation({
    mutationFn: (body: VisibilityOverrideInput) => unwrap(api.PUT("/requirements/{id}/vendor-visibility", { params: { path: { id } }, body })),
    onSuccess: done,
  });
  const clear = useMutation({
    mutationFn: (body: { vendorId?: string; reason: string }) =>
      unwrap(api.POST("/requirements/{id}/vendor-visibility/clear", { params: { path: { id } }, body })),
    onSuccess: done,
  });
  return { set, clear };
}

/** The same active vendors for the override form's picker, a small page at a time with the next page on scroll (T-2444a). */
export function useVendorPickerOptions(enabled: boolean, q: string) {
  return useInfiniteQuery({
    queryKey: [REQUIREMENTS, "vendor-picker", q],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/vendors", { params: { query: { q: q || undefined, status: "ACTIVE", page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    enabled,
    placeholderData: keepPreviousData,
  });
}

export type PayoutTerm = components["schemas"]["RequirementPayoutTermResponse"];

/** The terms the caller may read on a requirement (`GET /requirements/:id/payout-terms`, T-1733): everyone's for Owner and Manager, own for the rest. */
export function usePayoutTerms(requirementId: string) {
  return useQuery({
    queryKey: [REQUIREMENTS, "payout-terms", requirementId],
    queryFn: () => unwrap(api.GET("/requirements/{id}/payout-terms", { params: { path: { id: requirementId }, query: { pageSize: MAX_PAGE_SIZE } } })),
  });
}

type PayoutTermBody = components["schemas"]["SetPayoutTermDto"];

/** Sets one recruiter's or vendor's term (`PUT .../assignments/:userId/payout-term` or `.../vendors/:vendorId/payout-term`). */
export function useSetPayoutTerm(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ party, body }: { party: { userId: string } | { vendorId: string }; body: PayoutTermBody }) =>
      "userId" in party
        ? unwrap(api.PUT("/requirements/{id}/assignments/{userId}/payout-term", { params: { path: { id: requirementId, userId: party.userId } }, body }))
        : unwrap(api.PUT("/requirements/{id}/vendors/{vendorId}/payout-term", { params: { path: { id: requirementId, vendorId: party.vendorId } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

type SamePayoutTermBody = components["schemas"]["SetSamePayoutTermDto"];

/** One term for every recruiter, every vendor or both on the job (`PUT /requirements/:id/payout-terms/same`, Owner and Manager). */
export function useSetSamePayoutTerm(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SamePayoutTermBody) => unwrap(api.PUT("/requirements/{id}/payout-terms/same", { params: { path: { id: requirementId } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

export type PayoutTermChange = components["schemas"]["RequirementPayoutTermChangeResponse"];

/** One page of payout term sets, changes and clears, newest first (`GET /requirements/:id/payout-term-changes`). */
export function usePayoutTermChanges(requirementId: string, page: number) {
  return useQuery({
    // Under the payout-terms key, so every set or clear refreshes the history.
    queryKey: [REQUIREMENTS, "payout-terms", requirementId, "changes", page],
    queryFn: () => unwrap(api.GET("/requirements/{id}/payout-term-changes", { params: { path: { id: requirementId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

export type ApplyLink = components["schemas"]["ApplyLinkResponse"];

/** The requirement's public apply link and how many applications came through it (`GET /requirements/:id/apply-link`, T-1645). */
export function useApplyLink(requirementId: string) {
  return useQuery({
    queryKey: [REQUIREMENTS, "apply-link", requirementId],
    queryFn: () => unwrap(api.GET("/requirements/{id}/apply-link", { params: { path: { id: requirementId } } })),
  });
}

/** Turns the apply link on (the same link when there is one) or off. The answer replaces the cached link. */
export function useSetApplyLink(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) =>
      on
        ? unwrap(api.POST("/requirements/{id}/apply-link", { params: { path: { id: requirementId } } }))
        : unwrap(api.POST("/requirements/{id}/apply-link/disable", { params: { path: { id: requirementId } } })),
    onSuccess: (link) => {
      queryClient.setQueryData([REQUIREMENTS, "apply-link", requirementId], link);
      // The requirement carries `publishedOnWebsite`, which the edit form starts from (T-2507).
      return queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] });
    },
  });
}

export type RequirementCover = components["schemas"]["RequirementCoverResponse"];
export type CreateCoverBody = components["schemas"]["CreateRequirementCoverDto"];

/** One page of the requirement's covers, newest first (`GET /requirements/:id/covers`, T-1644). */
export function useCovers(requirementId: string, page = 1, enabled = true) {
  return useQuery({
    queryKey: [REQUIREMENTS, "covers", requirementId, page],
    queryFn: () => unwrap(api.GET("/requirements/{id}/covers", { params: { path: { id: requirementId }, query: { page } } })),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/**
 * Every running cover of a requirement (`GET /requirements/:id/covers?status=ACTIVE`, T-2131), for the assignee list's
 * "Covering X until" line. A running cover is one per covering assignee, so the largest page holds them all
 * (`MAX_ASSIGNEES` is 50).
 */
export function useActiveCovers(requirementId: string, enabled = true) {
  return useQuery({
    queryKey: [REQUIREMENTS, "covers", requirementId, "active"],
    queryFn: () =>
      unwrap(api.GET("/requirements/{id}/covers", { params: { path: { id: requirementId }, query: { status: "ACTIVE", pageSize: MAX_PAGE_SIZE } } })),
    enabled,
  });
}

/** Sets up a cover (`POST /requirements/:id/covers`, Owner and Manager). The swap changes the assignees, so the whole module refreshes. */
export function useCreateCover(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCoverBody) => unwrap(api.POST("/requirements/{id}/covers", { params: { path: { id: requirementId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

/** Ends a cover now (`POST /requirements/:id/covers/:coverId/cancel`). */
export function useCancelCover(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (coverId: string) =>
      unwrap(api.POST("/requirements/{id}/covers/{coverId}/cancel", { params: { path: { id: requirementId, coverId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

/** The optional reminder email of an assigned person (`POST /requirements/:id/email-reminder`, T-1768). */
export function useSendReminder(requirementId: string) {
  return useMutation({
    mutationFn: () => unwrap(api.POST("/requirements/{id}/email-reminder", { params: { path: { id: requirementId } } })),
  });
}

/** One page of hold and close requests with their decisions, newest first (`GET /requirements/:id/status-requests`, T-1734). */
export function useStatusRequests(id: string, page: number) {
  return useQuery({
    queryKey: [REQUIREMENTS, "status-requests", id, page],
    queryFn: () => unwrap(api.GET("/requirements/{id}/status-requests", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Asks the Owner to put a requirement On hold or close it, with a reason (`POST /requirements/:id/status-requests`). */
export function useAskStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: StatusRequestBody }) =>
      unwrap(api.POST("/requirements/{id}/status-requests", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

export type StatusRequestStep = { action: "approve" } | { action: "reject"; reason: string } | { action: "cancel" };

/** The Owner approves or rejects a waiting request; the asker cancels it. */
export function useDecideStatusRequest(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, step }: { requestId: string; step: StatusRequestStep }) => {
      const params = { params: { path: { id: requirementId, requestId } } };
      if (step.action === "approve") return unwrap(api.POST("/requirements/{id}/status-requests/{requestId}/approve", params));
      if (step.action === "cancel") return unwrap(api.POST("/requirements/{id}/status-requests/{requestId}/cancel", params));
      return unwrap(api.POST("/requirements/{id}/status-requests/{requestId}/reject", { ...params, body: { reason: step.reason } }));
    },
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** One page of a Team Lead's replacement days requests, newest first (`GET /requirements/:id/replacement-days-requests`, T-1746). */
export function useReplacementDaysRequests(id: string, page: number) {
  return useQuery({
    queryKey: [REQUIREMENTS, "replacement-days-requests", id, page],
    queryFn: () => unwrap(api.GET("/requirements/{id}/replacement-days-requests", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** A Team Lead asks the client's Manager or the Owner to change the replacement days (`POST .../replacement-days-requests`). */
export function useAskReplacementDays(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ReplacementDaysRequestBody) =>
      unwrap(api.POST("/requirements/{id}/replacement-days-requests", { params: { path: { id: requirementId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

/** The client's Manager or the Owner approves or rejects a waiting request; the asker withdraws it. */
export function useDecideReplacementDays(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, step }: { requestId: string; step: StatusRequestStep }) => {
      const params = { params: { path: { id: requirementId, requestId } } };
      if (step.action === "approve") return unwrap(api.POST("/requirements/{id}/replacement-days-requests/{requestId}/approve", params));
      if (step.action === "cancel") return unwrap(api.POST("/requirements/{id}/replacement-days-requests/{requestId}/cancel", params));
      return unwrap(api.POST("/requirements/{id}/replacement-days-requests/{requestId}/reject", { ...params, body: { reason: step.reason } }));
    },
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

export type ClientTrackerParams = NonNullable<operations["SubmissionsController_clientTracker"]["parameters"]["query"]>;

/**
 * One page of aligned candidates with their client form answers (`GET /submissions/client-tracker`, T-2465): of one
 * client with its live fields when `clientId` is set, else of every client in the caller's scope (T-2492). Under the
 * slug, so Fill client form refreshes it.
 */
export function useClientTracker(params: ClientTrackerParams) {
  return useQuery({
    queryKey: [REQUIREMENTS, "client-tracker", params],
    queryFn: () => unwrap(api.GET("/submissions/client-tracker", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * The tracker's client choices (T-2503): every client with a row in the caller's tracker, whatever its jobs' status, a
 * small page at a time (`GET /submissions/client-tracker/clients`).
 */
export function useTrackerClientOptions(q: string) {
  return useInfiniteQuery({
    queryKey: [REQUIREMENTS, "tracker-clients", q],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/submissions/client-tracker/clients", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** The tracker's position choices (T-2503): every job with a row in the caller's tracker, any status, of one client when `clientId` is set. */
export function useTrackerRequirementOptions(clientId: string | undefined, q: string) {
  return useInfiniteQuery({
    queryKey: [REQUIREMENTS, "tracker-requirements", clientId ?? "", q],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET("/submissions/client-tracker/requirements", { params: { query: { clientId, q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } }),
      ),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** The tracker's Aligned by choices (T-2503): the people who own a row in the caller's tracker. */
export function useTrackerOwnerOptions(q: string) {
  return useInfiniteQuery({
    queryKey: [REQUIREMENTS, "tracker-owners", q],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/submissions/client-tracker/owners", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** The tracker's vendor choices (T-2512): the vendors with a candidate in the caller's tracker. */
export function useTrackerVendorOptions(q: string) {
  return useInfiniteQuery({
    queryKey: [REQUIREMENTS, "tracker-vendors", q],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/submissions/client-tracker/vendors", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** The CSV of every row the tracker's filters match, in its order (`GET /submissions/client-tracker/export`, T-2512). */
export function useExportClientTracker() {
  return useMutation({
    mutationFn: (params: Omit<ClientTrackerParams, "page" | "pageSize">) =>
      unwrap(api.GET("/submissions/client-tracker/export", { params: { query: params }, parseAs: "blob" })),
  });
}

/**
 * One tracker choice by id (T-2503), to name the value a link carries when the loaded pages lack it: null when it has no
 * row in the caller's tracker. Off while `id` is undefined.
 */
export function useTrackerClientChoice(id: string | undefined) {
  return useQuery({
    queryKey: [REQUIREMENTS, "tracker-client", id],
    queryFn: async () => (await unwrap(api.GET("/submissions/client-tracker/clients", { params: { query: { id, pageSize: 1 } } }))).items[0] ?? null,
    enabled: id !== undefined,
  });
}

export function useTrackerRequirementChoice(id: string | undefined) {
  return useQuery({
    queryKey: [REQUIREMENTS, "tracker-requirement", id],
    queryFn: async () => (await unwrap(api.GET("/submissions/client-tracker/requirements", { params: { query: { id, pageSize: 1 } } }))).items[0] ?? null,
    enabled: id !== undefined,
  });
}

export function useTrackerOwnerChoice(id: string | undefined) {
  return useQuery({
    queryKey: [REQUIREMENTS, "tracker-owner", id],
    queryFn: async () => (await unwrap(api.GET("/submissions/client-tracker/owners", { params: { query: { id, pageSize: 1 } } }))).items[0] ?? null,
    enabled: id !== undefined,
  });
}

export function useTrackerVendorChoice(id: string | undefined) {
  return useQuery({
    queryKey: [REQUIREMENTS, "tracker-vendor", id],
    queryFn: async () => (await unwrap(api.GET("/submissions/client-tracker/vendors", { params: { query: { id, pageSize: 1 } } }))).items[0] ?? null,
    enabled: id !== undefined,
  });
}
