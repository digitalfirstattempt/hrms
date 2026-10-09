import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Employee = components["schemas"]["EmployeeResponse"];
export type OrgNode = components["schemas"]["OrgNode"];
export type CreateEmployeeBody = components["schemas"]["CreateEmployeeDto"];
export type UpdateEmployeeBody = components["schemas"]["UpdateEmployeeDto"];
export type EmployeeListParams = NonNullable<operations["EmployeesController_list"]["parameters"]["query"]>;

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

export function useCreateEmployee() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateEmployeeBody) => unwrap(api.POST("/employees", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EMPLOYEES] }),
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EMPLOYEES] }),
  });
}
