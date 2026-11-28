import { ROLE_LABEL, type Role } from "@fa/shared";

/** "Accounts" is already plural; every other role label takes an "s" (T-2408). */
function rolePlural(role: Role): string {
  const label = ROLE_LABEL[role];
  return label.endsWith("s") ? label : `${label}s`;
}

/** The Client prospects subtitle: the whole picture for the Owner and Managers, "only their own" for anyone else (T-2408). */
export function prospectsSubtitle(role: Role, manages: boolean): string {
  if (manages) return "Companies you hope to win, the inquiries that start them, and who each source or client goes to.";
  return `Client inquiries routed to you and the prospects they started. ${rolePlural(role)} see only their own.`;
}

/** The empty prospects hint: only the Owner and Managers can add a prospect or log an inquiry, so only they are told to (T-2408). */
export function prospectsEmptyHint(manages: boolean, filtered: boolean): string {
  if (filtered) return "Try another stage, source or search.";
  if (manages) return "Add a prospect, or log an inquiry to start one.";
  return "Inquiries routed to you and the prospects they start show here.";
}
