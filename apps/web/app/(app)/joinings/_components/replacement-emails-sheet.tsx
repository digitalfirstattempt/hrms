"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { Mail } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/datetime";
import { useReplacementEmails, type ReplacementCase } from "./queries";

/**
 * Email history of a replacement case (T-1804, D-1743): every manual reminder attempt, newest first, with who sent it,
 * to and CC, and Sent or Failed with the reason the relay gave. The API reads the case in the caller's scope.
 */
export function ReplacementEmailsSheet({ row, onOpenChange }: { row: ReplacementCase | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={row !== null} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Reminder emails</SheetTitle>
          <SheetDescription>{row ? `${row.originalJoining.candidate.name} · ${row.client.name}` : "Every reminder email sent for this case."}</SheetDescription>
        </SheetHeader>
        {row && <Body key={row.id} id={row.id} />}
      </SheetContent>
    </Sheet>
  );
}

function Body({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useReplacementEmails(id, page, DEFAULT_PAGE_SIZE);
  if (error) {
    return (
      <SheetBody>
        <LoadError error={error} />
      </SheetBody>
    );
  }
  if (isPending) {
    return (
      <SheetBody>
        <Skeleton className="h-24" />
      </SheetBody>
    );
  }
  if (data.items.length === 0) {
    return (
      <SheetBody>
        <EmptyState compact icon={Mail} title="No reminder emailed yet." hint="Use Email reminder on an open case." />
      </SheetBody>
    );
  }
  return (
    <SheetBody className="gap-3">
      <ul className="grid gap-3">
        {data.items.map((a) => (
          <li key={a.id} className="grid gap-1 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{a.by.name}</span>
              <StatusBadge tone={a.status === "SENT" ? "success" : "danger"}>{a.status === "SENT" ? "Sent" : "Failed"}</StatusBadge>
            </div>
            <span className="text-xs text-muted-foreground tabular">{formatDateTime(a.at)}</span>
            <span className="text-xs break-words"><span className="text-muted-foreground">To </span>{a.to}</span>
            {a.cc && <span className="text-xs break-words"><span className="text-muted-foreground">CC </span>{a.cc}</span>}
            {a.error && <span className="text-xs break-words text-danger">{a.error}</span>}
          </li>
        ))}
      </ul>
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
    </SheetBody>
  );
}
