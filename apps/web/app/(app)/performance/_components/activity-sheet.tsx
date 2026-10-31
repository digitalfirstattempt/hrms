"use client";

import { DAILY_COUNT_KINDS, DAILY_COUNT_LABEL, MAX_DAILY_COUNT_REASON } from "@fa/shared";
import { Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DailyCountFields } from "@/components/patterns/daily-count-fields";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate, formatMonth, monthRange, todayInIndia } from "@/lib/datetime";
import { countFromInput, useCorrectDay, usePersonDailyCounts, type PersonDailyCounts } from "@/lib/daily-counts";

/**
 * One person's logged days for the month (T-796, F-081), read by the Owner, their Manager or their Team Lead. The Owner
 * can also correct a day, in a locked month too, with a reason the API keeps in the audit row.
 */
export function ActivitySheet({
  person,
  month,
  canCorrect,
  onOpenChange,
}: {
  person: { userId: string; name: string } | null;
  month: string;
  canCorrect: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, error } = usePersonDailyCounts(person?.userId ?? null, month);
  return (
    <Sheet open={person !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Calls and activity</SheetTitle>
          <SheetDescription>{person ? `${person.name}, ${formatMonth(month)}` : "One person's logged days."}</SheetDescription>
        </SheetHeader>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 pb-4">
          {error ? (
            <LoadError error={error} />
          ) : !data ? (
            <Skeleton className="h-40 rounded-xl" />
          ) : (
            <>
              <Days data={data} />
              {canCorrect && person && <CorrectForm key={`${person.userId}-${month}`} userId={person.userId} month={month} data={data} />}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Days({ data }: { data: PersonDailyCounts }) {
  return (
    <div className="grid gap-2">
      {data.locked && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Lock className="size-4" aria-hidden /> Locked since {formatBusinessDate(data.editableUntil)}.
        </p>
      )}
      {data.days.length === 0 ? (
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Nothing logged this month.</p>
      ) : (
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
              <TableRow>
                <TableCell className="font-semibold">Total</TableCell>
                {DAILY_COUNT_KINDS.map((kind) => (
                  <TableCell key={kind} className="tabular text-right font-semibold">
                    {data.totals[kind]}
                  </TableCell>
                ))}
              </TableRow>
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function CorrectForm({ userId, month, data }: { userId: string; month: string; data: PersonDailyCounts }) {
  const range = monthRange(month);
  const today = todayInIndia();
  const [day, setDay] = useState(() => (today.startsWith(month) || !range ? today : range.to));
  const correct = useCorrectDay();
  const existing = data.days.find((d) => d.day === day);
  const max = range && range.to < today ? range.to : today;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    correct.mutate(
      {
        userId,
        day,
        calls: countFromInput(form.get("calls")),
        lineups: countFromInput(form.get("lineups")),
        interviews: countFromInput(form.get("interviews")),
        selections: countFromInput(form.get("selections")),
        reason: String(form.get("reason") ?? ""),
      },
      { onSuccess: () => toast.success(`Corrected ${formatBusinessDate(day)}.`) },
    );
  };

  return (
    <Form error={correct.error} onSubmit={onSubmit} className="grid gap-4 rounded-xl border bg-card p-4" aria-label="Correct a day">
      <div>
        <h3 className="text-sm font-semibold">Correct a day</h3>
        <p className="text-sm text-muted-foreground">Replaces the day&rsquo;s numbers, even in a locked month. The reason is kept in the audit log.</p>
      </div>
      <Field id="correct-day" name="day" label="Day">
        <Input id="correct-day" type="date" required min={range?.from} max={max} value={day} onChange={(event) => event.target.value && setDay(event.target.value)} />
      </Field>
      <DailyCountFields key={`${day}-${existing ? "saved" : "new"}`} idPrefix="correct" defaults={existing} />
      <Field id="correct-reason" name="reason" label="Reason" required>
        <Textarea id="correct-reason" name="reason" required maxLength={MAX_DAILY_COUNT_REASON} rows={2} />
      </Field>
      <FormErrorNote />
      <div>
        <Button type="submit" disabled={correct.isPending}>
          {correct.isPending ? "Saving…" : "Save correction"}
        </Button>
      </div>
    </Form>
  );
}
