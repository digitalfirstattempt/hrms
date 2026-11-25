"use client";

import { BadgeCheck, CalendarDays, ClipboardCheck, ClipboardList, Columns3, Handshake, Inbox, List, UserCheck, UserSearch, UserX, type LucideIcon } from "lucide-react";
import { ViewSwitch as ModuleViewSwitch } from "@/components/patterns/view-switch";
import { useCurrentUser } from "@/lib/session";
import { candidateViewsFor, type CandidateViewKey } from "./views";

const ICON: Record<CandidateViewKey, LucideIcon> = {
  list: List,
  board: Columns3,
  requests: ClipboardCheck,
  applications: Inbox,
  "partner-applications": Handshake,
  interviews: CalendarDays,
  lineup: ClipboardList,
  selected: BadgeCheck,
  joinings: UserCheck,
  "not-interested": UserX,
  "re-engage": UserSearch,
};

/**
 * The tabs of Candidates (T-2360, D-22360): the list, the pipeline board (T-038), stage requests (T-800), public
 * applications (T-1645), vendor partner applications (T-2359), Interview tracking and the Line-up sheet (links to
 * Interviews), Selected, Joining & onboarding (a link to Joinings), Not interested (T-2358) and re-engagement (T-843). Tabs whose module the
 * role cannot open are hidden (`candidateViewsFor`).
 */
export function ViewSwitch({ current }: { current: CandidateViewKey }) {
  const me = useCurrentUser();
  const views = candidateViewsFor(me.role).map((view) => ({ key: view.key, label: view.label, href: view.href, icon: ICON[view.key] }));
  return <ModuleViewSwitch label="Candidates views" views={views} current={current} />;
}
