"use client";

import { ListChecks } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate } from "@/lib/datetime";
import { DashboardCard } from "./dashboard-card";
import { useTodaysTasks } from "./manager-queries";

/**
 * Today's tasks (Figma, roles with tasks): the caller's own open tasks and follow-ups due today or overdue, from
 * `GET /tasks`. It lists and links; ticking a task off stays on the Tasks page, which owns the write.
 */
export function TodaysTasks() {
  const { data, isPending } = useTodaysTasks(true);
  if (!isPending && !data) return null;

  return (
    <DashboardCard id="todays-tasks-heading" title="Today's tasks" action={{ href: "/tasks", label: "View all" }}>
      {!data ? (
        <Skeleton className="h-32 rounded-lg" />
      ) : data.length === 0 ? (
        <EmptyState compact icon={ListChecks} title="Nothing due today" hint="Tasks and follow-ups due today or overdue appear here." />
      ) : (
        <ul className="grid gap-2.5">
          {data.slice(0, 6).map((task) => (
            <li key={task.id}>
              <Link href="/tasks" className="flex items-start gap-3 rounded-md text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                <span aria-hidden="true" className="mt-0.5 size-4 shrink-0 rounded border border-input" />
                <span className="min-w-0">
                  <span className="block break-words">{task.title}</span>
                  {task.dueDate && <span className="tabular block text-xs text-muted-foreground">Due {formatBusinessDate(task.dueDate)}</span>}
                </span>
              </Link>
            </li>
          ))}
          {data.length > 6 && <li className="text-xs text-muted-foreground">and {data.length - 6} more</li>}
        </ul>
      )}
    </DashboardCard>
  );
}
