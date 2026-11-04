"use client";

import { VENDOR_JOB_RESPONSE_LABEL, VENDOR_JOB_RESPONSES } from "@fa/shared";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { VendorJobResponseBadge } from "@/components/patterns/vendor-job-response-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { vendorCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useRequirementVendorResponses, type VendorResponseFilter } from "./queries";

const COUNT_KEY = { ACCEPTED: "accepted", INTERESTED: "interested", DECLINED: "declined" } as const;

/** What vendors answered on this job (T-879, D-259): counts per answer, filter by answer, newest first. Read-only. */
export function RequirementVendorResponses({ requirementId }: { requirementId: string }) {
  const [filter, setFilter] = useState<VendorResponseFilter>(undefined);
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useRequirementVendorResponses(requirementId, filter, page);
  const pick = (next: VendorResponseFilter) => {
    setFilter(next);
    setPage(1);
  };
  return (
    <section aria-labelledby="vendor-responses-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="vendor-responses-heading" className="text-sm font-semibold">
        Vendor responses
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by response">
            <Button type="button" size="sm" variant={filter === undefined ? "default" : "outline"} aria-pressed={filter === undefined} onClick={() => pick(undefined)}>
              All {data.counts.accepted + data.counts.interested + data.counts.declined}
            </Button>
            {VENDOR_JOB_RESPONSES.map((response) => (
              <Button key={response} type="button" size="sm" variant={filter === response ? "default" : "outline"} aria-pressed={filter === response} onClick={() => pick(response)}>
                {VENDOR_JOB_RESPONSE_LABEL[response]} {data.counts[COUNT_KEY[response]]}
              </Button>
            ))}
          </div>
          {data.items.length === 0 ? (
            <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              {filter ? "No vendor gave this answer." : "No vendor has answered yet. Accepted, interested and declined answers show here."}
            </p>
          ) : (
            <>
              <ul className="grid gap-2">
                {data.items.map((row) => (
                  <li key={row.vendorId} className="grid gap-1 rounded-md border px-3 py-2 text-sm">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{row.vendorName}</span>
                      <span className="font-mono text-xs text-muted-foreground">{vendorCode(row.vendorCode)}</span>
                      <VendorJobResponseBadge response={row.response} />
                    </span>
                    {row.note && <span className="break-words whitespace-pre-line text-muted-foreground">{row.note}</span>}
                    <span className="text-xs text-muted-foreground">{formatDateTimeWithYear(row.respondedAt)}</span>
                  </li>
                ))}
              </ul>
              {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
            </>
          )}
        </>
      )}
    </section>
  );
}
