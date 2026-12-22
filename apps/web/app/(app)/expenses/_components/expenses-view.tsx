"use client";

import {
  DEFAULT_PAGE_SIZE,
  EXPENSE_CATEGORY_LABEL,
  EXPENSE_STATUS_LABEL,
  EXPENSE_STATUSES,
  ROLE_LABEL,
  canAccess,
  findNavItem,
} from "@fa/shared";
import { Lock, Plus, Receipt } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { ShowingChip } from "@/components/patterns/showing-chip";
import { SearchBox } from "@/components/patterns/search-box";
import { DateFilter } from "@/components/patterns/date-filter";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate, formatMonth, monthRange } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaiseFixed } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { ExpenseDetailSheet } from "./expense-detail-sheet";
import { ExpenseFormSheet } from "./expense-form-sheet";
import { ExpenseStatusBadge } from "./expense-status-badge";
import { expenseCode } from "./format";
import { useExpenses, type Expense } from "./queries";

const ALL = "all";

/**
 * Expenses: log, list with a running total, and approve or reject. Search, status, month and page
 * live in the URL. Whether a row can be decided comes from the API (`canDecide`); the API checks again.
 */
export function ExpensesView() {
  const me = useCurrentUser();
  const item = findNavItem("expenses", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <ExpenseList title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function ExpenseList({ title, purpose }: { title: string; purpose: string }) {
  const canCreate = useCan("expenses", "create");
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = EXPENSE_STATUSES.find((s) => s === searchParams.get("status"));
  const month = searchParams.get("month") ?? "";
  const range = monthRange(month);
  // A link from the Accounts dashboard: approved in this month, whatever day the money was spent (T-2507).
  const approved = searchParams.get("approved") ?? "";
  const approvedMonth = monthRange(approved) ? approved : undefined;

  const [logging, setLogging] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const { data, isPending, error, isFetching } = useExpenses({
    q: q || undefined,
    status,
    approvedMonth,
    from: range?.from,
    to: range?.to,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  // The sheet shows the row from the current list data, so it is never a stale copy.
  const open: Expense | null = data?.items.find((e) => e.id === openId) ?? null;
  const filtered = Boolean(q || status || range || approvedMonth);

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          canCreate && (
            <Button onClick={() => setLogging(true)}>
              <Plus /> Log expense
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search title or notes" label="Search expenses" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {EXPENSE_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {EXPENSE_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DateFilter label="Spent" ariaLabel="Filter by month spent" type="month" value={month} onChange={(value) => setParams({ month: value, page: null })} />
        </div>
        {approvedMonth && <ShowingChip label={`Approved in ${formatMonth(approvedMonth)}`} onClear={() => setParams({ approved: null, page: null })} />}

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title={filtered ? "No expenses match these filters" : "No expenses yet"}
            hint={filtered ? "Try another month, status or search." : canCreate ? "Log the first business expense to send it for approval." : "Business expenses show here once someone logs one."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3">
              <p className="text-sm text-muted-foreground">{range ? "Total for the month" : "Total"}{status ? "" : " (excluding rejected)"}</p>
              <p className="tabular text-lg font-semibold">{formatPaiseFixed(data.totalAmountPaise)}</p>
            </div>
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Expense</TableHead>
                  <TableHead className="text-overline uppercase">Logged by</TableHead>
                  <TableHead className="text-overline uppercase">Spent on</TableHead>
                  <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((expense) => (
                  <TableRow key={expense.id}>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setOpenId(expense.id)}
                        className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="block font-medium hover:underline">{expense.title}</span>
                        <span className="block text-xs text-muted-foreground">
                          <span className="font-mono">{expenseCode(expense.code)}</span> · {EXPENSE_CATEGORY_LABEL[expense.category]}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell>{expense.submittedBy.name}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatBusinessDate(expense.spentOn)}</TableCell>
                    <TableCell className="text-right font-medium whitespace-nowrap">{formatPaiseFixed(expense.amountPaise)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <ExpenseStatusBadge status={expense.status} />
                        {expense.canDecide && (
                          <Button variant="outline" size="sm" onClick={() => setOpenId(expense.id)}>
                            Review
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <ExpenseFormSheet open={logging} onOpenChange={setLogging} />
      <ExpenseDetailSheet expense={open} onOpenChange={(isOpen) => !isOpen && setOpenId(null)} />
    </>
  );
}
