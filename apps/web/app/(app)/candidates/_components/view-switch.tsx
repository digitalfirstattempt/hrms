import { ClipboardCheck, Columns3, List, UserSearch } from "lucide-react";
import { ViewSwitch as ModuleViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "List", href: "/candidates", icon: List },
  { key: "board", label: "Board", href: "/candidates/pipeline", icon: Columns3 },
  { key: "requests", label: "Requests", href: "/candidates/requests", icon: ClipboardCheck },
  { key: "re-engage", label: "Re\u2011engage", href: "/candidates/re-engage", icon: UserSearch },
] as const;

/** The screens of Candidates: the list, the pipeline board (T-038) and the stage requests (T-800) and re-engagement (T-843). */
export function ViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ModuleViewSwitch label="Candidates views" views={VIEWS} current={current} />;
}
