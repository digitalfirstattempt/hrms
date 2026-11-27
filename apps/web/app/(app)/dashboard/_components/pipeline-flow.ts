import { canAccess, findNavItem, navHref, type Role, type Stage } from "@fa/shared";

/** The Candidates list: the one page that takes a stage in its URL (`?stage=`, read by `candidates-view.tsx`). */
const CANDIDATES_SLUG = "candidates";

/**
 * The page that lists each stage's work (T-2394, spec 12.2): the early stages and Dropped on Candidates filtered to
 * that stage, the interview stages on Lineups, Selected on Selected, Joined on Joinings. Values are `NavItem` slugs.
 */
export const STAGE_PAGE_SLUG: Record<Stage, string> = {
  INTERESTED: CANDIDATES_SLUG,
  CV_SUBMITTED: CANDIDATES_SLUG,
  SCREENING: CANDIDATES_SLUG,
  INTERVIEW_SCHEDULED: "interviews",
  INTERVIEW_COMPLETED: "interviews",
  SELECTED: "candidates/selected",
  JOINED: "joinings",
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
