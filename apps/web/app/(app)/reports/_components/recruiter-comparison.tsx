"use client";

import {
  RECRUITER_COMPARE_MAX,
  RECRUITER_COMPARE_MIN,
  isMonth,
} from "@fa/shared";
import { Users, X } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { currentMonthInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { formatCell } from "./format";
import {
  useComparableRecruiters,
  useRecruiterComparison,
  type RecruiterComparison,
} from "./queries";

const PICKER_PAGE_SIZE = 6;

type Row = RecruiterComparison["items"][number];

/** The comparison's rows: what each measure is called and how a recruiter's value shows. A target of 0 is "not set". */
const MEASURES: { label: string; value: (row: Row) => string }[] = [
  { label: "Submissions", value: (r) => formatCell("COUNT", r.submissions) },
  { label: "Interviews", value: (r) => formatCell("COUNT", r.interviews) },
  { label: "Selections", value: (r) => formatCell("COUNT", r.selections) },
  { label: "Joinings", value: (r) => formatCell("COUNT", r.joinings) },
  { label: "Success %", value: (r) => formatCell("PERCENT", r.successPercent) },
  {
    label: "Submissions target",
    value: (r) =>
      r.submissionsTarget > 0
        ? formatCell("COUNT", r.submissionsTarget)
        : "Not set",
  },
  {
    label: "Submissions vs target",
    value: (r) => formatCell("PERCENT", r.submissionsTargetPercent),
  },
  {
    label: "Joinings target",
    value: (r) =>
      r.joiningsTarget > 0 ? formatCell("COUNT", r.joiningsTarget) : "Not set",
  },
  {
    label: "Joinings vs target",
    value: (r) => formatCell("PERCENT", r.joiningsTargetPercent),
  },
];

/**
 * Recruiter comparison (T-772, F-074): two to five recruiters side by side for one month. The month lives in the URL and so do the chosen people (`people`, comma
 * separated ids), which the page reads once when it opens. The API offers only recruiters in the caller's scope and counts every number
 * as the Recruiter report does; the page prints what it returns.
 */
export function RecruiterComparisonTab() {
  const { searchParams, setParams } = useListParams();
  const thisMonth = currentMonthInIndia();
  const monthParam = searchParams.get("month") ?? "";
  const month = isMonth(monthParam) ? monthParam : thisMonth;
  // The chosen people are state seeded from the link and mirrored back to it: two quick ticks both count, where each reading
  // the address bar before the first `router.replace` landed would keep only the last.
  const [ids, setIdsState] = useState(() =>
    [
      ...new Set((searchParams.get("people") ?? "").split(",").filter(Boolean)),
    ].slice(0, RECRUITER_COMPARE_MAX),
  );
  // Names of the people ticked in this visit; a shared link has ids only, and the comparison itself then supplies the names.
  const [names, setNames] = useState<Record<string, string>>({});

  const { data, error, isPending, isFetching } = useRecruiterComparison(
    ids,
    month,
  );
  const enough = ids.length >= RECRUITER_COMPARE_MIN;

  const setIds = (next: string[]) => {
    setIdsState(next);
    setParams({ people: next.length ? next.join(",") : null });
  };
  const nameOf = (id: string) =>
    names[id] ?? data?.items.find((r) => r.id === id)?.name ?? "Recruiter";

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <MonthSwitch
        month={month}
        onChange={(value) =>
          setParams({ month: value === thisMonth ? null : value })
        }
      />
      <RecruiterPicker
        ids={ids}
        nameOf={nameOf}
        onToggle={(id, name) => {
          setNames((prev) => ({ ...prev, [id]: name }));
          setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
        }}
        onClear={() => setIds([])}
      />
      {!enough ? (
        <EmptyState
          icon={Users}
          title="Pick recruiters to compare"
          hint={`Choose ${RECRUITER_COMPARE_MIN} to ${RECRUITER_COMPARE_MAX} recruiters above to see their month side by side.`}
        />
      ) : error ? (
        <ErrorNote>{errorMessage(error)}</ErrorNote>
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">
                  Measure
                </TableHead>
                {data.items.map((row) => (
                  <TableHead
                    key={row.id}
                    className="min-w-32 text-right whitespace-normal"
                  >
                    <span className="block font-medium text-foreground">
                      {row.name}
                    </span>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {row.teamLead ?? "No team lead"}
                    </span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {MEASURES.map((measure) => (
                <TableRow key={measure.label}>
                  <TableCell className="font-medium whitespace-nowrap">
                    {measure.label}
                  </TableCell>
                  {data.items.map((row) => (
                    <TableCell
                      key={row.id}
                      className="text-right whitespace-nowrap tabular"
                    >
                      {measure.value(row)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Counts the whole month, with the same numbers as the Recruiter report
        for the same dates, so you see only the submissions on clients in your
        data. A target of 0 means none is set for the month.
      </p>
    </div>
  );
}

/** Search and tick up to five recruiters from the ones the caller may compare. */
function RecruiterPicker({
  ids,
  nameOf,
  onToggle,
  onClear,
}: {
  ids: string[];
  nameOf: (id: string) => string;
  onToggle: (id: string, name: string) => void;
  onClear: () => void;
}) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useComparableRecruiters({
    q: q || undefined,
    page,
    pageSize: PICKER_PAGE_SIZE,
  });
  useClampPage(data, setPage);
  const full = ids.length >= RECRUITER_COMPARE_MAX;

  return (
    <section
      aria-label="Choose recruiters"
      className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="tabular text-sm font-medium">
          {ids.length} of {RECRUITER_COMPARE_MAX} chosen
        </p>
        {ids.map((id) => (
          <Button
            key={id}
            variant="secondary"
            size="sm"
            onClick={() => onToggle(id, nameOf(id))}
            aria-label={`Remove ${nameOf(id)}`}
          >
            {nameOf(id)} <X />
          </Button>
        ))}
        {ids.length > 0 && (
          <Button variant="ghost" size="sm" onClick={onClear}>
            Clear
          </Button>
        )}
      </div>
      <SearchBox
        value={q}
        onSearch={(value) => {
          setQ(value);
          setPage(1);
        }}
        placeholder="Search recruiters by name"
        label="Search recruiters"
      />
      {error ? (
        <ErrorNote>{errorMessage(error)}</ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {q
            ? "No recruiter matches this search."
            : "There are no recruiters in your data yet."}
        </p>
      ) : (
        <ul className="grid gap-1">
          {data.items.map((person) => {
            const checked = ids.includes(person.id);
            const blocked = full && !checked;
            return (
              <li key={person.id}>
                <label
                  className={cn(
                    "flex items-center gap-3 rounded-md border px-3 py-2 text-sm",
                    blocked ? "opacity-60" : "cursor-pointer hover:bg-muted/50",
                    checked && "border-primary bg-primary/5",
                  )}
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={checked}
                    disabled={blocked}
                    onChange={() => onToggle(person.id, person.name)}
                    aria-label={`Compare ${person.name}`}
                  />
                  <span className="font-medium">{person.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {person.teamLead ?? "No team lead"}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {data && data.total > PICKER_PAGE_SIZE && (
        <Pager
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          onPage={setPage}
        />
      )}
      {full && (
        <p className="text-xs text-muted-foreground">
          You can compare up to {RECRUITER_COMPARE_MAX} recruiters. Remove one
          to choose another.
        </p>
      )}
    </section>
  );
}
