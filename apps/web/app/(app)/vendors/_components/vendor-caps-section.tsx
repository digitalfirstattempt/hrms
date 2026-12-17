"use client";

import { DetailList } from "@/components/patterns/detail-list";
import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { capReached, formatCapUse } from "@/lib/vendor-caps";
import { useVendorCaps, type Vendor } from "./queries";

/** The vendor's submission limits against what it holds now (T-880, F-147). Limits are edited in the vendor form. */
export function VendorCapsSection({ vendor }: { vendor: Vendor }) {
  const caps = useVendorCaps(vendor.id);
  return (
    <section aria-labelledby="vendor-caps" className="grid gap-2">
      <h3 id="vendor-caps" className="text-sm font-semibold">
        Submission limits
      </h3>
      {caps.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : caps.isError ? (
        <LoadError error={caps.error} onRetry={() => caps.refetch()} />
      ) : (
        <>
          <DetailList
            items={[
              {
                label: "Active jobs",
                value: <span className={capReached(caps.data.activeJobs, caps.data.maxActiveJobs) ? "tabular text-danger" : "tabular"}>{formatCapUse(caps.data.activeJobs, caps.data.maxActiveJobs)}</span>,
              },
              { label: "Open per job", value: caps.data.maxOpenPerJob === null ? "No limit" : <span className="tabular">{caps.data.maxOpenPerJob} at most</span> },
            ]}
          />
          {caps.data.jobs.length > 0 && (
            <ul className="grid gap-1 text-sm">
              {caps.data.jobs.map((job) => (
                <li key={job.requirementId} className="flex min-w-0 items-center justify-between gap-3">
                  <span className="min-w-0 truncate">{job.title}</span>
                  <span className={`tabular shrink-0 ${capReached(job.openSubmissions, caps.data.maxOpenPerJob) ? "text-danger" : "text-muted-foreground"}`}>
                    {formatCapUse(job.openSubmissions, caps.data.maxOpenPerJob)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
