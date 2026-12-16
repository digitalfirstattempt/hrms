import { Briefcase, ClipboardList, FileText, Inbox, LayoutDashboard, LifeBuoy, ListChecks, Megaphone, UserRound, Wallet, type LucideIcon } from "lucide-react";

/** One page of the vendor portal (T-2372, D-22372). `mainOnly`: a recruiter seat (T-886, D-369) does not get it; the API answers 403. */
export interface VendorPortalLink {
  href: string;
  title: string;
  icon: LucideIcon;
  mainOnly: boolean;
}

/**
 * The vendor portal's pages, in sidebar order (T-2372, D-22372): the one list the vendor sidebar, the page guard and the
 * tests read. Web only: the vendor portal is not a staff module, so it is not in `NAV` (`@fa/shared` keeps two-app facts).
 */
export const VENDOR_PORTAL_LINKS: readonly VendorPortalLink[] = [
  { href: "/vendor", title: "Dashboard", icon: LayoutDashboard, mainOnly: false },
  { href: "/vendor/jobs", title: "Jobs", icon: Briefcase, mainOnly: false },
  { href: "/vendor/submit", title: "Submit candidate", icon: Inbox, mainOnly: false },
  { href: "/vendor/submissions", title: "My submissions", icon: ListChecks, mainOnly: false },
  // Book1 LINEUPS vendor view (T-2471, D-22471): a seat gets its own rows and remark; the payout stays with the main login.
  { href: "/vendor/lineups", title: "Lineups", icon: ClipboardList, mainOnly: false },
  { href: "/vendor/payouts", title: "Payouts", icon: Wallet, mainOnly: true },
  { href: "/vendor/notices", title: "Notices", icon: Megaphone, mainOnly: true },
  { href: "/vendor/support", title: "Support", icon: LifeBuoy, mainOnly: true },
  { href: "/vendor/documents", title: "My documents", icon: FileText, mainOnly: true },
  { href: "/vendor/profile", title: "Profile", icon: UserRound, mainOnly: true },
];

/** The pages this vendor user opens: every page for the main login, the shared ones for a recruiter seat. */
export function vendorPortalLinks(isMain: boolean): VendorPortalLink[] {
  return VENDOR_PORTAL_LINKS.filter((link) => isMain || !link.mainOnly);
}

/** The page a path sits under: `/vendor` only on itself, the others on themselves and anything below them. */
export function vendorPortalLinkFor(pathname: string): VendorPortalLink | undefined {
  return VENDOR_PORTAL_LINKS.filter((link) => (link.href === "/vendor" ? pathname === link.href : pathname === link.href || pathname.startsWith(`${link.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

/** "Submit candidate" for one job: the form opens with that job chosen (`?job=<id>`). No job, the plain form. */
export function vendorSubmitHref(jobId?: string | null): string {
  return jobId ? `/vendor/submit?job=${encodeURIComponent(jobId)}` : "/vendor/submit";
}

/** One submission's status timeline: My submissions with that candidate open (`?open=<id>`, T-2375, D-22375). No id, the plain list. */
export function vendorSubmissionHref(id?: string | null): string {
  return id ? `/vendor/submissions?open=${encodeURIComponent(id)}` : "/vendor/submissions";
}
