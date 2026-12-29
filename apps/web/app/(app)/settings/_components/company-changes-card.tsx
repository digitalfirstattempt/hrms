"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { useState } from "react";
import { useCompanySettingsChanges } from "@/app/(app)/invoices/_components/queries";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";

/**
 * "Changes" on Settings > Company details (T-2210a, on T-2210's trail, D-22210): each save, who and when, and every field
 * it changed with the value before and after. The API sends the labels and masks the bank account number; both are printed as sent.
 */
export function CompanyChangesCard() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useCompanySettingsChanges(page, DEFAULT_PAGE_SIZE);

  return (
    <section aria-labelledby="company-changes-heading" className="rounded-xl border bg-card p-4">
      <h3 id="company-changes-heading" className="text-base font-semibold">
        Changes
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">Who changed the company details, when, and each value before and after.</p>
      <div className="mt-3 grid gap-3">
        {error ? (
          <LoadError error={error} compact onRetry={() => void refetch()} />
        ) : isPending ? (
          <Skeleton className="h-16" />
        ) : data.items.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No changes yet. A saved change to the company details shows here.</p>
        ) : (
          <>
            <ul className="grid gap-2">
              {data.items.map((change) => (
                <li key={change.id} className="grid gap-2 rounded-md border px-3 py-2 text-xs">
                  <span className="text-muted-foreground">
                    {change.changedBy.name} · {formatDateTimeWithYear(change.createdAt)}
                  </span>
                  <dl className="grid gap-2">
                    {change.changes.map((field) => (
                      <div key={field.field} className="grid gap-1">
                        <dt className="font-medium">{field.label}</dt>
                        <dd className="grid gap-2 sm:grid-cols-2">
                          <FieldValue heading="Before" value={field.from} />
                          <FieldValue heading="After" value={field.to} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
            {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
          </>
        )}
      </div>
    </section>
  );
}

function FieldValue({ heading, value }: { heading: string; value: string | null }) {
  return (
    <div className="min-w-0">
      <span className="text-overline uppercase text-muted-foreground">{heading}</span>
      <p className={value === null ? "text-muted-foreground" : "break-words whitespace-pre-wrap"}>{value ?? "Not set"}</p>
    </div>
  );
}
