import { CUSTOM_FILTER_KEYS } from "@/components/patterns/custom-value-filter";
import { activeFilterCount } from "@/components/patterns/filters-popover";

/** The URL keys of the filters in the Requirements "Filters" panel (T-2373); search and status stay in the bar. */
export const REQUIREMENT_PANEL_KEYS = ["client", "approval", "priority", "assignee", ...CUSTOM_FILTER_KEYS] as const;

/** How many panel filters are set, from the values the list already read from the URL and limited to the role. */
export function requirementPanelCount(f: {
  clientId: string | undefined;
  approval: string | undefined;
  priority: string | undefined;
  assigneeId: string | undefined;
  customField: string | undefined;
}): number {
  return activeFilterCount([f.clientId, f.approval, f.priority, f.assigneeId, f.customField]);
}
