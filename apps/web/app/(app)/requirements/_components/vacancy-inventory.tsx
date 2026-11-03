"use client";

import { VACANCY_STATE_LABEL } from "@fa/shared";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useVacancyInventory } from "./queries";

/**
 * Vacancy inventory (T-838, F-105, D-195): the openings the caller can see, by state, with a per-client breakdown
 * on request. Filled openings are Joined candidates; the rest follow the requirement's status.
 */
export function VacancyInventory() {
  const [byClient, setByClient] = useState(false);
  const [page, setPage] = useState(1);
  const { data, error, isFetching } = useVacancyInventory(page, true);

  if (error) return <LoadError error={error} />;
  const t = data?.totals;
  const num = (n: number | undefined) => (n === undefined ? undefined : String(n));

  return (
    <section aria-label="Vacancy inventory" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={`${VACANCY_STATE_LABEL.OPEN} vacancies`} value={num(t?.open)} />
        <StatCard label={`${VACANCY_STATE_LABEL.FILLED} vacancies`} value={num(t?.filled)} />
        <StatCard label={`${VACANCY_STATE_LABEL.ON_HOLD} vacancies`} value={num(t?.onHold)} />
        <StatCard label={`${VACANCY_STATE_LABEL.CANCELLED} vacancies`} value={num(t?.cancelled)} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t ? `${t.openings} openings across ${t.jobs} requirements. Filled means a candidate has joined; cancelled means the requirement is closed with the opening unfilled.` : " "}
        </p>
        <Button variant="outline" size="sm" aria-expanded={byClient} onClick={() => setByClient((v) => !v)}>
          {byClient ? <ChevronUp /> : <ChevronDown />} By client
        </Button>
      </div>
      {byClient &&
        (!data ? (
          <Skeleton className="h-32" />
        ) : data.items.length === 0 ? (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">No vacancies to show yet.</p>
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Client</TableHead>
                  <TableHead className="text-overline text-right uppercase">Openings</TableHead>
                  <TableHead className="text-overline text-right uppercase">Open</TableHead>
                  <TableHead className="text-overline text-right uppercase">Filled</TableHead>
                  <TableHead className="text-overline text-right uppercase">On hold</TableHead>
                  <TableHead className="text-overline text-right uppercase">Cancelled</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.client.id}>
                    <TableCell className="font-medium">{row.client.name}</TableCell>
                    <TableCell className="tabular text-right">{row.openings}</TableCell>
                    <TableCell className="tabular text-right">{row.open}</TableCell>
                    <TableCell className="tabular text-right">{row.filled}</TableCell>
                    <TableCell className="tabular text-right">{row.onHold}</TableCell>
                    <TableCell className="tabular text-right">{row.cancelled}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </div>
          </div>
        ))}
    </section>
  );
}
