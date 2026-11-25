import { ClipboardCheck, Columns3, Handshake, Inbox, List, UserSearch } from "lucide-react";
import { ViewSwitch as ModuleViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "List", href: "/candidates", icon: List },
  { key: "board", label: "Board", href: "/candidates/pipeline", icon: Columns3 },
  { key: "requests", label: "Requests", href: "/candidates/requests", icon: ClipboardCheck },
  { key: "applications", label: "Applications", href: "/candidates/applications", icon: Inbox },
  { key: "partner-applications", label: "Partner applications", href: "/candidates/partner-applications", icon: Handshake },
  { key: "re-engage", label: "Re‑engage", href: "/candidates/re-engage", icon: UserSearch },
] as const;

/** The screens of Candidates: the list, the pipeline board (T-038), the stage requests (T-800), public applications (T-1645), vendor-sent partner applications (T-2359) and re-engagement (T-843). */
export function ViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ModuleViewSwitch label="Candidates views" views={VIEWS} current={current} />;
}
