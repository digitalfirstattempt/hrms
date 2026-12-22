import { useQueryClient } from "@tanstack/react-query";

/** Said wherever the platform lists or totals agencies without its own (D-720), so the count is not read against a page that includes it. */
export const CUSTOMER_AGENCIES_NOTE = "Customer agencies only: the platform's own agency is not counted.";

/** First key segment of every screen that shows an agency's plan, state, usage or bill, for the agency or for the platform. */
const AGENCY_SCREENS = ["agency-registrations", "subscription", "plan-billing", "usage-analytics", "platform-dashboard", "platform-usage", "platform-billing"] as const;

/** After a write to an agency, its plan or its bill: all of those screens read again, so none shows the old number (T-2507). */
export function useRefreshAgencyScreens() {
  const queryClient = useQueryClient();
  return () => Promise.all(AGENCY_SCREENS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}
