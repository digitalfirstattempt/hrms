import { MAX_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type AuditEvent = components["schemas"]["AuditEventResponse"];
export type AuditListParams = NonNullable<operations["AuditController_list"]["parameters"]["query"]>;

const AUDIT = "audit";

/** One page of audit events (`GET /audit-events`). The previous page stays on screen while the next loads. */
export function useAuditEvents(params: AuditListParams) {
  return useQuery({
    queryKey: [AUDIT, "list", params],
    queryFn: () => unwrap(api.GET("/audit-events", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of people matching `q` for the "Who" filter (`GET /employees`, active people). */
export function useAuditActors(q: string) {
  return useQuery({
    queryKey: [AUDIT, "actors", q],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: { q: q || undefined, pageSize: MAX_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** One person by id (`GET /employees/:id`), to name the filter's choice when it is not on the current page (an archived person). */
export function useAuditActorName(id: string | undefined) {
  return useQuery({
    queryKey: [AUDIT, "actor-name", id],
    queryFn: () => unwrap(api.GET("/employees/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== undefined,
  });
}
