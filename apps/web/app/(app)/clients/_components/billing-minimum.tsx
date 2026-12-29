"use client";

import {
  billingMinimumError,
  quarterlyMinimumError,
  MINIMUM_EXCEPTION_KIND_LABEL,
  MINIMUM_EXCEPTION_KINDS,
  MINIMUM_REASON_MAX,
  MINIMUM_REQUEST_STATUS_LABEL,
  type ClientCommercialModel,
  type MinimumExceptionKind,
} from "@fa/shared";
import { History, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { currentMonthInIndia, formatDateTimeWithYear, formatMonth } from "@/lib/datetime";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import { useCan } from "@/lib/permissions";
import {
  useAddException,
  useApproveRequest,
  useBillingMinimum,
  useCancelException,
  useMinimumChanges,
  useMinimumExceptions,
  useMinimumRequests,
  useRejectRequest,
  useRequestException,
  useSetMinimum,
  useWithdrawRequest,
  type MinimumChange,
  type MinimumException,
  type MinimumRequest,
} from "./billing-minimum-queries";

const ACTION_LABEL: Record<MinimumChange["action"], string> = {
  TERMS_SET: "Minimum set",
  EXCEPTION_ADDED: "Exception added",
  EXCEPTION_CANCELLED: "Exception cancelled",
  REQUEST_SUBMITTED: "Exception requested",
  REQUEST_REJECTED: "Request rejected",
  REQUEST_WITHDRAWN: "Request withdrawn",
};

const figures = (m: { minMonthlyPaise: number | null; minHeadcount: number | null; minQuarterlyPaise?: number | null; retainerPaise?: number | null }) =>
  [
    m.minMonthlyPaise !== null && `${formatPaise(m.minMonthlyPaise)} a month`,
    m.minHeadcount !== null && `${m.minHeadcount} people`,
    m.minQuarterlyPaise != null && `${formatPaise(m.minQuarterlyPaise)} a quarter`,
    m.retainerPaise != null && `less a retainer of ${formatPaise(m.retainerPaise)}`,
  ].filter(Boolean).join(" · ") || "none";

/** Typed rupees to paise; null = empty, undefined = not a number. */
const toPaise = (text: string) => (text.trim() === "" ? null : rupeeInputToPaise(text));

function StandingForm({ clientId, model, current, onDone }: { clientId: string; model: ClientCommercialModel; current: { minMonthlyPaise: number | null; minHeadcount: number | null; minQuarterlyPaise: number | null; retainerPaise: number | null }; onDone: () => void }) {
  const set = useSetMinimum(clientId);
  const [month, setMonth] = useState(current.minMonthlyPaise === null ? "" : paiseToRupeeInput(current.minMonthlyPaise));
  const [heads, setHeads] = useState(current.minHeadcount === null ? "" : String(current.minHeadcount));
  const [quarter, setQuarter] = useState(current.minQuarterlyPaise === null ? "" : paiseToRupeeInput(current.minQuarterlyPaise));
  const [retainerText, setRetainerText] = useState(current.retainerPaise === null ? "" : paiseToRupeeInput(current.retainerPaise));
  const [from, setFrom] = useState(currentMonthInIndia());
  const [problem, setProblem] = useState<string | null>(null);
  const retainer = model === "RETAINER";
  const perHead = model === "PER_HEAD";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const paise = toPaise(month);
    if (paise === undefined) return setProblem("Enter the minimum in rupees.");
    const next = { minMonthlyPaise: paise, minHeadcount: wholeOrNull(heads) };
    const quarterPaise = toPaise(quarter);
    if (quarterPaise === undefined) return setProblem("Enter the quarterly commitment in rupees.");
    const retainerPaise = toPaise(retainerText);
    if (retainerPaise === undefined) return setProblem("Enter the retainer in rupees.");
    const message = billingMinimumError(model, { ...next, retainerPaise }) ?? (quarterPaise !== null ? quarterlyMinimumError(model) : null);
    setProblem(message);
    if (message) return;
    set.mutate({ ...next, minQuarterlyPaise: quarterPaise, retainerPaise, effectiveFrom: from }, {
      onSuccess: () => {
        toast.success("Minimum billing saved.");
        onDone();
      },
    });
  };

  return (
    <Form error={set.error} onSubmit={onSubmit} aria-label="Minimum billing" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      {!retainer && (
        <Field id="effectiveFrom" label="Applies from" hint="Months before this one keep the figures they had, so an invoice for an earlier month is not changed.">
          <MonthSwitch month={from} onChange={setFrom} />
        </Field>
      )}
      {retainer ? (
        <p className="text-sm text-muted-foreground">A retainer is already a fixed monthly amount, so it takes no minimum.</p>
      ) : (
        <Field id="minMonthlyPaise" label="Minimum monthly charge (₹)" hint="The month's service fee, over every site together, is never lower than this. Empty = none.">
          <Input id="minMonthlyPaise" inputMode="decimal" value={month} onChange={(e) => setMonth(e.target.value)} placeholder="150000" />
        </Field>
      )}
      {!retainer && (
        <Field id="minQuarterlyPaise" label="Quarterly commitment (₹)" hint="If a calendar quarter's service fee totals less than this, the shortfall is billed once, on the invoice of the quarter's last month. A surplus is not refunded. Empty = none.">
          <Input id="minQuarterlyPaise" inputMode="decimal" value={quarter} onChange={(e) => setQuarter(e.target.value)} placeholder="450000" />
        </Field>
      )}
      {!retainer && (
        <Field id="retainerPaise" label="Retainer paid apart (₹)" hint="A retainer the client pays apart from the invoice. The minimum monthly charge is billed less it, never below zero. It needs the minimum monthly charge. Empty = none.">
          <Input id="retainerPaise" inputMode="decimal" value={retainerText} onChange={(e) => setRetainerText(e.target.value)} placeholder="50000" />
        </Field>
      )}
      {perHead && (
        <Field id="minHeadcount" label="Committed head count" hint="Billed for at least this many people a month, at the per-head rate. Empty = none.">
          <Input id="minHeadcount" type="number" inputMode="numeric" min={1} step={1} value={heads} onChange={(e) => setHeads(e.target.value)} placeholder="10" />
        </Field>
      )}
      {problem && (
        <ErrorNote variant="plain" size="xs">
          {problem}
        </ErrorNote>
      )}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        {!retainer && (
          <Button type="submit" size="sm" disabled={set.isPending}>
            {set.isPending ? "Saving…" : "Save"}
          </Button>
        )}
      </div>
    </Form>
  );
}

