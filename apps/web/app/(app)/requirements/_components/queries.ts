import { MAX_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Requirement = components["schemas"]["RequirementResponse"];
export type CreateRequirementBody = components["schemas"]["CreateRequirementDto"];
export type UpdateRequirementBody = components["schemas"]["UpdateRequirementDto"];
export type RequirementListParams = NonNullable<operations["RequirementsController_list"]["parameters"]["query"]>;
export type Employee = components["schemas"]["EmployeeResponse"];
export type AssignmentChange = components["schemas"]["AssignmentChangeResponse"];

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

/** One requirement (`GET /requirements/:id`); archived ones still load. */
export function useRequirement(id: string) {
  return useQuery({
    queryKey: [REQUIREMENTS, "detail", id],
    queryFn: () => unwrap(api.GET("/requirements/{id}", { params: { path: { id } } })),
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

/**
 * Clients for the client filter and the add form (`GET /clients`, sorted by name), in the caller's
 * scope. `status` = `ACTIVE` for the add form (the API only takes active clients). One page of
 * `MAX_PAGE_SIZE` covers the agency; Recruiters can't read clients, so they never call it.
 */
export function useClientOptions(enabled: boolean, status?: "ACTIVE") {
  return useQuery({
    queryKey: [REQUIREMENTS, "clients", status ?? "all"],
    queryFn: () => unwrap(api.GET("/clients", { params: { query: { status, pageSize: MAX_PAGE_SIZE } } })),
    enabled,
  });
}

/**
 * Active team leads and recruiters (`GET /employees?role=…`), for the assignee filter and the assign
 * picker. One page of `MAX_PAGE_SIZE` per role covers the agency. Who of them the caller may assign
 * is `assignableFor` in `format.ts`; the API decides.
 */
export function useRecruitingStaff(enabled: boolean) {
  const tls = useQuery({
    queryKey: [REQUIREMENTS, "staff", "TL"],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: { role: "TL", pageSize: MAX_PAGE_SIZE } } })),
    enabled,
  });
  const recruiters = useQuery({
    queryKey: [REQUIREMENTS, "staff", "RECRUITER"],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: { role: "RECRUITER", pageSize: MAX_PAGE_SIZE } } })),
    enabled,
  });
  const staff: Employee[] | undefined = tls.data && recruiters.data ? [...tls.data.items, ...recruiters.data.items] : undefined;
  return { staff, error: tls.error ?? recruiters.error };
}

export function useCreateRequirement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateRequirementBody) => unwrap(api.POST("/requirements", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

export function useUpdateRequirement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateRequirementBody }) =>
      unwrap(api.PATCH("/requirements/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}

/** Archives a requirement (`POST /requirements/:id/archive`). There is no unarchive. */
export function useArchiveRequirement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/requirements/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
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

/** Takes someone off a requirement (`DELETE /requirements/:id/assignments/:userId`). */
export function useUnassign(requirementId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      unwrap(api.DELETE("/requirements/{id}/assignments/{userId}", { params: { path: { id: requirementId, userId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REQUIREMENTS] }),
  });
}
