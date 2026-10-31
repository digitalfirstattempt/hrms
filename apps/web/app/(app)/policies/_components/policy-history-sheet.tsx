"use client";

import { ROLE_LABEL } from "@fa/shared";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { usePolicyChanges, type Policy } from "./queries";

/** Every version of a policy with its text, newest first: what people were asked to read (D-107). */
export function PolicyHistorySheet({ policy, onOpenChange }: { policy: Policy | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={policy !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Version history</SheetTitle>
          <SheetDescription>{policy?.title ?? ""}</SheetDescription>
        </SheetHeader>
        {policy && <HistoryList key={`${policy.id}-${policy.version}`} policy={policy} />}
      </SheetContent>
    </Sheet>
  );
}

function HistoryList({ policy }: { policy: Policy }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = usePolicyChanges(policy.id, page);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 px-4 pb-4">
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <div className="grid gap-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((change) => (
              <li key={change.id} className="grid gap-1 rounded-md border px-3 py-2 text-sm">
                <span className="font-medium break-words">
                  Version {change.toVersion}
                  {change.fromVersion === null ? " · published" : ` · revised from version ${change.fromVersion}`}
                </span>
                <span className="text-xs text-muted-foreground">
                  {change.changedBy.name} · {ROLE_LABEL[change.changedBy.role]} · {formatDateTimeWithYear(change.createdAt)}
                </span>
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">Show text</summary>
                  <p className="mt-1 font-medium break-words">{change.title}</p>
                  <p className="mt-1 break-words whitespace-pre-line">{change.body}</p>
                </details>
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
