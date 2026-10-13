import { MAX_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Vendor = components["schemas"]["VendorResponse"];
export type CreateVendorBody = components["schemas"]["CreateVendorDto"];
export type UpdateVendorBody = components["schemas"]["UpdateVendorDto"];
export type VendorListParams = NonNullable<operations["VendorsController_list"]["parameters"]["query"]>;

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
