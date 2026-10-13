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
import { ChevronLeft, ChevronRight, Lock, Plus, Receipt, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaiseFixed } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { ExpenseDetailSheet } from "./expense-detail-sheet";
import { ExpenseFormSheet } from "./expense-form-sheet";
import { ExpenseStatusBadge } from "./expense-status-badge";
import { expenseCode, monthRange } from "./format";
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
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const status = EXPENSE_STATUSES.find((s) => s === searchParams.get("status"));
  const month = searchParams.get("month") ?? "";
  const range = monthRange(month);
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  const [logging, setLogging] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const { data, isPending, error, isFetching } = useExpenses({
    q: q || undefined,
    status,
    from: range?.from,
    to: range?.to,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  /** Updates the URL query; an empty value removes the key. Any filter change returns to page 1. */
  const setParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
  };

  // The sheet shows the row from the current list data, so it is never a stale copy.
  const open: Expense | null = data?.items.find((e) => e.id === openId) ?? null;
  const first = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const last = data ? Math.min(data.page * data.pageSize, data.total) : 0;
  const filtered = Boolean(q || status || range);

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          <Button onClick={() => setLogging(true)}>
            <Plus /> Log expense
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input key={q} name="q" defaultValue={q} placeholder="Search title or notes" aria-label="Search expenses" className="pl-8" />
          </form>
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
          <Input
            type="month"
            value={month}
            onChange={(event) => setParams({ month: event.target.value, page: null })}
            aria-label="Filter by month spent"
            className="w-full sm:w-44"
          />
        </div>

        {error ? (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(error)}
          </p>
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
            hint={filtered ? "Try another month, status or search." : "Log the first business expense to send it for approval."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3">
              <p className="text-sm text-muted-foreground">{range ? "Total for the month" : "Total"}</p>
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
            <div className="flex items-center justify-between gap-2 border-t px-4 py-3">
              <p className="tabular text-xs text-muted-foreground">
                Showing {first}–{last} of {data.total}
              </p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={data.page <= 1} onClick={() => setParams({ page: data.page > 2 ? String(data.page - 1) : null })}>
                  <ChevronLeft /> Previous
                </Button>
                <Button variant="outline" size="sm" disabled={last >= data.total} onClick={() => setParams({ page: String(data.page + 1) })}>
                  Next <ChevronRight />
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
      <ExpenseFormSheet open={logging} onOpenChange={setLogging} />
      <ExpenseDetailSheet expense={open} onOpenChange={(isOpen) => !isOpen && setOpenId(null)} />
    </>
  );
}
