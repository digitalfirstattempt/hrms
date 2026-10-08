"use client";

import { Network } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { RoleBadge } from "./role-badge";
import type { OrgNode } from "./queries";

/** The reporting tree, top-down. Each level is indented under its manager with a connector line. */
export function OrgTree({ tree, isPending, error }: { tree?: OrgNode[]; isPending: boolean; error: Error | null }) {
  if (isPending) {
    return (
      <div className="grid gap-3 rounded-xl border bg-card p-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
        {errorMessage(error)}
      </p>
    );
  }
  if (!tree?.length) {
    return <EmptyState icon={Network} title="No one here yet" hint="Add the first employee to start the org tree." />;
  }
  return (
    <div className="overflow-x-auto rounded-xl border bg-card p-3 sm:p-4" aria-label="Org tree">
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {tree.map((node) => (
          <TreeNode key={node.id} node={node} />
        ))}
      </ul>
    </div>
  );
}

function TreeNode({ node }: { node: OrgNode }) {
  const count = node.reports.length;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex w-full max-w-sm items-center gap-3 rounded-lg border bg-background px-3 py-2">
        <Avatar className="size-8">
          <AvatarFallback className="bg-primary-soft text-primary">{node.name.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{node.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {node.designation ?? "No designation"}
            {count > 0 && ` · ${count} ${count === 1 ? "report" : "reports"}`}
          </p>
        </div>
        <RoleBadge role={node.role} />
      </div>
      {count > 0 && (
        <ul aria-label={`Reports to ${node.name}`} className="ml-2 grid grid-cols-[minmax(0,1fr)] gap-2 border-l pl-2 sm:ml-6 sm:pl-6">
          {node.reports.map((child) => (
            <TreeNode key={child.id} node={child} />
          ))}
        </ul>
      )}
    </li>
  );
}
