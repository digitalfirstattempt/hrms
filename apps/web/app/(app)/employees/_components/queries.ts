import type { IdentitySecretField, RecordScope } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PICKER_PAGE_SIZE, nextPickerPage } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { invalidateEmployees } from "@/lib/query-keys";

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
    onSuccess: () => invalidateEmployees(queryClient),
  });
}

/** Sets or clears a salary (`PATCH /employees/:id/salary`, Owner and Accounts only, D-014). */
export function useSetSalary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, salaryPaise, basicSalaryPaise, noticePeriodDays }: { id: string; salaryPaise: number | null; basicSalaryPaise?: number | null; noticePeriodDays?: number | null }) =>
      unwrap(api.PATCH("/employees/{id}/salary", { params: { path: { id } }, body: { salaryPaise, basicSalaryPaise, noticePeriodDays } })),
    onSuccess: () => invalidateEmployees(queryClient),
  });
}

/** Sets a TL's or Recruiter's record scope and branch (`PATCH /employees/:id/record-access`, Owner only, D-591). */
export function useSetRecordAccess() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; recordScope: RecordScope | null; branch: string | null }) =>
      unwrap(api.PATCH("/employees/{id}/record-access", { params: { path: { id } }, body })),
    onSuccess: () => invalidateEmployees(queryClient),
  });
}

/** Edits a profile, role or reporting line. Moving a recruiter is `{ reportsToId }`. */
export function useUpdateEmployee() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateEmployeeBody }) =>
      unwrap(api.PATCH("/employees/{id}", { params: { path: { id } }, body })),
    onSuccess: () => invalidateEmployees(queryClient),
  });
}

/** Archives a person who left (`POST /employees/:id/archive`). 400 while they have reports, clients or vendors. */
export function useArchiveEmployee() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/employees/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => invalidateEmployees(queryClient),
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

export type AssetAssignment = components["schemas"]["AssetAssignmentResponse"];
export type Asset = components["schemas"]["AssetResponse"];
export type CreateAssetBody = components["schemas"]["CreateAssetDto"];

/** One page of what a person holds and held (`GET /employees/:id/assets`, D-105). 403 for a role with no access. */
export function useEmployeeAssets(employeeId: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: [EMPLOYEES, "assets", employeeId, { page, pageSize }],
    queryFn: () => unwrap(api.GET("/employees/{id}/assets", { params: { path: { id: employeeId }, query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * Assets nobody holds that match `q` (`GET /assets?available=true`, Owner and Manager), for the assign picker: searched on
 * the server, a small page at a time with the next page on scroll (T-719, T-2444a).
 */
export function useAvailableAssets(q: string) {
  return useInfiniteQuery({
    queryKey: [EMPLOYEES, "asset-stock", { q }],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/assets", { params: { query: { available: true, q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** Adds an asset to stock (`POST /assets`, Owner and Manager). */
export function useCreateAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAssetBody) => unwrap(api.POST("/assets", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EMPLOYEES, "asset-stock"] }),
  });
}

/** Gives an asset to a person (`POST /employees/:id/assets`, Owner and Manager in reach). */
export function useAssignAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ employeeId, assetId, fromDate }: { employeeId: string; assetId: string; fromDate?: string }) =>
      unwrap(api.POST("/employees/{id}/assets", { params: { path: { id: employeeId } }, body: { assetId, fromDate } })),
    onSuccess: (_saved, { employeeId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [EMPLOYEES, "assets", employeeId] }),
        queryClient.invalidateQueries({ queryKey: [EMPLOYEES, "asset-stock"] }),
      ]),
  });
}

/** Takes an asset back (`POST /employees/:id/assets/:assignmentId/return`, Owner and Manager in reach). */
export function useTakeBackAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ employeeId, assignmentId, returnedOn }: { employeeId: string; assignmentId: string; returnedOn?: string }) =>
      unwrap(api.POST("/employees/{id}/assets/{assignmentId}/return", { params: { path: { id: employeeId, assignmentId } }, body: { returnedOn } })),
    onSuccess: (_saved, { employeeId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [EMPLOYEES, "assets", employeeId] }),
        queryClient.invalidateQueries({ queryKey: [EMPLOYEES, "asset-stock"] }),
      ]),
  });
}

export type Deployment = components["schemas"]["DeploymentResponse"];
export type CreateDeploymentBody = components["schemas"]["CreateDeploymentDto"];
export type UpdateDeploymentBody = components["schemas"]["UpdateDeploymentDto"];