function ExceptionForm({ clientId, model, asRequest, onDone }: { clientId: string; model: ClientCommercialModel; asRequest: boolean; onDone: () => void }) {
  const direct = useAddException(clientId);
  const asked = useRequestException(clientId);
  const add = asRequest ? asked : direct;
  const [month, setMonth] = useState(currentMonthInIndia());
  const [kind, setKind] = useState<MinimumExceptionKind>("WAIVED");
  const [money, setMoney] = useState("");
  const [heads, setHeads] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    let body = { month, kind, reason } as Parameters<typeof add.mutate>[0];
    if (kind === "OVERRIDE") {
      const paise = toPaise(money);
      if (paise === undefined) return setProblem("Enter the minimum in rupees.");
      const next = { minMonthlyPaise: paise, minHeadcount: wholeOrNull(heads) };
      const message = next.minMonthlyPaise === null && next.minHeadcount === null ? "Give the minimum charge or the head count to use that month." : billingMinimumError(model, next);
      setProblem(message);
      if (message) return;
      body = { ...body, ...next };
    }
    setProblem(null);
    add.mutate(body, {
      onSuccess: () => {
        toast.success(asRequest ? "Request sent to the Owner." : "Exception added.");
        onDone();
      },
    });
  };

  return (
    <Form error={add.error} onSubmit={onSubmit} aria-label={asRequest ? "Request exception" : "Add exception"} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <MonthSwitch month={month} onChange={setMonth} />
      <Field id="kind" label="What happens that month" required>
        <Select value={kind} onValueChange={(v) => setKind(v === "OVERRIDE" ? "OVERRIDE" : "WAIVED")}>
          <SelectTrigger id="kind" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MINIMUM_EXCEPTION_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {MINIMUM_EXCEPTION_KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {kind === "OVERRIDE" && (
        <>
          {model !== "RETAINER" && (
            <Field id="exception-min" name="minMonthlyPaise" label="Minimum monthly charge (₹)" hint="Empty keeps the standing figure. A different figure replaces it; to have none that month, waive the month instead.">
              <Input id="exception-min" inputMode="decimal" value={money} onChange={(e) => setMoney(e.target.value)} />
            </Field>
          )}
          {model === "PER_HEAD" && (
            <Field id="exception-heads" name="minHeadcount" label="Committed head count" hint="Empty keeps the standing figure. A different figure replaces it; to have none that month, waive the month instead.">
              <Input id="exception-heads" type="number" inputMode="numeric" min={1} step={1} value={heads} onChange={(e) => setHeads(e.target.value)} />
            </Field>
          )}
        </>
      )}
      <Field id="reason" label="Why" required>
        <Input id="reason" name="reason" required maxLength={MINIMUM_REASON_MAX} />
      </Field>
      {problem && (
        <ErrorNote variant="plain" size="xs">
          {problem}
        </ErrorNote>
      )}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={add.isPending}>
          {add.isPending ? "Saving…" : asRequest ? "Send request" : "Add exception"}
        </Button>
      </div>
    </Form>
  );
}

