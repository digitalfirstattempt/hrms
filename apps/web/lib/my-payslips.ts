import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** Every key of "My payslips" (T-508) starts with this, so one invalidation refreshes all of them. */
export const MY_PAYSLIPS_KEY = "my-payslips";

/**
 * Whether the signed-in person may open their own payslips now (`GET /my-payslips/status`): the
 * `payslip.selfService` setting is on (D-072). The sidebar and the page read it; the API still
 * answers 403 to a call made while it is off. Pass `enabled: false` for a role with no such entry.
 */
export function useMyPayslipsOpen(enabled = true) {
  return useQuery({
    queryKey: [MY_PAYSLIPS_KEY, "status"],
    queryFn: () => unwrap(api.GET("/my-payslips/status")),
    enabled,
  });
}
