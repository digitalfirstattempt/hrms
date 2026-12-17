"use client";

import { BUILDER_DATASET_LABEL, REPORT_LABEL, REPORT_STATUS_FILTER, SCHEDULE_FREQUENCIES, SCHEDULE_FREQUENCY_LABEL, SCHEDULE_MONTH_DAY_MAX, SCHEDULE_WEEKDAYS, SCHEDULE_WEEKDAY_LABEL, SCHEDULE_WINDOW_LABEL, canReceiveReport, canUseReportBuilder, reportsForRole, type ReportKind, type ScheduleFrequency } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCurrentUser } from "@/lib/session";
import { useSavedBuilderReports } from "./queries";
import { ScheduleRecipientPicker } from "./schedule-recipient-picker";
import { useCreateSchedule, type ScheduleRecipient } from "./schedule-queries";

const ALL = "all";
const SAVED = "saved:";
const DAYS_OF_MONTH = Array.from({ length: SCHEDULE_MONTH_DAY_MAX }, (_, i) => i + 1);

/** New schedule, in a dialog (T-811). Owner and Managers only; there is no edit: delete and add again. */
export function ScheduleFormSheet({ open, onOpenChange, builderReportId }: { open: boolean; onOpenChange: (open: boolean) => void; builderReportId?: string }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>New schedule</SheetTitle>
          <SheetDescription>Email a report as a CSV on a weekday or a day of the month.</SheetDescription>
        </SheetHeader>
        {open && <ScheduleForm builderReportId={builderReportId} onCancel={() => onOpenChange(false)} onSaved={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function ScheduleForm({ builderReportId, onCancel, onSaved }: { builderReportId?: string; onCancel: () => void; onSaved: () => void }) {
  const me = useCurrentUser();
  const create = useCreateSchedule();
  const kinds = reportsForRole(me.role);

  const savedReports = useSavedBuilderReports();
  const canBuild = canUseReportBuilder(me.role);
  // One source: a standard report (its kind) or one of the person's saved custom reports ("saved:<id>", T-2300).
  const [source, setSource] = useState<string>(builderReportId ? `${SAVED}${builderReportId}` : (kinds[0] ?? "RECRUITER"));
  const savedId = source.startsWith(SAVED) ? source.slice(SAVED.length) : undefined;
  const kind: ReportKind = kinds.find((k) => k === source) ?? kinds[0] ?? "RECRUITER";
  const [statusFilter, setStatusFilter] = useState(ALL);
  const [frequency, setFrequency] = useState<ScheduleFrequency>("WEEKLY");
  const [weekday, setWeekday] = useState("1");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [time, setTime] = useState("09:00");
  const [recipients, setRecipients] = useState<ScheduleRecipient[]>([]);
  const filter = savedId ? undefined : REPORT_STATUS_FILTER[kind];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate(
      {
        ...(savedId ? { builderReportId: savedId } : { kind }),
        statusFilter: filter && statusFilter !== ALL ? statusFilter : null,
        frequency,
        ...(frequency === "WEEKLY" ? { weekday: Number(weekday) } : { dayOfMonth: Number(dayOfMonth) }),
        time,
        recipientIds: recipients.map((r) => r.id),
      },
      {
        onSuccess: () => {
          toast.success("Schedule saved.");
          onSaved();
        },
      },
    );
  };

  return (
    <Form error={create.error} className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
      <SheetBody className="gap-4">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <div className={filter ? "min-w-0" : "min-w-0 sm:col-span-2"}>
            <Field id="kind" label="Report" required>
              <Select
                value={source}
                onValueChange={(v) => {
                  setSource(v);
                  setStatusFilter(ALL);
                  // A saved report goes only to people who may use the builder; a revenue report only to roles that open it (T-2100, D-2172): drop who is ruled out.
                  const next = kinds.find((k) => k === v);
                  setRecipients((chosen) => chosen.filter((r) => (next ? canReceiveReport(r.role, next) : canUseReportBuilder(r.role))));
                }}
              >
                <SelectTrigger id="kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {kinds.map((k) => (
                    <SelectItem key={k} value={k}>
                      {REPORT_LABEL[k]}
                    </SelectItem>
                  ))}
                  {canBuild &&
                    (savedReports.data?.items ?? []).map((r) => (
                      <SelectItem key={r.id} value={`${SAVED}${r.id}`}>
                        {r.name} ({BUILDER_DATASET_LABEL[r.dataset]}, saved report)
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          {filter && (
            <Field id="statusFilter" label={filter.noun === "category" ? "Category" : "Status"}>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger id="statusFilter" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{filter.noun === "category" ? "All categories" : "All statuses"}</SelectItem>
                  {filter.values.map((s) => (
                    <SelectItem key={s} value={s}>
                      {filter.label[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field id="frequency" label="How often" required>
            <Select value={frequency} onValueChange={(v) => setFrequency(SCHEDULE_FREQUENCIES.find((f) => f === v) ?? "WEEKLY")}>
              <SelectTrigger id="frequency" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SCHEDULE_FREQUENCIES.map((f) => (
                  <SelectItem key={f} value={f}>
                    {SCHEDULE_FREQUENCY_LABEL[f]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {frequency === "WEEKLY" ? (
            <Field id="weekday" label="On" required>
              <Select value={weekday} onValueChange={setWeekday}>
                <SelectTrigger id="weekday" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCHEDULE_WEEKDAYS.map((d) => (
                    <SelectItem key={d} value={String(d)}>
                      {SCHEDULE_WEEKDAY_LABEL[d]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <Field id="dayOfMonth" label="On day" required hint={`1 to ${SCHEDULE_MONTH_DAY_MAX}, so every month has it.`}>
              <Select value={dayOfMonth} onValueChange={setDayOfMonth}>
                <SelectTrigger id="dayOfMonth" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DAYS_OF_MONTH.map((d) => (
                    <SelectItem key={d} value={String(d)}>
                      {d}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field id="time" label="At" required hint={`India time. The report covers ${SCHEDULE_WINDOW_LABEL[frequency]}.`}>
            <Input id="time" name="time" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          <div className="min-w-0 sm:col-span-2">
            <ScheduleRecipientPicker kind={savedId ? undefined : kind} builderReportId={savedId} chosen={recipients} onChange={setRecipients} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">The file holds only the rows you can see in this report. If email is not set up on the server, the run shows as failed and nothing is sent.</p>
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Save schedule"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
