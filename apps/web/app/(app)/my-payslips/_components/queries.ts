import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { MY_PAYSLIPS_KEY } from "@/lib/my-payslips";
import { saveBlob } from "@/lib/save-blob";

export type MyPayslip = components["schemas"]["PayslipResponse"];
export type MyPayslipListParams = NonNullable<operations["MyPayslipsController_list"]["parameters"]["query"]>;

/** One page of the caller's own payslips (`GET /my-payslips`). */
export function useMyPayslips(params: MyPayslipListParams) {
  return useQuery({
    queryKey: [MY_PAYSLIPS_KEY, "list", params],
    queryFn: () => unwrap(api.GET("/my-payslips", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Fetches one own payslip as a PDF and hands it to the browser as a download. */
export function useDownloadMyPayslip() {
  return useMutation({
    mutationFn: async ({ id, fileName }: { id: string; fileName: string }) => {
      const blob = await unwrap(api.GET("/my-payslips/{id}/pdf", { params: { path: { id } }, parseAs: "blob" }));
      saveBlob(blob, fileName);
    },
  });
}
