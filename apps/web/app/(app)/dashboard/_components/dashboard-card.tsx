import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type DashboardCardProps = {
  /** `id` of the heading; the section is labelled by it. */
  id: string;
  title: ReactNode;
  icon?: LucideIcon;
  /** The link on the right of the title ("View all"). */
  action?: { href: string; label: string };
  /** Anything else on the right of the title (a count, a badge). */
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
};

/** The Figma dashboard card: a bordered card with a 16px title, an optional icon and a "View all" link. */
export function DashboardCard({ id, title, icon: Icon, action, aside, className, children }: DashboardCardProps) {
  return (
    <section aria-labelledby={id} className={cn("flex flex-col rounded-xl border bg-card p-4 sm:p-5", className)}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={id} className="flex min-w-0 items-center gap-2 text-base font-semibold">
          {Icon && <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />}
          {title}
        </h2>
        {aside}
        {action && (
          <Link href={action.href} className="shrink-0 text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            {action.label}
          </Link>
        )}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}
