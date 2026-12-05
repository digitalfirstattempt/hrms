"use client";

import { DEFAULT_PAGE_SIZE, EMPLOYER_CONTRIBUTION_COMPONENTS_MAX } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { UserMinus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { OptionPicker, PICKER_PAGE_SIZE, nextPickerPage, pagedPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import { errorMessage, unwrap } from "@/lib/api/errors";
import { useClampPage } from "@/lib/pagination";
import { useArchiveEmployerCostExemption, useCreateEmployerCostExemption, useEmployerContributionComponents, useEmployerCostExemptions } from "./employer-contribution-queries";

const REASON_MAX = 200;

/** People matching `q` (`GET /employees`), a small page at a time with the next page on scroll (T-2444a). */
function usePersonOptions(q: string) {
  return useInfiniteQuery({
    queryKey: ["employer-cost-exemption-person", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/employees", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/**
 * "Exemptions" under the employer costs (T-1100, D-1101): people the Owner exempts from one named cost. The next payroll run
 * skips that cost for them and the preview says so; payslips already issued keep their lines. Accounts reads only.
 */
export function EmployerCostExemptions({ canEdit }: { canEdit: boolean }) {
  const [page, setPage] = useState(1);
  const list = useEmployerCostExemptions(page, DEFAULT_PAGE_SIZE);
  useClampPage(list.data, setPage);
  const costs = useEmployerContributionComponents(1, EMPLOYER_CONTRIBUTION_COMPONENTS_MAX);
  const names = [...new Set(costs.data?.items.map((c) => c.name) ?? [])];
  const search = useSettledSearch();
  const people = pagedPicker(usePersonOptions(search.q));
  const [person, setPerson] = useState<PickerOption | null>(null);
  const [cost, setCost] = useState("");
  const [reason, setReason] = useState("");
  const create = useCreateEmployerCostExemption();
  const archive = useArchiveEmployerCostExemption();

  const onAdd = () => {
    if (!person || !cost) return;
    create.mutate(
      { userId: person.id, componentName: cost, reason: reason.trim() || null },
      {
        onSuccess: () => {
          toast.success(`${person.title} is exempt from ${cost}.`);
          setPerson(null);
          setCost("");
          setReason("");
        },
      },
    );
  };

  return (
    <section aria-labelledby="employer-exemptions-heading" className="grid gap-3 rounded-xl border bg-card p-4">
      <div>
        <h3 id="employer-exemptions-heading" className="text-base font-semibold">
          Exemptions
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {canEdit ? "Exempt a person from one employer cost. " : "People the Owner exempted from an employer cost. "}
          The next payroll run skips it for them; payslips already issued keep their lines.
        </p>
      </div>
      {canEdit && (
        <Form error={create.error} className="grid gap-4" onSubmit={onAdd}>
          <div className="grid gap-4 sm:grid-cols-2">
            <OptionPicker
              id="exemption-person"
              label="Person"
              placeholder="Search name or email"
              selected={person}
              onSelect={setPerson}
              typed={search.typed}
              onType={search.setTyped}
              {...people.props}
              options={people.items?.map((p) => ({ id: p.id, title: p.name, detail: p.email }))}
              emptyHint="No one matches."
              required
            />
            <Field id="componentName" label="Employer cost" required>
              <Select value={cost} onValueChange={setCost}>
                <SelectTrigger id="componentName" className="w-full">
                  <SelectValue placeholder="Choose a cost" />
                </SelectTrigger>
                <SelectContent>
                  {names.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field id="reason" label="Reason" hint="Optional. Shown in this list.">
            <Input id="reason" value={reason} maxLength={REASON_MAX} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <div>
            <Button type="submit" disabled={!person || !cost || create.isPending}>
              {create.isPending ? "Adding…" : "Exempt person"}
            </Button>
          </div>
        </Form>
      )}
      {list.error ? (
        <LoadError error={list.error} onRetry={() => void list.refetch()} />
      ) : list.isPending || !list.data ? (
        <Skeleton className="h-12" />
      ) : list.data.items.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-4 text-center text-sm text-muted-foreground">No one is exempt. Every employer cost applies to everyone it covers.</p>
      ) : (
        <>
          <ul className="divide-y rounded-md border">
            {list.data.items.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">{row.user.name}</span> is exempt from <span className="font-medium">{row.componentName}</span>
                  {row.reason && <span className="block break-words text-xs text-muted-foreground">{row.reason}</span>}
                </span>
                {canEdit && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={archive.isPending}
                    aria-label={`Remove ${row.user.name}'s exemption from ${row.componentName}`}
                    onClick={() =>
                      archive.mutate(row.id, {
                        onSuccess: () => toast.success("Exemption removed."),
                        onError: (err) => toast.error(errorMessage(err)),
                      })
                    }
                  >
                    <UserMinus /> Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {list.data.total > list.data.pageSize && <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
