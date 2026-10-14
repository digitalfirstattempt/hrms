import { MAX_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Vendor = components["schemas"]["VendorResponse"];
export type CreateVendorBody = components["schemas"]["CreateVendorDto"];
export type UpdateVendorBody = components["schemas"]["UpdateVendorDto"];
export type CreateVendorLoginBody = components["schemas"]["CreateVendorLoginDto"];
export type VendorListParams = NonNullable<operations["VendorsController_list"]["parameters"]["query"]>;

export type VendorPerformanceParams = NonNullable<operations["VendorsController_performanceList"]["parameters"]["query"]>;

/** Every key of this module starts with the slug, so one invalidation refreshes the list and the open vendor. */
const VENDORS = "vendors";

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

/** One vendor (`GET /vendors/:id`); archived vendors still load. */
export function useVendor(id: string) {
  return useQuery({
    queryKey: [VENDORS, "detail", id],
    queryFn: () => unwrap(api.GET("/vendors/{id}", { params: { path: { id } } })),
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

/** Sets a new password on the vendor's login (`POST /vendors/:id/login/reset`); its open sessions end. */
export function useResetVendorLogin(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => unwrap(api.POST("/vendors/{id}/login/reset", { params: { path: { id } }, body: { password } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [VENDORS] }),
  });
}
