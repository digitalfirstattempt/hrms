import { canAccess, findNavItem, type Role } from "@fa/shared";

/**
 * The Candidates view switch (T-2360, T-2370a, D-22370a): only the views of the same candidate records, in the Owner's
 * order: the list, the pipeline board, stage requests, Not interested (T-2358) and Re-engage (T-843). Applications,
 * Partner applications, Interview tracking, the Line-up sheet, Selected and Joining & onboarding are sidebar entries
 * now (T-2370, D-22370), so they are not in the switch.
 */
export const CANDIDATE_VIEWS = [
  { key: "list", label: "List", href: "/candidates" },
  { key: "board", label: "Board", href: "/candidates/pipeline" },
  { key: "requests", label: "Requests", href: "/candidates/requests" },
  { key: "not-interested", label: "Not interested", href: "/candidates/not-interested" },
  { key: "re-engage", label: "Re‑engage", href: "/candidates/re-engage" },
] as const;

export type CandidateView = (typeof CANDIDATE_VIEWS)[number];
export type CandidateViewKey = CandidateView["key"];

/** The views this role may open: all of them when Candidates is in the role's nav (`canAccess`), none otherwise. Hiding is cosmetic; the API refuses the rest. */
export function candidateViewsFor(role: Role): CandidateView[] {
  const item = findNavItem("candidates", role);
  return item !== undefined && canAccess(role, item) ? [...CANDIDATE_VIEWS] : [];
}
