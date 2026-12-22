"use client";

import { Plus, X } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { VendorJobResponseBadge } from "@/components/patterns/vendor-job-response-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/errors";
import { requirementCode } from "@/lib/codes";
import { useClampPage } from "@/lib/pagination";
import { useRequirementOptions, useShareRequirement, useUnshareRequirement, useVendorRequirements, type Vendor } from "./queries";

/**
 * The requirements shared with a vendor (T-705, D-051), in the vendor's detail sheet, for the Owner
 * and Managers. A vendor sees each shared job in its portal (title, location and job text, never the
 * client) and can download its JD; each row shows the vendor's answer from its portal (T-1694). Staff pick from open requirements they can see; the API refuses any
 * other. Unsharing takes the job out of the portal at once.
 */
export function VendorRequirements({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, error, isFetching } = useVendorRequirements(vendor.id, page);
  useClampPage(data, setPage);
  const unshare = useUnshareRequirement(vendor.id);

  const onUnshare = (requirementId: string, title: string) => {
    unshare.mutate(requirementId, {
      onSuccess: () => toast.success(`${title} is no longer shared with ${vendor.name}.`),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <section aria-labelledby="vendor-requirements-heading" className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="vendor-requirements-heading" className="text-sm font-semibold">
          Assigned requirements
        </h3>
        {canWrite && !adding && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus /> Assign requirement
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">The vendor sees these jobs in its portal with the title, location and job text. It sees the client only on jobs set to show the client name, so keep the name out of the other jobs&rsquo; text.</p>
      {error ? (
        <LoadError error={error} compact />
      ) : !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No requirements shared yet.</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-busy={isFetching}>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {data.items.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    <span className="font-mono">{requirementCode(r.code)}</span> · {r.client.name}
                    {r.location ? ` · ${r.location}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {r.response ? <VendorJobResponseBadge response={r.response} /> : <StatusBadge>No answer</StatusBadge>}
                  {r.status !== "OPEN" && <StatusBadge tone="warning">Not open</StatusBadge>}
                  {canWrite && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Stop sharing ${r.title}`} disabled={unshare.isPending} onClick={() => onUnshare(r.id, r.title)}>
                      <X />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </div>
      )}
      {canWrite && adding && <SharePicker vendor={vendor} onDone={() => setAdding(false)} />}
    </section>
  );
}

/** Search the open requirements and share one with a click. */
function SharePicker({ vendor, onDone }: { vendor: Vendor; onDone: () => void }) {
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  const options = useRequirementOptions(q);
  const share = useShareRequirement(vendor.id);

  const onShare = (requirementId: string, title: string) => {
    share.mutate(requirementId, {
      onSuccess: () => toast.success(`${title} shared with ${vendor.name}.`),
    });
  };

  return (
    <div className="grid gap-2 rounded-lg border bg-muted/40 p-3">
      <Input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search open requirements by job or client" aria-label="Search open requirements" autoComplete="off" />
      {options.error ? (
        <ErrorNote variant="plain" size="xs">
          Could not load requirements. Try again.
        </ErrorNote>
      ) : !options.data ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : options.data.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No open requirements found.</p>
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-1" aria-label="Open requirements">
          {options.data.items.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-medium">{r.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  <span className="font-mono">{requirementCode(r.code)}</span> · {r.client.name}
                </span>
              </span>
              <Button type="button" variant="outline" size="sm" disabled={share.isPending} onClick={() => onShare(r.id, r.title)} aria-label={`Share ${r.title}`}>
                Share
              </Button>
            </li>
          ))}
        </ul>
      )}
      {share.error && <ErrorNote variant="plain" size="xs">{errorMessage(share.error)}</ErrorNote>}
      <div className="flex justify-end">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
