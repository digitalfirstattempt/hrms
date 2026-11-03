import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export type ViewSwitchItem<K extends string> = { key: K; label: string; href: string; icon: LucideIcon };

/**
 * Switches between the screens of one module (Candidates' list and board, Vendors' list and
 * performance). Every screen renders it in its header, so one click goes either way. Plain links:
 * each screen keeps its own URL.
 */
export function ViewSwitch<K extends string>({ label, views, current }: { label: string; views: readonly ViewSwitchItem<K>[]; current: K }) {
  return (
    <nav aria-label={label} className="inline-flex h-8 max-w-full items-center overflow-x-auto rounded-lg bg-muted p-[3px] text-sm text-muted-foreground">
      {views.map(({ key, label: text, href, icon: Icon }) => (
        <Link
          key={key}
          href={href}
          aria-current={key === current ? "page" : undefined}
          className={cn(
            "inline-flex h-full shrink-0 items-center gap-1.5 rounded-md px-2.5 whitespace-nowrap font-medium transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
            key === current && "bg-background text-foreground shadow-sm",
          )}
        >
          <Icon className="size-4" aria-hidden />
          {text}
        </Link>
      ))}
    </nav>
  );
}
