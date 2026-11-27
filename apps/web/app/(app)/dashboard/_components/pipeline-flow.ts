import { canAccess, findNavItem, navHref, type Role, type Stage } from "@fa/shared";

/** The Candidates list: the one page that takes a stage in its URL (`?stage=`, read by `candidates-view.tsx`). */
const CANDIDATES_SLUG = "candidates";

/**
 * The page that lists the people each step counts (T-2394, T-2395, spec 12.2). A step counts the live submissions at
 * that stage, so it opens Candidates filtered to the stage; Selected opens the Selected page, which lists exactly the
 * submissions at that stage. The interview stages do not open Lineups (its default list is upcoming rounds only) and
 * Joined does not open Joinings (it lists joining records, also before the candidate has joined): neither shows the
 * rows the step counts. Values are `NavItem` slugs.
 */
export const STAGE_PAGE_SLUG: Record<Stage, string> = {
  INTERESTED: CANDIDATES_SLUG,
  CV_SUBMITTED: CANDIDATES_SLUG,
  SCREENING: CANDIDATES_SLUG,
  INTERVIEW_SCHEDULED: CANDIDATES_SLUG,
  INTERVIEW_COMPLETED: CANDIDATES_SLUG,
  SELECTED: "candidates/selected",
  JOINED: CANDIDATES_SLUG,
  DROPPED: CANDIDATES_SLUG,
};

/**
 * Where a pipeline step links to for this role, or `null` when the role cannot open that page (the step then stays
 * plain text). This only hides the link; the API decides what the page shows.
 */
export function stageHref(stage: Stage, role: Role): string | null {
  const slug = STAGE_PAGE_SLUG[stage];
  const item = findNavItem(slug);
  if (!item || !canAccess(role, item)) return null;
  return slug === CANDIDATES_SLUG ? `${navHref(item)}?stage=${stage}` : navHref(item);
}
