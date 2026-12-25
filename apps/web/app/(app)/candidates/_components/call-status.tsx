"use client";

import {
  APPLICATION_CALL_STATUSES,
  APPLICATION_CALL_STATUS_FILTERS,
  APPLICATION_CALL_STATUS_LABEL,
  JOB_APPLICATION_CALL_NOTE_MAX,
  type ApplicationCallStatus,
  type ApplicationCallStatusFilter,
  isApplicationCallStatus,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { errorMessage } from "@/lib/api/errors";
import { ContactOutcomeBadge } from "@/components/patterns/contact-outcome-badge";

type Person = { id: string; name: string };

/** The call status filter in the URL (`?call=INTERESTED`, `?call=none`); anything else is no filter (T-2472, T-2474). */
export function callFilterFromParam(value: string): ApplicationCallStatusFilter | undefined {
  return APPLICATION_CALL_STATUS_FILTERS.find((f) => f === value);
}

/** What the call cell reads from an application or a partner application row (T-2472, T-2474). */
export type CallFields = {
  callStatus: ApplicationCallStatus | null;
  callStatusAt: string | null;
  callStatusBy: Person | null;
  pickedBy: Person | null;
};

/**
 * Latest call status as a pill with who set it and when, and who picked the row (T-2472, T-2473, T-2474). `picked={false}`
 * leaves Picked by out for a table that shows it in its own column.
 */
export function CallCell({ row, picked = true }: { row: CallFields; picked?: boolean }) {
  return (
    <span className="block space-y-1">
      {row.callStatus ? <ContactOutcomeBadge outcome={row.callStatus} /> : <span className="block text-muted-foreground">Not called</span>}
      {row.callStatus && row.callStatusBy && row.callStatusAt && (
        <span className="block text-xs text-muted-foreground">
          {row.callStatusBy.name} · {formatDateTimeWithYear(row.callStatusAt)}
        </span>
      )}
      {picked && <span className="block text-xs text-muted-foreground">{row.pickedBy ? `Picked by ${row.pickedBy.name}` : "Not picked"}</span>}
    </span>
  );
}

/** The write a Log call form sends; the job application and the partner application hooks share the shape. */
export type CallStatusMutation = {
  mutate: (vars: { id: string; body: { status: ApplicationCallStatus; note?: string | null } }, options: { onSuccess: () => void }) => void;
  isPending: boolean;
  error: Error | null;
};

/**
 * Log call (T-2472, T-2474): the outcome of the call and an optional note. Starts with no status and does not send the
 * current one, since the same status again changes nothing on the API (D-22472).
 */
export function LogCallForm({ id, name, current, set }: { id: string; name: string; current: ApplicationCallStatus | null; set: CallStatusMutation }) {
  const [status, setStatus] = useState<ApplicationCallStatus | "">("");
  const [tried, setTried] = useState(false);
  const unchanged = status !== "" && status === current;
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTried(true);
    if (!status || unchanged) return;
    const form = event.currentTarget;
    const note = String(new FormData(form).get("note") ?? "").trim();
    set.mutate(
      { id, body: { status, note: note === "" ? null : note } },
      {
        onSuccess: () => {
          toast.success(`Call logged: ${APPLICATION_CALL_STATUS_LABEL[status]}.`);
          form.reset();
          setTried(false);
        },
      },
    );
  };
  return (
    <form onSubmit={onSubmit} className="mt-3 grid max-w-xl gap-2" aria-label={`Log call for ${name}`}>
      <label htmlFor={`call-status-${id}`} className="text-sm font-medium">
        Call status
      </label>
      <Select value={status} onValueChange={(v) => setStatus(isApplicationCallStatus(v) ? v : "")}>
        <SelectTrigger id={`call-status-${id}`} className="w-full sm:w-56" aria-invalid={tried && !status}>
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          {APPLICATION_CALL_STATUSES.map((s) => (
            <SelectItem key={s} value={s}>
              {APPLICATION_CALL_STATUS_LABEL[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {tried && !status && (
        <ErrorNote variant="plain" size="xs">
          Choose a call status.
        </ErrorNote>
      )}
      {tried && unchanged && (
        <ErrorNote variant="plain" size="xs">
          The call status is already {APPLICATION_CALL_STATUS_LABEL[status]}. Choose another one.
        </ErrorNote>
      )}
      <label htmlFor={`call-note-${id}`} className="text-sm font-medium">
        Note <span className="font-normal text-muted-foreground">(optional)</span>
      </label>
      <Textarea id={`call-note-${id}`} name="note" rows={2} maxLength={JOB_APPLICATION_CALL_NOTE_MAX} placeholder="For example: switched off, try after 6pm" />
      {set.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(set.error)}
        </ErrorNote>
      )}
      <div>
        <Button type="submit" size="sm" disabled={set.isPending}>
          {set.isPending ? "Saving…" : "Log call"}
        </Button>
      </div>
    </form>
  );
}

type CallChange = {
  id: string;
  fromStatus: ApplicationCallStatus | null;
  toStatus: ApplicationCallStatus;
  note: string | null;
  changedBy: Person;
  createdAt: string;
};

/** One page of the call log as a query returns it. */
export type CallLogQuery = {
  data?: { items: CallChange[]; total: number; pageSize: number };
  isPending: boolean;
  error: Error | null;
};

/** The calls logged on a row, newest first (T-2472, T-2474): who, when, from, to and the note. */
export function CallHistoryList({ log, page, onPage }: { log: CallLogQuery; page: number; onPage: (page: number) => void }) {
  if (log.error) return <LoadError error={log.error} />;
  if (log.isPending || !log.data) return <Skeleton className="mt-3 h-10 max-w-xl" />;
  const { items, total, pageSize } = log.data;
  return (
    <section className="mt-3 grid max-w-xl gap-2" aria-label="Call history">
      <h3 className="text-sm font-medium">Call history</h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No calls logged yet.</p>
      ) : (
        <ol className="grid gap-2 text-sm">
          {items.map((c) => (
            <li key={c.id} className="rounded-lg border px-3 py-2">
              <span className="block">
                {c.fromStatus ? `${APPLICATION_CALL_STATUS_LABEL[c.fromStatus]} → ` : ""}
                <span className="font-medium">{APPLICATION_CALL_STATUS_LABEL[c.toStatus]}</span>
              </span>
              <span className="block text-xs text-muted-foreground">
                {c.changedBy.name} · {formatDateTimeWithYear(c.createdAt)}
              </span>
              {c.note && <span className="mt-1 block break-words whitespace-pre-line">{c.note}</span>}
            </li>
          ))}
        </ol>
      )}
      {total > pageSize && <Pager page={page} pageSize={pageSize} total={total} onPage={onPage} />}
    </section>
  );
}
