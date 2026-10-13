import { Columns3, List } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

const VIEWS = [
  { key: "list", label: "List", href: "/candidates", icon: List },
  { key: "board", label: "Board", href: "/candidates/pipeline", icon: Columns3 },
] as const;

/**
 * Switches between the two screens of Candidates (T-038): the list and the pipeline board.
 * Both headers render it, so one click goes either way. Plain links: each screen keeps its own URL.
 */
export function ViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return (
    <nav aria-label="Candidates views" className="inline-flex h-8 items-center rounded-lg bg-muted p-[3px] text-sm text-muted-foreground">
      {VIEWS.map(({ key, label, href, icon: Icon }) => (
        <Link
          key={key}
          href={href}
          aria-current={key === current ? "page" : undefined}
          className={cn(
            "inline-flex h-full items-center gap-1.5 rounded-md px-2.5 font-medium transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
            key === current && "bg-background text-foreground shadow-sm",
          )}
        >
          <Icon className="size-4" aria-hidden />
          {label}
        </Link>
      ))}
    </nav>
  );
}
