"use client";

import { HOLIDAY_DEPARTMENTS_MAX, MAX_LEAVE_NAME_LENGTH } from "@fa/shared";
import { CalendarDays, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDay, todayInIndia } from "@/lib/datetime";
import { useAddHoliday, useDeleteHoliday, useHolidays, type Holiday } from "./leave-policy-queries";

const PAGE_SIZE = 10;

/** "Sales, Field Ops" typed in the form, as the list the API takes; blank = everyone (T-2190). */
export function parseDepartments(text: string): string[] {
  return text
    .split(",")
    .map((d) => d.trim())
    .filter((d) => d !== "");
}

/** Who a holiday is for, in the table. */
export function holidayAudience(holiday: Pick<Holiday, "departments">): string {
  return holiday.departments.length === 0 ? "Everyone" : holiday.departments.join(", ");
}

/** The company holidays, a year at a time. Leave counts skip them; deleting one does not touch leave already counted. */
export function HolidaysCard() {
  const [year, setYear] = useState(() => Number(todayInIndia().slice(0, 4)));
  const [page, setPage] = useState(1);
  const [removing, setRemoving] = useState<Holiday | null>(null);
  const { data, error, isPending, refetch, isFetching } = useHolidays({ year, page, pageSize: PAGE_SIZE });
  const add = useAddHoliday();
  const remove = useDeleteHoliday();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const date = String(values.get("date") ?? "");
    add.mutate(
      { date, name: String(values.get("name") ?? "").trim(), departments: parseDepartments(String(values.get("departments") ?? "")) },
      {
        onSuccess: () => {
          toast.success("Holiday added.");
          form.reset();
          // Show the year the holiday is in.
          const addedYear = Number(date.slice(0, 4));
          if (addedYear !== year) {
            setYear(addedYear);
            setPage(1);
          }
        },
      },
    );
  };

  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="text-base font-semibold">Holidays</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        A holiday is not counted as leave. One holiday per date. Name departments to make it a holiday for them only. Work on a holiday earns comp-off leave.
      </p>

      <Form error={add.error} onSubmit={onSubmit} className="mt-3 grid gap-3">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
          <Field id="holiday-date" name="date" label="Date" required>
            <Input id="holiday-date" name="date" type="date" required />
          </Field>
          <Field id="holiday-name" name="name" label="Name" required>
            <Input id="holiday-name" name="name" required maxLength={MAX_LEAVE_NAME_LENGTH} placeholder="Diwali" />
          </Field>
          <Field id="holiday-departments" name="departments" label="Departments" hint={`Comma separated, up to ${HOLIDAY_DEPARTMENTS_MAX}. Blank for everyone.`}>
            <Input id="holiday-departments" name="departments" placeholder="Everyone" />
          </Field>
          <Button type="submit" disabled={add.isPending}>
            {add.isPending ? "Adding…" : "Add holiday"}
          </Button>
        </div>
        <FormErrorNote />
      </Form>

      <div className="mt-4 flex items-center gap-2">
        <Field id="holiday-year" label="Year">
          <Input
            id="holiday-year"
            type="number"
            inputMode="numeric"
            min={2000}
            max={2100}
            step={1}
            className="w-28"
            value={year}
            onChange={(e) => {
              const next = Number(e.target.value);
              if (Number.isInteger(next) && next >= 2000 && next <= 2100) {
                setYear(next);
                setPage(1);
              }
            }}
          />
        </Field>
      </div>

      <div className="mt-3">
        {error ? (
          <LoadError error={error} compact onRetry={() => void refetch()} />
        ) : isPending ? (
          <Skeleton className="h-24" />
        ) : data.items.length === 0 ? (
          <EmptyState icon={CalendarDays} title={`No holidays in ${year}`} hint="Add the dates the office is closed." compact />
        ) : (
          <div className="grid gap-3">
            <div className="overflow-x-auto rounded-lg border">
              <Table aria-busy={isFetching}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-overline uppercase">Date</TableHead>
                    <TableHead className="text-overline uppercase">Name</TableHead>
                    <TableHead className="text-overline uppercase">For</TableHead>
                    <TableHead className="text-overline text-right uppercase">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.map((holiday) => (
                    <TableRow key={holiday.id}>
                      <TableCell className="whitespace-nowrap">{formatBusinessDay(holiday.date)}</TableCell>
                      <TableCell className="font-medium">{holiday.name}</TableCell>
                      <TableCell className="text-muted-foreground">{holidayAudience(holiday)}</TableCell>
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" onClick={() => setRemoving(holiday)} aria-label={`Delete ${holiday.name}`}>
                          <Trash2 /> Delete
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        )}
      </div>

      <ArchiveDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Delete this holiday?"
        description={removing ? `${removing.name} on ${formatBusinessDay(removing.date)} will count as a working day again for new leave. Leave already counted keeps its days.` : ""}
        confirmLabel="Delete holiday"
        pendingLabel="Deleting…"
        pending={remove.isPending}
        onConfirm={() => {
          if (!removing) return;
          remove.mutate(removing.id, {
            onSuccess: () => {
              toast.success("Holiday deleted.");
              setRemoving(null);
            },
            onError: (e) => {
              toast.error(e.message);
              setRemoving(null);
            },
          });
        }}
      />
    </div>
  );
}