/** One page of an employee's deployments, live ones first (`GET /deployments?userId`, D-270). Owner, Manager (their clients) and Accounts. */
export function useEmployeeDeployments(userId: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: [EMPLOYEES, "deployments", userId, { page, pageSize }],
    queryFn: () => unwrap(api.GET("/deployments", { params: { query: { userId, page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** Clients matching `q` for the deployment forms' picker (`GET /clients`), a small page at a time with the next page on scroll (T-2444a). */
export function useDeploymentClients(q: string) {
  return useInfiniteQuery({
    queryKey: [EMPLOYEES, "deployment-clients", { q }],
    queryFn: ({ pageParam }) => unwrap(api.GET("/clients", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** The client's agreements for the contract choice (`GET /clients/:clientId/agreements`). */
export function useDeploymentAgreements(clientId: string | null) {
  return useQuery({
    queryKey: [EMPLOYEES, "deployment-agreements", clientId],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/agreements", { params: { path: { clientId: clientId as string }, query: { page: 1 } } })),
    enabled: clientId !== null,
  });
}

/** Deploys a person (`POST /deployments`, Owner and Manager). */
export function useCreateDeployment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateDeploymentBody) => unwrap(api.POST("/deployments", { body })),
    onSuccess: () => invalidateEmployees(queryClient),
  });
}

/** Edits a deployment, moves its status or ends it (`PATCH /deployments/:id`, Owner and Manager). */
export function useUpdateDeployment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateDeploymentBody }) => unwrap(api.PATCH("/deployments/{id}", { params: { path: { id } }, body })),
    onSuccess: () => invalidateEmployees(queryClient),
  });
}

export type DeploymentEvent = components["schemas"]["DeploymentEventResponse"];
export type ContractImpact = components["schemas"]["ContractImpactResponse"];
export type Settlement = components["schemas"]["SettlementResponse"];
export type TransferBody = components["schemas"]["TransferDeploymentDto"];
export type ExitBody = components["schemas"]["ExitDeploymentDto"];

const DEPLOYMENT_DETAIL = "deployment-detail";

/** Lifecycle events of one deployment, newest first (`GET /deployments/:id/events`, T-904). */
export function useDeploymentEvents(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [EMPLOYEES, DEPLOYMENT_DETAIL, id, "events"],
    queryFn: () => unwrap(api.GET("/deployments/{id}/events", { params: { path: { id }, query: { page: 1, pageSize: 20 } } })),
    enabled,
  });
}

/** The contract and headcount an exit touches (`GET /deployments/:id/contract-impact`, read-only). */
export function useContractImpact(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [EMPLOYEES, DEPLOYMENT_DETAIL, id, "impact"],
    queryFn: () => unwrap(api.GET("/deployments/{id}/contract-impact", { params: { path: { id } } })),
    enabled,
  });
}

/** The exit's settlement draft (`GET /deployments/:id/settlement`, Owner and Accounts). A 404 means none was made. */
export function useSettlement(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [EMPLOYEES, DEPLOYMENT_DETAIL, id, "settlement"],
    queryFn: () => unwrap(api.GET("/deployments/{id}/settlement", { params: { path: { id } } })),
    enabled,
  });
}

function useLifecycleWrite<TVars, TData>(write: (vars: TVars) => Promise<TData>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: () => invalidateEmployees(queryClient),
  });
}

export function useConfirmJoining() {
  return useLifecycleWrite((id: string) => unwrap(api.POST("/deployments/{id}/confirm-joining", { params: { path: { id } }, body: {} })));
}

export function useTransferDeployment() {
  return useLifecycleWrite(({ id, body }: { id: string; body: TransferBody }) => unwrap(api.POST("/deployments/{id}/transfer", { params: { path: { id } }, body })));
}

export function useExitDeployment() {
  return useLifecycleWrite(({ id, body }: { id: string; body: ExitBody }) => unwrap(api.POST("/deployments/{id}/exit", { params: { path: { id } }, body })));
}

export function useCalculateSettlement() {
  return useLifecycleWrite((id: string) => unwrap(api.POST("/deployments/{id}/settlement/calculate", { params: { path: { id } } })));
}

export function useApproveSettlement() {
  return useLifecycleWrite((id: string) => unwrap(api.POST("/deployments/{id}/settlement/approve", { params: { path: { id } } })));
}

export type LoginWindow = components["schemas"]["LoginWindowResponse"];
export type CreateLoginWindowBody = components["schemas"]["CreateLoginWindowDto"];

/** One person's temporary sign-in windows, newest first (`GET /login-windows?userId=`, T-1696). Owner and Manager. */
export function useLoginWindows(userId: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: [EMPLOYEES, "login-windows", userId, { page, pageSize }],
    queryFn: () => unwrap(api.GET("/login-windows", { params: { query: { userId, page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** Approves a window (`POST /login-windows`); the approver is the session user. */
export function useCreateLoginWindow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateLoginWindowBody) => unwrap(api.POST("/login-windows", { body })),
    onSuccess: (_saved, { userId }) => queryClient.invalidateQueries({ queryKey: [EMPLOYEES, "login-windows", userId] }),
  });
}

/** Withdraws a window still standing (`POST /login-windows/:id/revoke`). */
export function useRevokeLoginWindow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (window: LoginWindow) => unwrap(api.POST("/login-windows/{id}/revoke", { params: { path: { id: window.id } } })),
    onSettled: (_saved, _error, window) => queryClient.invalidateQueries({ queryKey: [EMPLOYEES, "login-windows", window.user.id] }),
  });
}
