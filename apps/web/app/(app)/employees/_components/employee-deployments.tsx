"use client";

import { DEPLOYMENT_STATUS_LABEL, type DeploymentStatus } from "@fa/shared";
import { Briefcase } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { clientCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { DeploymentDetails } from "./deployment-details";
import { DeploymentExitForm } from "./deployment-exit-form";
import { DeploymentForm } from "./deployment-form";
import { DeploymentTransferForm } from "./deployment-transfer-form";
import { useConfirmJoining, useEmployeeDeployments, useUpdateDeployment, type Deployment } from "./queries";

const PAGE_SIZE = 10;
const TONE = { ACTIVE: "success", ON_HOLD: "warning", ENDED: "neutral" } as const satisfies Record<DeploymentStatus, string>;

/**
 * Where an employee is deployed (F-164, T-897, D-270): client, contract, site, branch and department with dates and
 * status, live ones first. The caller renders this for the Owner, Managers and Accounts; `mayWrite` (Owner and
 * Managers, an active person) adds Deploy, Edit, Put on hold, Resume, Confirm joining, Transfer and Exit (T-904, D-354);
 * `maySeeSettlement` (Owner and Accounts) shows the exit's final settlement in Details. This only hides controls: the
 * API answers 403 or 404 otherwise, and a Manager only ever receives deployments at their own clients.
 */
export function EmployeeDeployments({ employeeId, employeeName, mayWrite, maySeeSettlement }: { employeeId: string; employeeName: string; mayWrite: boolean; maySeeSettlement: boolean }) {
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useEmployeeDeployments(employeeId, page, PAGE_SIZE);
  useClampPage(data, setPage);
  const update = useUpdateDeployment();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [action, setAction] = useState<{ id: string; kind: "transfer" | "exit" } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const confirm = useConfirmJoining();

  const move = (row: Deployment, status: DeploymentStatus) =>
    update.mutate(
      { id: row.id, body: { status } },
      {
        onSuccess: () => toast.success(`Deployment at ${row.client.name} is now ${DEPLOYMENT_STATUS_LABEL[status].toLowerCase()}.`),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  const confirmJoining = (row: Deployment) =>
    confirm.mutate(row.id, {
      onSuccess: () => toast.success(`Joining at ${row.client.name} confirmed.`),
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <section aria-labelledby="deployments-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="deployments-heading" className="text-sm font-medium">
            Deployments
          </h3>
          <p className="text-xs text-muted-foreground">Where this person works for a client. They can have one active deployment at a time.</p>
        </div>
        {mayWrite && !adding && (
          <Button type="button" size="sm" onClick={() => setAdding(true)}>
            <Briefcase /> Deploy
          </Button>
        )}
      </div>
      {mayWrite && adding && <DeploymentForm employeeId={employeeId} employeeName={employeeName} onDone={() => { setAdding(false); setPage(1); }} />}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <div className="grid gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{mayWrite ? "Not deployed yet. Deploy this person to a client." : "No deployments."}</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((row) =>
              editing === row.id ? (
                <li key={row.id}>
                  <DeploymentForm employeeId={employeeId} employeeName={employeeName} deployment={row} onDone={() => setEditing(null)} />
                </li>
              ) : action?.id === row.id ? (
                <li key={row.id}>
                  {action.kind === "transfer" ? <DeploymentTransferForm deployment={row} onDone={() => setAction(null)} /> : <DeploymentExitForm deployment={row} onDone={() => setAction(null)} />}
                </li>
              ) : (
                <li key={row.id} className="grid gap-1 rounded-lg border px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 font-medium">
                      {row.client.name} <span className="font-mono text-xs text-muted-foreground">{clientCode(row.client.code)}</span>
                    </p>
                    <StatusBadge tone={TONE[row.status]}>{DEPLOYMENT_STATUS_LABEL[row.status]}</StatusBadge>
                  </div>
                  <p className="break-words text-xs text-muted-foreground">
                    {[row.site, row.branch, row.department].filter(Boolean).join(" · ")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {row.agreement ? `${row.agreement.title} · ` : ""}
                    {formatBusinessDate(row.startsOn)} to {row.endsOn ? formatBusinessDate(row.endsOn) : "open"}
                  </p>
                  {row.joiningConfirmedOn && <p className="text-xs text-muted-foreground">Joining confirmed {formatBusinessDate(row.joiningConfirmedOn)}</p>}
                  {row.note && <p className="break-words text-xs">{row.note}</p>}
                  {mayWrite && row.status !== "ENDED" && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button type="button" variant="outline" size="sm" onClick={() => setEditing(row.id)}>
                        Edit
                      </Button>
                      <Button type="button" variant="outline" size="sm" disabled={update.isPending} onClick={() => move(row, row.status === "ACTIVE" ? "ON_HOLD" : "ACTIVE")}>
                        {row.status === "ACTIVE" ? "Put on hold" : "Resume"}
                      </Button>
                      {row.status === "ACTIVE" && !row.joiningConfirmedOn && (
                        <Button type="button" variant="outline" size="sm" disabled={confirm.isPending} onClick={() => confirmJoining(row)}>
                          Confirm joining
                        </Button>
                      )}
                      {row.status === "ACTIVE" && (
                        <Button type="button" variant="outline" size="sm" onClick={() => setAction({ id: row.id, kind: "transfer" })}>
                          Transfer
                        </Button>
                      )}
                      <Button type="button" variant="outline" size="sm" onClick={() => setAction({ id: row.id, kind: "exit" })}>
                        Exit
                      </Button>
                    </div>
                  )}
                  <div>
                    <Button type="button" variant="ghost" size="sm" aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)}>
                      {open === row.id ? "Hide details" : "Details"}
                    </Button>
                  </div>
                  {open === row.id && <DeploymentDetails deployment={row} maySeeSettlement={maySeeSettlement} />}
                </li>
              ),
            )}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