function Exception({ clientId, exception, canWrite }: { clientId: string; exception: MinimumException; canWrite: boolean }) {
  const cancel = useCancelException(clientId);
  const [cancelling, setCancelling] = useState(false);
  const onCancel = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    cancel.mutate(
      { id: exception.id, reason },
      {
        onSuccess: () => {
          toast.success("Exception cancelled.");
          setCancelling(false);
        },
      },
    );
  };
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{formatMonth(exception.month.slice(0, 7))}</span>
        <StatusBadge tone={exception.kind === "WAIVED" ? "warning" : "neutral"}>{MINIMUM_EXCEPTION_KIND_LABEL[exception.kind]}</StatusBadge>
      </div>
      {exception.kind === "OVERRIDE" && <span className="tabular">{figures(exception)}</span>}
      <p className="break-words whitespace-pre-line text-muted-foreground">{exception.reason}</p>
      <span className="text-muted-foreground">
        {exception.createdBy.name} · {formatDateTimeWithYear(exception.createdAt)}
      </span>
      {canWrite && !cancelling && (
        <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setCancelling(true)}>
          <X /> Cancel exception
        </Button>
      )}
      {canWrite && cancelling && (
        <Form error={cancel.error} onSubmit={onCancel} aria-label="Cancel exception" className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border bg-muted/40 p-3">
          <Field id={`cancel-${exception.id}`} name="reason" label="Why cancel" required>
            <Input id={`cancel-${exception.id}`} name="reason" autoFocus required maxLength={MINIMUM_REASON_MAX} />
          </Field>
          <FormErrorNote />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
            <Button type="submit" size="sm" disabled={cancel.isPending}>
              {cancel.isPending ? "Saving…" : "Cancel exception"}
            </Button>
          </div>
        </Form>
      )}
    </li>
  );
}

