"use client";

import { ASSET_TYPE_LABEL } from "@fa/shared";
import { Laptop } from "lucide-react";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate, formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { AssignAssetForm } from "./assign-asset-form";
import { TakeBackDialog } from "./take-back-dialog";
import { useEmployeeAssets, type AssetAssignment } from "./queries";

const PAGE_SIZE = 10;

/**
 * An employee's company assets (F-053, T-774, D-102): what they hold now, then what they held.
 * The caller renders this only where the person may be read (the Owner and a Manager for people
 * in their reach, everyone their own). `mayManage` adds Take back, and `mayAssign` (an active
 * person too) the assign form. This only hides controls: the API answers 403 or 404 otherwise.
 */
export function EmployeeAssets({
  employeeId,
  employeeName,
  mayManage,
  mayAssign,
}: {
  employeeId: string;
  employeeName: string;
  mayManage: boolean;
  mayAssign: boolean;
}) {
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useEmployeeAssets(employeeId, page, PAGE_SIZE);
  useClampPage(data, setPage);
  const [assigning, setAssigning] = useState(false);
  const [takingBack, setTakingBack] = useState<AssetAssignment | null>(null);

  return (
    <section aria-labelledby="assets-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="assets-heading" className="text-sm font-medium">
            Assets
          </h3>
          <p className="text-xs text-muted-foreground">
            {mayManage ? "Company property given to this person. An asset is held by one person at a time." : "Company property you hold. The Owner or your manager gives it out and takes it back."}
          </p>
        </div>
        {mayAssign && !assigning && (
          <Button type="button" size="sm" onClick={() => setAssigning(true)}>
            <Laptop /> Assign asset
          </Button>
        )}
      </div>
      {mayAssign && assigning && <AssignAssetForm employeeId={employeeId} employeeName={employeeName} onDone={() => { setAssigning(false); setPage(1); }} />}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <div className="grid gap-2">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{mayAssign ? "No assets yet. Assign the first one." : "No assets."}</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((row) => (
              <li key={row.id} className="grid gap-1 rounded-lg border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 font-medium">
                    {ASSET_TYPE_LABEL[row.asset.type]} <span className="font-mono">{row.asset.tag}</span>
                  </p>
                  <div className="flex items-center gap-2">
                    {row.returnedOn ? <StatusBadge>Returned</StatusBadge> : <StatusBadge tone="success">Holding</StatusBadge>}
                    {mayManage && !row.returnedOn && (
                      <Button type="button" variant="outline" size="sm" aria-label={`Take back ${row.asset.tag}`} onClick={() => setTakingBack(row)}>
                        Take back
                      </Button>
                    )}
                  </div>
                </div>
                {row.asset.serial && <p className="font-mono text-xs text-muted-foreground">Serial {row.asset.serial}</p>}
                <p className="text-xs text-muted-foreground">
                  Given {formatBusinessDate(row.fromDate)} by {row.assignedBy.name} · {formatDateTimeWithYear(row.assignedAt)}
                </p>
                {row.returnedOn && row.returnedBy && row.returnedAt && (
                  <p className="text-xs text-muted-foreground">
                    Taken back {formatBusinessDate(row.returnedOn)} by {row.returnedBy.name} · {formatDateTimeWithYear(row.returnedAt)}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <TakeBackDialog employeeId={employeeId} employeeName={employeeName} assignment={takingBack} onOpenChange={(open) => !open && setTakingBack(null)} />
    </section>
  );
}
