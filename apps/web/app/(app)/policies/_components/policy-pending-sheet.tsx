"use client";

import { ROLE_LABEL } from "@fa/shared";
import { CheckCircle2 } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { usePolicyPending, type Policy } from "./queries";

/** Who in the caller's scope has not yet acknowledged the current version of a policy. */
export function PolicyPendingSheet({ policy, onOpenChange }: { policy: Policy | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={policy !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Still to acknowledge</SheetTitle>
          <SheetDescription>{policy ? `${policy.title}, version ${policy.version}` : ""}</SheetDescription>
        </SheetHeader>
        {policy && <PendingList key={`${policy.id}-${policy.version}`} policy={policy} />}
      </SheetContent>
    </Sheet>
  );
}

function PendingList({ policy }: { policy: Policy }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = usePolicyPending(policy.id, page);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 px-4 pb-4">
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.total === 0 ? (
        <EmptyState icon={CheckCircle2} title="Everyone has acknowledged" hint="Nobody in your scope still owes this version." />
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((person) => (
              <li key={person.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                <span className="min-w-0 break-words">{person.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{ROLE_LABEL[person.role]}</span>
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
