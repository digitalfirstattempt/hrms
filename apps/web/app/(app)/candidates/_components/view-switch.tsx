import { Columns3, List } from "lucide-react";
import { ViewSwitch as ModuleViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "List", href: "/candidates", icon: List },
  { key: "board", label: "Board", href: "/candidates/pipeline", icon: Columns3 },
] as const;

/** The two screens of Candidates (T-038): the list and the pipeline board. */
export function ViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ModuleViewSwitch label="Candidates views" views={VIEWS} current={current} />;
}