function Exceptions({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useMinimumExceptions(clientId, page);
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-10" />;
  if (data.total === 0) return <p className="text-xs text-muted-foreground">No month exceptions.</p>;
  return (
    <>
      <ul className="grid gap-2">
        {data.items.map((e) => (
          <Exception key={e.id} clientId={clientId} exception={e} canWrite={canWrite} />
        ))}
      </ul>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}

function Request({ clientId, request, isOwner, mine }: { clientId: string; request: MinimumRequest; isOwner: boolean; mine: boolean }) {
  const approve = useApproveRequest(clientId);
  const reject = useRejectRequest(clientId);
  const withdraw = useWithdrawRequest(clientId);
  const canWithdraw = useCan("client_billing_rules", "create");
  const [rejecting, setRejecting] = useState(false);
  const pending = request.status === "PENDING";
  const tone = request.status === "APPROVED" ? "success" : request.status === "PENDING" ? "warning" : "neutral";
  const onReject = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    reject.mutate(
      { id: request.id, reason },
      {
        onSuccess: () => {
          toast.success("Request rejected.");
          setRejecting(false);
        },
      },
    );
  };
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{formatMonth(request.month.slice(0, 7))}</span>
        <StatusBadge tone={tone}>{MINIMUM_REQUEST_STATUS_LABEL[request.status]}</StatusBadge>
      </div>
      <span>
        {MINIMUM_EXCEPTION_KIND_LABEL[request.kind]}
        {request.kind === "OVERRIDE" && ` · ${figures(request)}`}
      </span>
      <p className="break-words whitespace-pre-line text-muted-foreground">{request.reason}</p>
      <span className="text-muted-foreground">
        {request.requestedBy.name} · {formatDateTimeWithYear(request.createdAt)}
      </span>
      {request.decidedBy && (
        <span className="break-words text-muted-foreground">
          {request.decidedBy.name}
          {request.decisionNote ? `: ${request.decisionNote}` : ""}
        </span>
      )}
      {approve.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(approve.error)}
        </ErrorNote>
      )}
      {withdraw.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(withdraw.error)}
        </ErrorNote>
      )}
      {pending && isOwner && !rejecting && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={approve.isPending} onClick={() => approve.mutate(request.id, { onSuccess: () => toast.success("Exception added.") })}>
            {approve.isPending ? "Saving…" : "Approve"}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      )}
      {pending && mine && canWithdraw && !isOwner && (
        <Button type="button" variant="ghost" size="sm" className="justify-self-start" disabled={withdraw.isPending} onClick={() => withdraw.mutate(request.id, { onSuccess: () => toast.success("Request withdrawn.") })}>
          <X /> Withdraw request
        </Button>
      )}
      {pending && isOwner && rejecting && (
        <Form error={reject.error} onSubmit={onReject} aria-label="Reject request" className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border bg-muted/40 p-3">
          <Field id={`reject-${request.id}`} name="reason" label="Why reject" required>
            <Input id={`reject-${request.id}`} name="reason" autoFocus required maxLength={MINIMUM_REASON_MAX} />
          </Field>
          <FormErrorNote />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRejecting(false)}>
              Back
            </Button>
            <Button type="submit" size="sm" disabled={reject.isPending}>
              {reject.isPending ? "Saving…" : "Reject request"}
            </Button>
          </div>
        </Form>
      )}
    </li>
  );
}

