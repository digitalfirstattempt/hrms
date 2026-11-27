import { activeFilterCount } from "@/components/patterns/filters-popover";

/** The URL keys of the filters in the Vendors "Filters" panel (T-2373); search and status stay in the bar. */
export const VENDOR_PANEL_KEYS = ["verification", "specialty", "reviewDue", "filesWaiting", "recruiter", "manager"] as const;

/** How many panel filters are set; the document review select (review due or files waiting) counts once. */
export function vendorPanelCount(f: {
  verification: string | undefined;
  specialty: string | undefined;
  reviewDue: boolean | undefined;
  filesWaiting: boolean | undefined;
  recruiter: string | undefined;
  ownerId: string | undefined;
}): number {
  return activeFilterCount([f.verification, f.specialty, Boolean(f.reviewDue || f.filesWaiting), f.recruiter, f.ownerId]);
}
