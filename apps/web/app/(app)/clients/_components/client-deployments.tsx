"use client";

import { DEPLOYMENT_REASON_MAX, DEPLOYMENT_STATUSES, DEPLOYMENT_STATUS_LABEL, type DeploymentStatus } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { DeploymentDetails } from "../../employees/_components/deployment-details";
import { DeploymentExitForm } from "../../employees/_components/deployment-exit-form";
import { DeploymentTransferForm } from "../../employees/_components/deployment-transfer-form";
import { useConfirmJoining, type Deployment } from "../../employees/_components/queries";
import { useBulkExit, useClientDeployments, type BulkExitResponse } from "./client-deployment-queries";

const PAGE_SIZE = 10;
/** The API takes at most this many deployments in one bulk exit (`MAX_BULK_EXIT`, D-1107). */
const MAX_BULK = 50;
const ALL = "all";
const TONE = { ACTIVE: "success", ON_HOLD: "warning", ENDED: "neutral" } as const satisfies Record<DeploymentStatus, string>;

/**
 * A client's deployments with their lifecycle (T-1094, F-171, D-1107): who is deployed here, Confirm joining,
 * Transfer, Exit and Details per row, and a bulk exit for the ticked live rows that makes one settlement draft per
 * person. `canWrite` (Owner and Managers) shows the actions; the API decides who may and answers per person.
 */
export function ClientDeployments({ clientId, canWrite, maySeeSettlement }: { clientId: string; canWrite: boolean; maySeeSettlement: boolean }) {
  const [status, setStatus] = useState<DeploymentStatus | undefined>("ACTIVE");
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useClientDeployments(clientId, status, page, PAGE_SIZE);
  useClampPage(data, setPage);
  const [selected, setSelected] = useState<Map<string, Deployment>>(new Map());
  const [bulk, setBulk] = useState(false);
  const [action, setAction] = useState<{ id: string; kind: "transfer" | "exit" } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const confirm = useConfirmJoining();

  const live = (row: Deployment) => row.status !== "ENDED";
  const pageLive = data?.items.filter(live) ?? [];
  const allTicked = pageLive.length > 0 && pageLive.every((row) => selected.has(row.id));
  const someTicked = pageLive.some((row) => selected.has(row.id));

  const toggle = (row: Deployment) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id);
      else if (next.size < MAX_BULK) next.set(row.id, row);
      return next;
    });
  const togglePage = () =>
    setSelected((prev) => {
      const next = new Map(prev);
      for (const row of pageLive) {
        if (allTicked) next.delete(row.id);
        else if (next.size < MAX_BULK) next.set(row.id, row);
      }
      return next;
    });

  const changeStatus = (value: string) => {
    setStatus(value === ALL ? undefined : (value as DeploymentStatus));
    setPage(1);
  };

  const confirmJoining = (row: Deployment) =>
    confirm.mutate(row.id, {
      onSuccess: () => toast.success(`Joining of ${row.employee.name} confirmed.`),
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <section aria-labelledby="client-deployments" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id="client-deployments" className="text-overline text-muted-foreground uppercase">
          Deployments
        </h3>
        <Select value={status ?? ALL} onValueChange={changeStatus}>
          <SelectTrigger size="sm" aria-label="Filter deployments by status" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {DEPLOYMENT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {DEPLOYMENT_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {canWrite && selected.size > 0 && !bulk && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm">
          <span>{selected.size} selected</span>
          <Button type="button" size="sm" onClick={() => setBulk(true)}>
            Exit selected
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Map())}>
            Clear
          </Button>
          {selected.size >= MAX_BULK && <span className="text-xs text-muted-foreground">At most {MAX_BULK} at a time.</span>}
        </div>
      )}
      {canWrite && bulk && (
        <BulkExitForm
          rows={[...selected.values()]}
          onDone={(remaining) => {
            setBulk(false);
            setSelected(new Map([...selected].filter(([id]) => remaining.includes(id))));
          }}
        />
      )}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No deployments{status ? ` that are ${DEPLOYMENT_STATUS_LABEL[status].toLowerCase()}` : ""}.</p>
      ) : (
        <>
          {canWrite && pageLive.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                aria-label="Select all live deployments on this page"
                checked={allTicked}
                ref={(el) => {
                  if (el) el.indeterminate = someTicked && !allTicked;
                }}
                onChange={togglePage}
              />
              Select all on this page
            </label>
          )}
          <ul className="grid gap-2">
            {data.items.map((row) =>
              action?.id === row.id ? (
                <li key={row.id}>
                  {action.kind === "transfer" ? <DeploymentTransferForm deployment={row} onDone={() => setAction(null)} /> : <DeploymentExitForm deployment={row} onDone={() => setAction(null)} />}
                </li>
              ) : (
                <li key={row.id} data-state={selected.has(row.id) ? "selected" : undefined} className="grid gap-1 rounded-lg border px-3 py-2 text-sm data-[state=selected]:bg-muted/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {canWrite && live(row) && (
                        <input type="checkbox" className="size-4 accent-primary" aria-label={`Select ${row.employee.name}`} checked={selected.has(row.id)} onChange={() => toggle(row)} />
                      )}
                      <p className="min-w-0 break-words font-medium">{row.employee.name}</p>
                    </div>
                    <StatusBadge tone={TONE[row.status]}>{DEPLOYMENT_STATUS_LABEL[row.status]}</StatusBadge>
                  </div>
                  <p className="break-words text-xs text-muted-foreground">{[row.site, row.branch, row.department].filter(Boolean).join(" · ")}</p>
                  <p className="text-xs text-muted-foreground">
                    {row.agreement ? `${row.agreement.title} · ` : ""}
                    {formatBusinessDate(row.startsOn)} to {row.endsOn ? formatBusinessDate(row.endsOn) : "open"}
                  </p>
                  {row.joiningConfirmedOn && <p className="text-xs text-muted-foreground">Joining confirmed {formatBusinessDate(row.joiningConfirmedOn)}</p>}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {canWrite && row.status === "ACTIVE" && !row.joiningConfirmedOn && (
                      <Button type="button" variant="outline" size="sm" disabled={confirm.isPending} onClick={() => confirmJoining(row)}>
                        Confirm joining
                      </Button>
                    )}
                    {canWrite && row.status === "ACTIVE" && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setAction({ id: row.id, kind: "transfer" })}>
                        Transfer
                      </Button>
                    )}
                    {canWrite && live(row) && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setAction({ id: row.id, kind: "exit" })}>
                        Exit
                      </Button>
                    )}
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

