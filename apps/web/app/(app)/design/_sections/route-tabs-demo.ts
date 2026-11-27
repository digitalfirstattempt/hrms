import type { NavItem } from "@fa/shared";

const tab = (slug: string, title: string): NavItem => ({ slug, title, icon: "FileText", purpose: "Sample tab of the design page." });

/**
 * A sample nav for the `RouteTabs` demo on `/design` (T-2393b): one entry whose tabs are the design page itself (the
 * open tab) and sample pages. The sample tabs carry a query so their links stay on `/design`; a real tab is a path.
 */
export const DEMO_ROUTE_NAV: NavItem[] = [
  {
    slug: "design",
    title: "Design system",
    icon: "FileText",
    purpose: "Sample entry of the design page.",
    tabs: [
      tab("design", "All invoices"),
      tab("design?demoTab=drafts", "Drafts"),
      tab("design?demoTab=billing-due", "Billing due"),
      tab("design?demoTab=receivables", "Receivables aging"),
      tab("design?demoTab=write-offs", "Write-offs"),
    ],
  },
];
