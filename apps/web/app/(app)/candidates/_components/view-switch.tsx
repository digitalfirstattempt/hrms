"use client";

import { ClipboardCheck, Columns3, List, UserSearch, UserX, type LucideIcon } from "lucide-react";
import { ViewSwitch as ModuleViewSwitch } from "@/components/patterns/view-switch";
import { useCurrentUser } from "@/lib/session";
import { candidateViewsFor, type CandidateViewKey } from "./views";

const ICON: Record<CandidateViewKey, LucideIcon> = {
  list: List,
  board: Columns3,
  requests: ClipboardCheck,
  "not-interested": UserX,
  "re-engage": UserSearch,
};

/**
 * The views of the same candidate records (T-2360, T-2370a, D-22370a): the list, the pipeline board (T-038), stage
 * requests (T-800), Not interested (T-2358) and re-engagement (T-843). The other candidate screens are sidebar entries.
 */
export function ViewSwitch({ current }: { current: CandidateViewKey }) {
  const me = useCurrentUser();
  const views = candidateViewsFor(me.role).map((view) => ({ key: view.key, label: view.label, href: view.href, icon: ICON[view.key] }));
  return <ModuleViewSwitch label="Candidates views" views={views} current={current} />;
}
