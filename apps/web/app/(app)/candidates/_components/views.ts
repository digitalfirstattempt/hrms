import { canAccess, findNavItem, type Role } from "@fa/shared";

/**
 * The Candidates tabs in the Owner's order (T-2360, D-22360): the candidate screens, then Interview tracking and the
 * Line-up sheet (the Interviews module), Selected (stage Selected only; Selected is not Joined) and Joining & onboarding
 * (the Joinings module), Not interested (T-2358: dropped or said no, with the day they can be processed again) and
 * Re-engage. A tab that opens another module carries that module's slug, so a role that cannot open the
 * module never sees the tab.
 */
export const CANDIDATE_VIEWS = [
  { key: "list", label: "List", href: "/candidates", module: "candidates" },
  { key: "board", label: "Board", href: "/candidates/pipeline", module: "candidates" },
  { key: "requests", label: "Requests", href: "/candidates/requests", module: "candidates" },
  { key: "applications", label: "Applications", href: "/candidates/applications", module: "candidates" },
  { key: "partner-applications", label: "Partner applications", href: "/candidates/partner-applications", module: "candidates" },
  { key: "interviews", label: "Interview tracking", href: "/interviews", module: "interviews" },
  { key: "lineup", label: "Line-up sheet", href: "/interviews?when=LINEUP", module: "interviews" },
  { key: "selected", label: "Selected", href: "/candidates/selected", module: "candidates" },
  { key: "joinings", label: "Joining & onboarding", href: "/joinings", module: "joinings" },
  { key: "not-interested", label: "Not interested", href: "/candidates/not-interested", module: "candidates" },
  { key: "re-engage", label: "Re‑engage", href: "/candidates/re-engage", module: "candidates" },
] as const;

export type CandidateView = (typeof CANDIDATE_VIEWS)[number];
export type CandidateViewKey = CandidateView["key"];

/** The tabs this role may open, in order: each one's module must be in the role's nav (`canAccess`). Hiding is cosmetic; the API refuses the rest. */
export function candidateViewsFor(role: Role): CandidateView[] {
  return CANDIDATE_VIEWS.filter((view) => {
    const item = findNavItem(view.module, role);
    return item !== undefined && canAccess(role, item);
  });
}
