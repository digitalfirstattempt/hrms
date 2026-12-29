import { CUSTOM_FILTER_KEYS } from "@/components/patterns/custom-value-filter";
import { activeFilterCount } from "@/components/patterns/filters-popover";

/** The URL keys of the filters in the Clients "Filters" panel (T-2373); search, status and the fee revision chip stay in the bar. */
export const CLIENT_PANEL_KEYS = ["approval", "service", "manager", ...CUSTOM_FILTER_KEYS] as const;

/** How many panel filters are set, from the values the list already read from the URL (manager only for the Owner). */
export function clientPanelCount(f: { approvalStatus: string | undefined; serviceType: string | undefined; managerId: string | undefined; customField: string | undefined }): number {
  return activeFilterCount([f.approvalStatus, f.serviceType, f.managerId, f.customField]);
}
