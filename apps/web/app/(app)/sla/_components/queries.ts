import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type SlaRow = components["schemas"]["SlaRow"];
export type SlaListParams = NonNullable<operations["SlaController_list"]["parameters"]["query"]>;

/** One page of running SLA clocks of one kind (`GET /sla`). The previous page stays on screen while the next loads. */
export function useSla(params: SlaListParams) {
  return useQuery({
    queryKey: ["sla", "list", params],
    queryFn: () => unwrap(api.GET("/sla", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}
