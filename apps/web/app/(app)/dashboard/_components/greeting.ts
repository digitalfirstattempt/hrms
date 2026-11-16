import { canManage, isAccounts, isOwner, isRecruiter, isTeamLead, type Role } from "@fa/shared";

/** "Good morning" before noon, "Good afternoon" until 5 pm, then "Good evening" (India hour, 0 to 23). */
export function greeting(hour: number, name: string): string {
  const part = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
  const first = name.trim().split(/\s+/)[0];
  return first ? `Good ${part}, ${first}` : `Good ${part}`;
}

/** The line under the greeting, per role, as in the Figma dashboards. */
export function dashboardSubtitle(role: Role): string {
  if (isOwner(role)) return "Company-wide view of the whole agency.";
  if (canManage(role)) return "Here's what's happening across your clients today.";
  if (isTeamLead(role)) return "Here's your team's performance today.";
  if (isRecruiter(role)) return "Here's your work summary for today.";
  if (isAccounts(role)) return "Invoices, payments and expenses at a glance.";
  return "Here's what's happening today.";
}
