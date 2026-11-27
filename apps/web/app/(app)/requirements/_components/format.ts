import {
  canManage,
  canSchedule,
  needsStatusApproval,
  REQUIREMENT_FILLED_RULE_LABEL,
  type RequirementFilledRule,
  type RequirementStatus,
  type Role,
} from "@fa/shared";
import type { Employee } from "./queries";

/**
 * Who may add, edit and archive requirements: the Owner and Managers (D-015). This only hides
 * buttons; the API enforces it.
 */
export function canWriteRequirements(role: Role) {
  return canManage(role);
}

/** Who may assign team leads and recruiters to a requirement: Owner, Managers and TLs (D-015). */
export function canAssignRequirements(role: Role) {
  return canSchedule(role);
}

/**
 * The people `me` may put on a requirement, mirroring the API's `assignableScope` (D-015) so the
 * picker doesn't offer someone the API will refuse. Owner: any TL or recruiter. Manager: their
 * direct reports and their reports' reports. TL: themselves and their direct reports. Cosmetic only.
 */
export function assignableFor(me: { id: string; role: Role }, staff: Employee[]): Employee[] {
  switch (me.role) {
    case "BOSS":
      return staff;
    case "MANAGER": {
      const direct = new Set(staff.filter((p) => p.reportsTo?.id === me.id).map((p) => p.id));
      return staff.filter((p) => p.reportsTo && (p.reportsTo.id === me.id || direct.has(p.reportsTo.id)));
    }
    case "TL":
      return staff.filter((p) => p.id === me.id || p.reportsTo?.id === me.id);
    default:
      return [];
  }
}

/**
 * `assignableFor` for people a search found: `matches` are the team leads and recruiters it
 * returned, `line` more team leads that settle a Manager's reporting line when the search didn't
 * return them (a matching recruiter can report to a team lead that doesn't match). Returns only the
 * people in `matches` that `me` may assign, in the order given.
 */
export function assignableMatches(me: { id: string; role: Role }, matches: Employee[], line: Employee[]): Employee[] {
  const matched = new Set(matches.map((p) => p.id));
  const pool = [...matches, ...line.filter((p) => !matched.has(p.id))];
  return assignableFor(me, pool).filter((p) => matched.has(p.id));
}

/** The filled rule in a sentence for the detail sheet (D-162): what it does, whether it may reopen, and whether it set the status now. */
export function filledRuleText(req: { filledRule: RequirementFilledRule; autoReopen: boolean; autoStatus: boolean }): string {
  if (req.filledRule === "OFF") return REQUIREMENT_FILLED_RULE_LABEL.OFF;
  const text = `${REQUIREMENT_FILLED_RULE_LABEL[req.filledRule]}${req.autoReopen ? ", open it again if a joiner leaves" : ""}`;
  return req.autoStatus ? `${text} (set by this rule now)` : text;
}

/**
 * A move to On hold or Closed is a request the Owner approves (T-1734, D-1734), so for anyone else the
 * form sends a request with a reason and leaves the status alone. Only hides; the API refuses a direct edit.
 */
export function statusNeedsRequest(role: Role, current: RequirementStatus, chosen: RequirementStatus) {
  return role !== "BOSS" && chosen !== current && needsStatusApproval(chosen);
}

/** The statuses a form offers: a new requirement cannot start On hold or Closed for a non-Owner (the API says 403). */
export function statusChoices<T extends RequirementStatus>(role: Role, all: readonly T[], isNew: boolean): T[] {
  return all.filter((s) => !(isNew && role !== "BOSS" && needsStatusApproval(s)));
}

/** The detail sheet's "Client name" row (spec R4, T-2374): a confidential client hides its name from vendors and the website. */
export function clientNameText(showClientName: boolean): "Shown" | "Confidential" {
  return showClientName ? "Shown" : "Confidential";
}

/** One person's load as `GET /reports/workload/assignees` gives it (T-2070). */
export type AssigneeLoad = { userId: string; openJobs: number; capacity: number };

/**
 * People ordered by load, most room first (open jobs as a share of their capacity), keeping the given order on a tie.
 * Someone with no load row (not looked up yet) goes last. The assign picker suggests the first (T-2070).
 */
export function rankByLoad<T extends { id: string }>(people: T[], loads: AssigneeLoad[]): T[] {
  const share = new Map(loads.map((l) => [l.userId, l.openJobs / l.capacity]));
  return people
    .map((person, index) => ({ person, index, share: share.get(person.id) ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.share - b.share || a.index - b.index)
    .map((row) => row.person);
}

/** "3 of 5 open jobs": a person's load in the assign picker. */
export function loadText(load: AssigneeLoad): string {
  return `${load.openJobs} of ${load.capacity} open jobs`;
}
