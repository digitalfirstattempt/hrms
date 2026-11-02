"use client";

import {
  REPORT_LABEL,
  REPORT_STATUS_FILTER,
  SCHEDULE_FREQUENCIES,
  SCHEDULE_FREQUENCY_LABEL,
  SCHEDULE_MONTH_DAY_MAX,
  SCHEDULE_WEEKDAYS,
  SCHEDULE_WEEKDAY_LABEL,
  SCHEDULE_WINDOW_LABEL,
  reportsForRole,
  type ReportKind,
  type ScheduleFrequency,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useCurrentUser } from "@/lib/session";
import { ScheduleRecipientPicker } from "./schedule-recipient-picker";
import { useCreateSchedule, type ScheduleRecipient } from "./schedule-queries";

const ALL = "all";
const DAYS_OF_MONTH = Array.from(
  { length: SCHEDULE_MONTH_DAY_MAX },
  (_, i) => i + 1,
);

/** New schedule, in a right-hand sheet (T-811). Owner and Managers only; there is no edit: delete and add again. */
export function ScheduleFormSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>New schedule</SheetTitle>
          <SheetDescription>
            Email a report as a CSV on a weekday or a day of the month.
          </SheetDescription>
        </SheetHeader>
        {open && (
          <ScheduleForm
            onCancel={() => onOpenChange(false)}
            onSaved={() => onOpenChange(false)}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function ScheduleForm({
  onCancel,
  onSaved,
}: {
  onCancel: () => void;
  onSaved: () => void;
}) {
  const me = useCurrentUser();
  const create = useCreateSchedule();
  const kinds = reportsForRole(me.role);

  const [kind, setKind] = useState<ReportKind>(kinds[0] ?? "RECRUITER");
  const [statusFilter, setStatusFilter] = useState(ALL);
  const [frequency, setFrequency] = useState<ScheduleFrequency>("WEEKLY");
  const [weekday, setWeekday] = useState("1");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [time, setTime] = useState("09:00");
  const [recipients, setRecipients] = useState<ScheduleRecipient[]>([]);
  const filter = REPORT_STATUS_FILTER[kind];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate(
      {
        kind,
        statusFilter: filter && statusFilter !== ALL ? statusFilter : null,
        frequency,
        ...(frequency === "WEEKLY"
          ? { weekday: Number(weekday) }
          : { dayOfMonth: Number(dayOfMonth) }),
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
    <Form
      error={create.error}
      className="flex flex-1 flex-col"
      onSubmit={onSubmit}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="kind" label="Report" required>
          <Select
            value={kind}
            onValueChange={(v) => {
              setKind(kinds.find((k) => k === v) ?? kind);
              setStatusFilter(ALL);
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
            </SelectContent>
          </Select>
        </Field>
        {filter && (
          <Field
            id="statusFilter"
            label={filter.noun === "category" ? "Category" : "Status"}
          >
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger id="statusFilter" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>
                  {filter.noun === "category"
                    ? "All categories"
                    : "All statuses"}
                </SelectItem>
                {filter.values.map((s) => (
                  <SelectItem key={s} value={s}>
                    {filter.label[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="frequency" label="How often" required>
            <Select
              value={frequency}
              onValueChange={(v) =>
                setFrequency(
                  SCHEDULE_FREQUENCIES.find((f) => f === v) ?? "WEEKLY",
                )
              }
            >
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
            <Field
              id="dayOfMonth"
              label="On day"
              required
              hint={`1 to ${SCHEDULE_MONTH_DAY_MAX}, so every month has it.`}
            >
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
        </div>
        <Field
          id="time"
          label="At"
          required
          hint={`India time. The report covers ${SCHEDULE_WINDOW_LABEL[frequency]}.`}
        >
          <Input
            id="time"
            name="time"
            type="time"
            required
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </Field>
        <ScheduleRecipientPicker chosen={recipients} onChange={setRecipients} />
        <p className="text-xs text-muted-foreground">
          The file holds only the rows you can see in this report. If email is
          not set up on the server, the run shows as failed and nothing is sent.
        </p>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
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