/** One last working day, notice date and reason for every ticked person; the API answers per person (D-1107). */
function BulkExitForm({ rows, onDone }: { rows: Deployment[]; onDone: (failedIds: string[]) => void }) {
  const exit = useBulkExit();
  const [lastWorkingDay, setLastWorkingDay] = useState(todayInIndia());
  const [noticeGivenOn, setNoticeGivenOn] = useState("");
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<BulkExitResponse | null>(null);
  const latestStart = rows.reduce((max, row) => (row.startsOn > max ? row.startsOn : max), "");
  const names = new Map(rows.map((row) => [row.id, row.employee.name]));

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    exit.mutate(
      { deploymentIds: rows.map((row) => row.id), lastWorkingDay, reason, ...(noticeGivenOn ? { noticeGivenOn } : {}) },
      {
        onSuccess: (res) => {
          setResult(res);
          if (res.exited > 0) toast.success(`${res.exited} ${res.exited === 1 ? "person" : "people"} exited.`);
        },
      },
    );
  };

  if (result) {
    const failed = result.results.filter((r) => !r.ok);
    return (
      <div className="grid gap-2 rounded-lg bg-muted/50 p-3 text-sm" role="status">
        <p className="font-medium">
          {result.exited} exited{failed.length > 0 ? `, ${failed.length} not exited` : ""}.
        </p>
        {failed.length > 0 && (
          <ul className="grid gap-1 text-xs">
            {failed.map((r) => (
              <li key={r.deploymentId} className="break-words">
                {names.get(r.deploymentId) ?? "Someone"}: {r.error}
              </li>
            ))}
          </ul>
        )}
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => onDone(failed.map((r) => r.deploymentId))}>
            Done
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Form error={exit.error} onSubmit={onSubmit} className="grid gap-3 rounded-lg bg-muted/50 p-3">
      <p className="text-sm font-medium">
        Exit {rows.length} {rows.length === 1 ? "person" : "people"}
      </p>
      <p className="text-xs text-muted-foreground">One exit and one settlement draft is made per person. Nothing is paid. The same day and reason apply to everyone.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="bulkLastWorkingDay" name="lastWorkingDay" label="Last working day" required>
          <Input id="bulkLastWorkingDay" type="date" required min={latestStart} max={todayInIndia()} value={lastWorkingDay} onChange={(event) => setLastWorkingDay(event.target.value)} />
        </Field>
        <Field id="bulkNoticeGivenOn" name="noticeGivenOn" label="Notice given on" hint="Leave empty if no notice was given.">
          <Input id="bulkNoticeGivenOn" type="date" max={lastWorkingDay} value={noticeGivenOn} onChange={(event) => setNoticeGivenOn(event.target.value)} />
        </Field>
      </div>
      <Field id="bulkExitReason" name="reason" label="Reason" required>
        <Textarea id="bulkExitReason" rows={2} required maxLength={DEPLOYMENT_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={exit.isPending}>
          {exit.isPending ? "Saving…" : `Record ${rows.length} ${rows.length === 1 ? "exit" : "exits"}`}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={exit.isPending} onClick={() => onDone(rows.map((row) => row.id))}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}
