"use client";

import { DAILY_COUNT_KINDS, DAILY_COUNT_LABEL } from "@fa/shared";
import { Lock, PhoneCall } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DailyCountFields } from "@/components/patterns/daily-count-fields";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate, monthRange, todayInIndia } from "@/lib/datetime";
import { countFromInput, useMyDailyCounts, useSaveMyDay, type DailyCountMonth } from "@/lib/daily-counts";

/**
 * Calls and activity (T-796, F-081): the person's own four counts for each working day, typed in by them, and the
 * month's totals. The month stays open for the person until the API says it is locked (the grace days after it ends);
 * after that only the Owner corrects a day.
 */
export function DailyLog({ month }: { month: string }) {
  const { data, isPending, error } = useMyDailyCounts(month);
  if (error) return <LoadError error={error} />;
  if (isPending) return <Skeleton className="h-64 rounded-xl" />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {DAILY_COUNT_KINDS.map((kind) => (
          <Card key={kind} className="gap-0 py-0">
            <CardContent className="grid gap-1 p-4">
              <p className="text-xs font-medium text-muted-foreground">{DAILY_COUNT_LABEL[kind]}</p>
              <p className="tabular text-2xl font-semibold tracking-tight" data-testid={`total-${kind}`}>
                {data.totals[kind]}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
      {data.locked ? (
        <p className="flex items-start gap-2 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>This month was locked on {formatBusinessDate(data.editableUntil)}. Ask the Owner to correct a day.</span>
        </p>
      ) : (
        <DayForm key={month} month={month} data={data} />
      )}
      <DaysTable data={data} />
    </div>
  );
}

/** The day to open the form on: today in the month being viewed, else that month's last day. */
function startDay(month: string) {
  const today = todayInIndia();
  const range = monthRange(month);
  return today.startsWith(month) || !range ? today : range.to;
}

function DayForm({ month, data }: { month: string; data: DailyCountMonth }) {
  const range = monthRange(month);
  const today = todayInIndia();
  const [day, setDay] = useState(() => startDay(month));
  const save = useSaveMyDay();
  const existing = data.days.find((d) => d.day === day);
  const max = range && range.to < today ? range.to : today;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate(
      {
        day,
        calls: countFromInput(form.get("calls")),
        lineups: countFromInput(form.get("lineups")),
        interviews: countFromInput(form.get("interviews")),
        selections: countFromInput(form.get("selections")),
      },
      { onSuccess: () => toast.success(`Saved ${formatBusinessDate(day)}.`) },
    );
  };

  return (
    <Form error={save.error} onSubmit={onSubmit} className="grid gap-4 rounded-xl border bg-card p-4" aria-label="Log a day">
      <div>
        <h3 className="text-sm font-semibold">Log a day</h3>
        <p className="text-sm text-muted-foreground">
          Type in your counts for the day. Saving a day again replaces its numbers. You can edit this month until {formatBusinessDate(data.editableUntil)}.
        </p>
      </div>
      <div className="max-w-xs">
        <Field id="day" label="Day">
          <Input id="day" name="day" type="date" required min={range?.from} max={max} value={day} onChange={(event) => event.target.value && setDay(event.target.value)} />
        </Field>
      </div>
      {/* Remounted per day so the inputs start from that day's saved numbers. */}
      <DailyCountFields key={`${day}-${existing ? "saved" : "new"}`} idPrefix="log" defaults={existing} />
      <FormErrorNote />
      <div>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : existing ? "Update day" : "Save day"}
        </Button>
      </div>
    </Form>
  );
}

function DaysTable({ data }: { data: DailyCountMonth }) {
  if (data.days.length === 0) {
    return (
      <EmptyState
        compact
        icon={PhoneCall}
        title="No days logged this month"
        hint={data.locked ? "Nothing was logged before the month locked." : "Log your first day above and it shows here and in your month total."}
      />
    );
  }
  return (
    <div className="rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-overline uppercase">Day</TableHead>
            {DAILY_COUNT_KINDS.map((kind) => (
              <TableHead key={kind} className="text-right text-overline uppercase">
                {DAILY_COUNT_LABEL[kind]}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...data.days].reverse().map((row) => (
            <TableRow key={row.day}>
              <TableCell className="whitespace-nowrap font-medium">{formatBusinessDate(row.day)}</TableCell>
              {DAILY_COUNT_KINDS.map((kind) => (
                <TableCell key={kind} className="tabular text-right">
                  {row[kind]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
