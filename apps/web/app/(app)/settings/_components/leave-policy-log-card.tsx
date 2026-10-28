"use client";

import { DEFAULT_PAGE_SIZE, LEAVE_POLICY_ACTION_LABEL, LEAVE_POLICY_SUBJECTS, LEAVE_POLICY_SUBJECT_LABEL, type LeavePolicySubject } from "@fa/shared";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useLeavePolicyChanges } from "./leave-policy-queries";

const ALL = "all";

/**
 * Owner-only history of the leave policy (T-762, D-087): who added, changed or removed a leave type, a holiday or
 * the weekly offs, and when. The API writes the "what changed" sentences; this prints them as sent.
 */
export function LeavePolicyLogCard() {
  const [subject, setSubject] = useState<LeavePolicySubject | undefined>(undefined);
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useLeavePolicyChanges(subject, page, DEFAULT_PAGE_SIZE);

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">Change log</h3>
          <p className="mt-1 text-sm text-muted-foreground">Who changed a leave type, a holiday or the weekly offs, and when.</p>
        </div>
        <Select
          value={subject ?? ALL}
          onValueChange={(next) => {
            setSubject(next === ALL ? undefined : (next as LeavePolicySubject));
            setPage(1);
          }}
        >
          <SelectTrigger className="w-full sm:w-44" aria-label="Show changes to">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Everything</SelectItem>
            {LEAVE_POLICY_SUBJECTS.map((option) => (
              <SelectItem key={option} value={option}>
                {LEAVE_POLICY_SUBJECT_LABEL[option]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="mt-3 grid gap-3">
        {error ? (
          <LoadError error={error} compact onRetry={() => void refetch()} />
        ) : isPending ? (
          <Skeleton className="h-16" />
        ) : data.items.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No changes yet. Adding, changing or removing a leave type, a holiday or the weekly offs shows here.</p>
        ) : (
          <>
            <ul className="grid gap-2">
              {data.items.map((change) => (
                <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                  <span>
                    <span className="font-medium">{LEAVE_POLICY_ACTION_LABEL[change.action]}</span> {change.label}
                  </span>
                  {change.details.map((line) => (
                    <span key={line} className="text-muted-foreground">
                      {line}
                    </span>
                  ))}
                  <span className="text-muted-foreground">
                    {change.changedBy.name} · {formatDateTimeWithYear(change.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
            {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
          </>
        )}
      </div>
    </div>
  );
}
