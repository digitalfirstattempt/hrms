"use client";

import { EMPLOYER_COST_CATEGORY_LABEL } from "@fa/shared";
import { useState } from "react";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { OptionPicker, PICKER_PAGE_SIZE, nextPickerPage, pagedPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { currentMonthInIndia } from "@/lib/datetime";
import { formatPaiseFixed } from "@/lib/money";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useEmployerCostPreview, type EmployerCostPreview } from "./employer-contribution-queries";

const SKIPPED: Record<NonNullable<EmployerCostPreview["lines"][number]["skipped"]>, string> = {
  EMPLOYEE_TYPE: "Does not apply to this employee type",
  ABOVE_CEILING: "Wage is above the ceiling",
  EXEMPT: "Exempt for this person",
  ZERO: "Comes to nothing",
};

/** People matching `q` (`GET /employees`), a small page at a time with the next page on scroll (T-2444a). */
function usePersonOptions(q: string) {
  return useInfiniteQuery({
    queryKey: ["employer-cost-preview-person", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/employees", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/**
 * "Preview" under the employer costs (T-900, D-357): what the agency would pay on top of one person's pay for a month, from the
 * versions in force on that month's last day, by the same function the payroll run uses. Nothing is written.
 */
export function EmployerCostPreviewCard() {
  const search = useSettledSearch();
  const people = pagedPicker(usePersonOptions(search.q));
  const [person, setPerson] = useState<PickerOption | null>(null);
  const [month, setMonth] = useState(currentMonthInIndia());
  const preview = useEmployerCostPreview(person?.id ?? null, month);
  const data = preview.data;

  return (
    <section aria-labelledby="employer-cost-preview-heading" className="grid gap-3 rounded-xl border bg-card p-4">
      <div>
        <h3 id="employer-cost-preview-heading" className="text-base font-semibold">
          Preview employer cost
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">Choose a person and a month to see what the agency would pay on top of their pay. Nothing is saved.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <OptionPicker
          id="employer-cost-person"
          label="Person"
          placeholder="Search name or email"
          selected={person}
          onSelect={setPerson}
          typed={search.typed}
          onType={search.setTyped}
          {...people.props}
          options={people.items?.map((p) => ({ id: p.id, title: p.name, detail: p.email }))}
          emptyHint="No one matches."
          required={false}
        />
        <Field id="employer-cost-month" label="Month">
          <Input id="employer-cost-month" type="month" value={month} onChange={(event) => event.target.value && setMonth(event.target.value)} />
        </Field>
      </div>
      {person === null ? null : preview.error ? (
        <LoadError error={preview.error} onRetry={() => void preview.refetch()} />
      ) : preview.isPending || !data ? (
        <Skeleton className="h-20" />
      ) : data.lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">No employer cost is in force for {data.name} in this month.</p>
      ) : (
        <div className="grid gap-2 text-sm" aria-live="polite">
          <p className="text-muted-foreground">
            Gross pay for the month: <span className="font-medium text-foreground">{formatPaiseFixed(data.grossPaise)}</span>
          </p>
          <ul className="divide-y rounded-md border">
            {data.lines.map((line) => (
              <li key={line.componentId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>
                  <span className="font-medium">{line.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {EMPLOYER_COST_CATEGORY_LABEL[line.category]} · {line.skipped ? SKIPPED[line.skipped] : `on ${formatPaiseFixed(line.basePaise)}${line.wageBase === "BASIC" ? " basic wage" : ""}`}
                  </span>
                </span>
                <span className="tabular-nums">{formatPaiseFixed(line.amountPaise)}</span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between font-semibold">
            <span>Employer cost on top of pay</span>
            <span className="tabular-nums">{formatPaiseFixed(data.totalPaise)}</span>
          </p>
        </div>
      )}
    </section>
  );
}
