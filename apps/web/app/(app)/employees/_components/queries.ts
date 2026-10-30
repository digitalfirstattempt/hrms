import type { IdentitySecretField } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { invalidateStaffOptions } from "@/lib/query-keys";

export type Employee = components["schemas"]["EmployeeResponse"];
export type OrgNode = components["schemas"]["OrgNode"];
export type CreateEmployeeBody = components["schemas"]["CreateEmployeeDto"];
export type UpdateEmployeeBody = components["schemas"]["UpdateEmployeeDto"];
export type EmployeeListParams = NonNullable<operations["EmployeesController_list"]["parameters"]["query"]>;
export type EmployeeChange = components["schemas"]["EmployeeChangeResponse"];

/** Every key of this module starts with the slug, so one invalidation refreshes the list and the tree. */
const EMPLOYEES = "employees";

/** One page of the directory (`GET /employees`). The previous page stays on screen while the next loads. */
export function useEmployees(params: EmployeeListParams) {
  return useQuery({
    queryKey: [EMPLOYEES, "list", params],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Every active person as a tree (`GET /employees/org-tree`, D-013). */
export function useOrgTree() {
  return useQuery({
    queryKey: [EMPLOYEES, "org-tree"],
    queryFn: () => unwrap(api.GET("/employees/org-tree")),
  });
}

/** The Owner's rule for whose salary Accounts may set (`GET /employees/salary-rule`, T-111, D-073). Owner and Accounts only. */
export function useSalaryRule(enabled: boolean) {
  return useQuery({
    queryKey: [EMPLOYEES, "salary-rule"],
    queryFn: () => unwrap(api.GET("/employees/salary-rule")),
    enabled,
  });
}

/** One page of a person's role, line and archive log, newest first (`GET /employees/:id/changes`, D-060). */
export function useEmployeeChanges(id: string, page: number) {
  return useQuery({
    // Starts with the slug, so an edit or archive (which can add a row) refreshes the log.
    queryKey: [EMPLOYEES, "changes", id, page],
    queryFn: () => unwrap(api.GET("/employees/{id}/changes", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

export function useCreateEmployee() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateEmployeeBody) => unwrap(api.POST("/employees", { body })),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: [EMPLOYEES] }), invalidateStaffOptions(queryClient)]),
  });
}

/** Sets or clears a salary (`PATCH /employees/:id/salary`, Owner and Accounts only, D-014). */
export function useSetSalary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, salaryPaise }: { id: string; salaryPaise: number | null }) =>
      unwrap(api.PATCH("/employees/{id}/salary", { params: { path: { id } }, body: { salaryPaise } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EMPLOYEES] }),
  });
}

/** Edits a profile, role or reporting line. Moving a recruiter is `{ reportsToId }`. */
export function useUpdateEmployee() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateEmployeeBody }) =>
      unwrap(api.PATCH("/employees/{id}", { params: { path: { id } }, body })),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: [EMPLOYEES] }), invalidateStaffOptions(queryClient)]),
  });
}

export type EmployeeDocument = components["schemas"]["EmployeeDocumentResponse"];

/** One page of an employee's live documents (`GET /employees/:id/documents`, D-056). 403 for a role with no access. */
export function useEmployeeDocuments(employeeId: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: [EMPLOYEES, "documents", employeeId, { page, pageSize }],
    queryFn: () => unwrap(api.GET("/employees/{id}/documents", { params: { path: { id: employeeId }, query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** Adds a document (`POST /employees/:id/documents`, multipart, Owner and Accounts only). */
export function useUploadEmployeeDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ employeeId, file }: { employeeId: string; file: File }) =>
      unwrap(
        api.POST("/employees/{id}/documents", {
          params: { path: { id: employeeId } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: (_saved, { employeeId }) => queryClient.invalidateQueries({ queryKey: [EMPLOYEES, "documents", employeeId] }),
  });
}

/** The file as a blob (`GET /employees/:id/documents/:documentId`), for a download link. */
export function useDownloadEmployeeDocument() {
  return useMutation({
    mutationFn: ({ employeeId, documentId }: { employeeId: string; documentId: string }) =>
      unwrap(api.GET("/employees/{id}/documents/{documentId}", { params: { path: { id: employeeId, documentId } }, parseAs: "blob" })),
  });
}

/** Archives a document (`POST /employees/:id/documents/:documentId/archive`, Owner and Accounts only). */
export function useArchiveEmployeeDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ employeeId, documentId }: { employeeId: string; documentId: string }) =>
      unwrap(api.POST("/employees/{id}/documents/{documentId}/archive", { params: { path: { id: employeeId, documentId } } })),
    onSuccess: (_done, { employeeId }) => queryClient.invalidateQueries({ queryKey: [EMPLOYEES, "documents", employeeId] }),
  });
}

export type EmployeeIdentity = components["schemas"]["EmployeeIdentityResponse"];
export type UpdateEmployeeIdentityBody = components["schemas"]["UpdateEmployeeIdentityDto"];

/** A person's identity and bank details, masked (`GET /employees/:id/identity`, D-096). 403 for a role with no access. */
export function useEmployeeIdentity(employeeId: string) {
  return useQuery({
    queryKey: [EMPLOYEES, "identity", employeeId],
    queryFn: () => unwrap(api.GET("/employees/{id}/identity", { params: { path: { id: employeeId } } })),
  });
}

/** Sets or clears identity and bank fields (`PATCH /employees/:id/identity`, Owner and Accounts, never your own). */
export function useUpdateEmployeeIdentity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ employeeId, body }: { employeeId: string; body: UpdateEmployeeIdentityBody }) =>
      unwrap(api.PATCH("/employees/{id}/identity", { params: { path: { id: employeeId } }, body })),
    onSuccess: (saved, { employeeId }) => queryClient.setQueryData([EMPLOYEES, "identity", employeeId], saved),
  });
}

/**
 * Asks for one secret value in plain text (`POST /employees/:id/identity/reveal`). The API logs every
 * reveal. A mutation, not a query, with `gcTime: 0`: the value is never kept in the query cache, it
 * only lives in the component that shows it.
 */
export function useRevealIdentity() {
  return useMutation({
    gcTime: 0,
    mutationFn: ({ employeeId, field }: { employeeId: string; field: IdentitySecretField }) =>
      unwrap(api.POST("/employees/{id}/identity/reveal", { params: { path: { id: employeeId } }, body: { field } })),
  });
}