function Requests({ clientId, isOwner, meId }: { clientId: string; isOwner: boolean; meId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useMinimumRequests(clientId, page);
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-10" />;
  if (data.total === 0) return null;
  return (
    <div className="grid gap-2">
      <h5 className="text-xs font-medium text-muted-foreground">Exception requests</h5>
      <ul className="grid gap-2">
        {data.items.map((r) => (
          <Request key={r.id} clientId={clientId} request={r} isOwner={isOwner} mine={r.requestedBy.id === meId} />
        ))}
      </ul>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </div>
  );
}

function Changes({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useMinimumChanges(clientId, page, true);
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-10" />;
  return (
    <>
      <ul className="grid gap-2">
        {data.items.map((c) => (
          <li key={c.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
            <span className="font-medium">
              {ACTION_LABEL[c.action]}
              {c.month && c.action === "TERMS_SET" && ` · from ${formatMonth(c.month.slice(0, 7))}`}
              {c.month && c.action !== "TERMS_SET" && ` · ${formatMonth(c.month.slice(0, 7))}`}
            </span>
            {c.action === "TERMS_SET" && (
              <span className="tabular text-muted-foreground">
                {figures({ minMonthlyPaise: c.fromMinMonthlyPaise, minHeadcount: c.fromMinHeadcount, minQuarterlyPaise: c.fromMinQuarterlyPaise })} to {figures({ minMonthlyPaise: c.toMinMonthlyPaise, minHeadcount: c.toMinHeadcount, minQuarterlyPaise: c.toMinQuarterlyPaise })}
              </span>
            )}
            {c.note && <span className="break-words text-muted-foreground">{c.note}</span>}
            <span className="text-muted-foreground">
              {c.changedBy.name} · {formatDateTimeWithYear(c.createdAt)}
            </span>
          </li>
        ))}
      </ul>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}

/**
 * Minimum billing on a payroll staffing client (T-896, F-163, D-372 to D-374): the standing minimum monthly charge and
 * head count commitment, and one month's exceptions. The Owner writes (`isOwner`); Manager and Accounts read. The web
 * never prices a month: the "Try a month" panel prints what the API's quote adds.
 */
export function BillingMinimum({ clientId, model, isOwner, canRequest }: { clientId: string; model: ClientCommercialModel; isOwner: boolean; canRequest: boolean }) {
  const { id: meId } = useCurrentUser();
  const { data, isPending, error } = useBillingMinimum(clientId);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  const none = !data || (data.minMonthlyPaise === null && data.minHeadcount === null && data.minQuarterlyPaise === null && data.retainerPaise === null);

  return (
    <section aria-labelledby="client-billing-minimum" className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <h4 id="client-billing-minimum" className="text-sm font-medium">
          Minimum billing
        </h4>
        {isOwner && !editing && data && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil /> Edit minimum
          </Button>
        )}
      </div>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-10" />
      ) : editing ? (
        <StandingForm clientId={clientId} model={model} current={data} onDone={() => setEditing(false)} />
      ) : (
        <>
          <p className="tabular text-sm">
            {none ? "No minimum." : figures(data)}
            {data.effectiveFrom && ` · from ${formatMonth(data.effectiveFrom.slice(0, 7))}`}
          </p>
          {data.later.map((l) => (
            <p key={l.effectiveFrom} className="tabular text-xs text-muted-foreground">
              From {formatMonth(l.effectiveFrom.slice(0, 7))}: {figures(l)}
            </p>
          ))}
          {data.warning && (
            <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs">
              {data.warning}
            </p>
          )}
          <p className="text-xs text-muted-foreground">Applies to the whole client once, not to each site. Heads short of a commitment bill first, then the fee tops up to the monthly minimum.</p>
          <Exceptions clientId={clientId} canWrite={isOwner} />
          <Requests clientId={clientId} isOwner={isOwner} meId={meId} />
          {(isOwner || canRequest) && !adding && (
            <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setAdding(true)}>
              <Plus /> {isOwner ? "Add month exception" : "Request month exception"}
            </Button>
          )}
          {adding && <ExceptionForm clientId={clientId} model={model} asRequest={!isOwner} onDone={() => setAdding(false)} />}
          <Button type="button" variant="ghost" size="sm" className="justify-self-start" aria-expanded={showChanges} onClick={() => setShowChanges((v) => !v)}>
            <History /> {showChanges ? "Hide minimum history" : "Minimum history"}
          </Button>
          {showChanges && <Changes clientId={clientId} />}
        </>
      )}
    </section>
  );
}
