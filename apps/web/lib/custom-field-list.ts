import { CUSTOM_FIELDS_MAX_PER_ENTITY, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, type CustomFieldEntity } from "@fa/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type CustomField = components["schemas"]["CustomFieldResponse"];

/** First segment of every custom-field query key, so the Settings writes refresh every form that reads the list. */
export const CUSTOM_FIELDS = "custom-fields";

/** Record kinds whose forms and sheets show their custom fields. The rest wait for T-2425 to T-2427. */
export const CUSTOM_FIELD_ENTITIES_IN_FORMS: readonly CustomFieldEntity[] = ["CANDIDATE"];

/**
 * The live custom fields of one record kind, in the Owner's order (`GET /custom-fields?entity=`; T-2424, D-22407). Read by
 * Settings (to manage them) and by each form, sheet and filter that shows them. The API allows at most
 * `CUSTOM_FIELDS_MAX_PER_ENTITY` live fields per kind, which fit one page.
 */
export function useCustomFields(entity: CustomFieldEntity, enabled = true) {
  return useQuery({
    queryKey: [CUSTOM_FIELDS, entity, "list"],
    queryFn: () => unwrap(api.GET("/custom-fields", { params: { query: { entity, page: 1, pageSize: Math.min(CUSTOM_FIELDS_MAX_PER_ENTITY, MAX_PAGE_SIZE) } } })),
    enabled,
  });
}

/** The archived fields of one record kind (`archived=true`, Owner only, T-2424a), for Restore in Settings. */
export function useArchivedCustomFields(entity: CustomFieldEntity, page: number, enabled: boolean) {
  return useQuery({
    queryKey: [CUSTOM_FIELDS, entity, "archived", page],
    queryFn: () => unwrap(api.GET("/custom-fields", { params: { query: { entity, archived: true, page, pageSize: DEFAULT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}
