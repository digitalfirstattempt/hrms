"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { expectedText } from "@/lib/expected-incentive";
import { pageParam, useListParams, type SetParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useExpectedIncentives } from "./queries";

/**
 * "Expected" (T-2514, D-22514, Book1 LINEUPS "this much payment will come in this much time"): the joined candidates whose
 * incentive is not raised yet, with who gets how much and in how many days. Worked out by the API on read and in none of
 * the page's totals; the raised row replaces it in the list below. Paged under `?epage`, searched with the list's `?q`.
 */
export function ExpectedIncentives({ setParams }: { setParams: SetParams }) {
  const { searchParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const page = pageParam(searchParams.get("epage"));
  const { data, isPending, error, isFetching } = useExpectedIncentives({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  const onPage = (p: number) => setParams({ epage: p > 1 ? String(p) : null });
  useClampPage(data, onPage);

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-labelledby="expected-incentives">
      <h2 id="expected-incentives" className="text-sm font-medium">
        Expected, not raised yet
      </h2>
      <p className="text-xs text-muted-foreground">
        What joined candidates should pay by today&apos;s rules and fees. Not in the pending, approved or paid totals. Candidates counted in a monthly slab are paid per month and are not listed here.
      </p>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">{q ? "No expected incentive matches this search." : "Nothing expected right now. A candidate shows here from the day they join until the incentive is raised."}</p>
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Candidate</TableHead>
                <TableHead className="text-overline uppercase">Joined on</TableHead>
                <TableHead className="text-overline uppercase">Person</TableHead>
                <TableHead className="text-overline uppercase">Rule</TableHead>
                <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                <TableHead className="text-overline uppercase">Due</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.flatMap((item) =>
                item.lines.map((line, index) => {
                  const text = expectedText(line);
                  return (
                    <TableRow key={`${item.joiningId}-${index}`}>
                      <TableCell className="min-w-40 max-w-64">
                        <span className="block font-medium whitespace-normal">{item.candidate.name}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{candidateCode(item.candidate.code)}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular">{formatBusinessDate(item.joiningDate)}</TableCell>
                      <TableCell className="min-w-32 whitespace-normal">{line.recipient.name}</TableCell>
                      <TableCell className="min-w-40 max-w-72 whitespace-normal">{line.ruleName}</TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular">{text.amount}</TableCell>
                      <TableCell className="whitespace-nowrap tabular">
                        {text.due}
                        {line.dueOn && <span className="block text-xs text-muted-foreground">{formatBusinessDate(line.dueOn)}</span>}
                      </TableCell>
                    </TableRow>
                  );
                }),
              )}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
          </div>
        </div>
      )}
    </section>
  );
}
