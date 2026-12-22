"use client";

import {
  BUILDER_CUSTOM_ENTITY,
  BUILDER_DATASETS,
  BUILDER_DATASET_LABEL,
  BUILDER_DATASET_PURPOSE,
  BUILDER_DATE_LABEL,
  BUILDER_EXPORT_FORMATS,
  BUILDER_EXPORT_LABEL,
  BUILDER_EXPORT_MAX_ROWS,
  BUILDER_FILTER,
  BUILDER_PDF_MAX_COLUMNS,
  BUILDER_SEARCH_HINT,
  DEFAULT_PAGE_SIZE,
  STAGES,
  builderColumnsFor,
  customBuilderColumn,
  matchPeriod,
  periodRange,
  type BuilderDataset,
  type BuilderExportFormat,
} from "@fa/shared";
import { BarChart3, Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { useCustomFields } from "@/lib/custom-field-list";
import { todayInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { builderFileName, formatCell, isNumeric } from "./format";
import { useBuilder, useBuilderDownload } from "./queries";
import { SavedBuilderReports } from "./saved-builder-reports";
import { ScheduleFormSheet } from "./schedule-form-sheet";

const ALL = "all";

/**
 * Custom report builder (T-797, F-073): the Custom report tab on Reports, for the Owner and Managers. Pick a dataset, tick
 * the columns, add a search, a stage or standing and a date range, see the rows (paged by the API) and download every
 * matching row as Excel or PDF. The dataset, columns and filters live in the URL, so a report is shareable. The API offers
 * only the columns the role may read, applies the caller's data scope and counts the rows; the file holds exactly the
 * preview's total.
 */
export function ReportBuilder() {
  const stageLabel = useStageName();
  const me = useCurrentUser();
  const { searchParams, page, setParams } = useListParams();
  const [scheduling, setScheduling] = useState<string | null>(null);

  const dataset = BUILDER_DATASETS.find((d) => d === searchParams.get("dataset")) ?? BUILDER_DATASETS[0];
  // Candidates, jobs, clients and vendors also offer one column per live custom field, as the API does (T-986, D-22407).
  const entity = BUILDER_CUSTOM_ENTITY[dataset];
  const customFields = useCustomFields(entity ?? "CANDIDATE", entity !== undefined);
  const offered = [...builderColumnsFor(me.role, dataset), ...(entity ? (customFields.data?.items ?? []).map(customBuilderColumn) : [])];
  const asked = new Set((searchParams.get("cols") ?? "").split(","));
  const picked = offered.filter((c) => asked.has(c.key));
  // Nothing (valid) in the URL means the dataset's starting columns.
  const chosen = picked.length > 0 ? picked : offered.filter((c) => c.preset);
  const chosenKeys = chosen.map((c) => c.key);

  const q = searchParams.get("q") ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const filter = BUILDER_FILTER[dataset];
  /** A stage filter shows the agency's stage names; other filters keep their own labels. */
  const filterName = (value: string) => {
    const stage = STAGES.find((s) => s === value);
    return filter?.noun === "stage" && stage ? stageLabel(stage) : (filter?.label[value] ?? value);
  };
  const filterValue = filter?.values.find((v) => v === searchParams.get("filter"));

  const { data, isPending, isPlaceholderData, error, isFetching } = useBuilder(dataset, {
    columns: chosenKeys,
    q: q || undefined,
    from: from || undefined,
    to: to || undefined,
    filter: filterValue,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const download = useBuilderDownload();
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const toggle = (key: string) => {
    // Flip the one key, keeping the dataset's own column order.
    const next = offered.filter((c) => chosenKeys.includes(c.key) !== (c.key === key)).map((c) => c.key);
    if (next.length === 0) return;
    setParams({ cols: next.join(","), page: null });
  };

  const onDownload = (format: BuilderExportFormat) => {
    if (!data || isPlaceholderData || download.isPending) return;
    download.mutate(
      { dataset, params: { columns: chosenKeys, q: q || undefined, from: data.from, to: data.to, filter: filterValue, format } },
      {
        onSuccess: (blob) => saveBlob(blob, builderFileName(data.title, data.from, data.to, format)),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  const tooMany = data !== undefined && data.total > BUILDER_EXPORT_MAX_ROWS;
  const tooWide = chosenKeys.length > BUILDER_PDF_MAX_COLUMNS;
  const filtered = Boolean(q || filterValue);
  const busy = !data || isPlaceholderData || download.isPending;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <p className="text-sm text-muted-foreground">Build your own report: choose what to list, narrow it down, then download it as Excel or PDF. Save it to open it again later or to email it as a CSV on a schedule.</p>

      <SavedBuilderReports
        current={{ dataset, columns: chosenKeys, q: q || undefined, filter: filterValue, period: matchPeriod(from || data?.from || "", to || data?.to || "", todayInIndia()) }}
        onOpen={(report) => {
          const dates = report.period ? periodRange(report.period, todayInIndia()) : null;
          setParams({
            dataset: report.dataset === BUILDER_DATASETS[0] ? null : report.dataset,
            cols: report.columns.join(","),
            q: report.q,
            filter: report.filter,
            from: dates?.from ?? null,
            to: dates?.to ?? null,
            page: null,
          });
        }}
        onSchedule={setScheduling}
      />
      <ScheduleFormSheet open={scheduling !== null} onOpenChange={(o) => !o && setScheduling(null)} builderReportId={scheduling ?? undefined} />

      <section aria-label="Report setup" className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-xl border bg-card p-4">
        <div className="grid gap-1.5 sm:max-w-xs">
          <label htmlFor="builder-dataset" className="text-sm font-medium">
            What to report on
          </label>
          <Select value={dataset} onValueChange={(v) => setParams({ dataset: v === BUILDER_DATASETS[0] ? null : v, cols: null, q: null, filter: null, page: null })}>
            <SelectTrigger id="builder-dataset" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BUILDER_DATASETS.map((d) => (
                <SelectItem key={d} value={d}>
                  {BUILDER_DATASET_LABEL[d]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">{BUILDER_DATASET_PURPOSE[dataset]}</p>
        </div>

        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">Columns</legend>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {offered.map((column) => {
              const checked = chosenKeys.includes(column.key);
              const last = checked && chosenKeys.length === 1;
              return (
                <li key={column.key}>
                  <label className={cn("flex items-center gap-3 rounded-md border px-3 py-2 text-sm", last ? "opacity-60" : "cursor-pointer hover:bg-muted/50", checked && "border-primary bg-primary/5")}>
                    <input type="checkbox" className="size-4 accent-primary" checked={checked} disabled={last} onChange={() => toggle(column.key)} />
                    <span>{column.label}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">Keep at least one. The report lists them in this order.</p>
        </fieldset>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchBox key={dataset} value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder={BUILDER_SEARCH_HINT[dataset]} label="Search report" />
          {filter && (
            <Select value={filterValue ?? ALL} onValueChange={(v) => setParams({ filter: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-44" aria-label={`Filter by ${filter.noun}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{filter.noun === "stage" ? "All stages" : "All standings"}</SelectItem>
                {filter.values.map((v) => (
                  <SelectItem key={v} value={v}>
                    {filterName(v)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <DateRangeFilter
            label={BUILDER_DATE_LABEL[dataset]}
            fromLabel="From date"
            toLabel="To date"
            from={from || data?.from || ""}
            to={to || data?.to || ""}
            onFrom={(value) => setParams({ from: value, page: null })}
            onTo={(value) => setParams({ to: value, page: null })}
          />
        </div>
      </section>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="tabular text-sm font-medium" aria-live="polite">
          {data ? `${data.total} ${data.total === 1 ? "row" : "rows"}` : "Counting rows…"}
        </p>
        <div className="flex flex-wrap gap-2">
          {BUILDER_EXPORT_FORMATS.map((format) => (
            <Button key={format} variant="outline" onClick={() => onDownload(format)} disabled={busy || data.total === 0 || tooMany || (format === "PDF" && tooWide)}>
              <Download /> {download.isPending && download.variables?.params.format === format ? "Preparing…" : `Download ${BUILDER_EXPORT_LABEL[format]}`}
            </Button>
          ))}
        </div>
      </div>

      {error ? (
        <ErrorNote>{errorMessage(error)}</ErrorNote>
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title={filtered ? "Nothing matches these filters" : "Nothing to report yet"}
          hint={filtered ? `Try another search${filter ? ` or ${filter.noun}` : ""}, or wider dates.` : "Rows appear here once your data has some for these dates."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                {data.columns.map((column) => (
                  <TableHead key={column.key} className={cn("text-overline uppercase", isNumeric(column.format) && "text-right")}>
                    {column.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.id}>
                  {data.columns.map((column, i) => (
                    <TableCell
                      key={column.key}
                      className={cn(i === 0 ? "min-w-40 font-medium whitespace-normal" : "whitespace-nowrap", column.format === "CODE" && "font-mono text-xs", isNumeric(column.format) && "text-right tabular")}
                    >
                      {formatCell(column.format, row.cells[i])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}

      <div className="grid gap-1 text-xs text-muted-foreground">
        <p>You see only the rows in your data, and only the columns your role may read. The date range filters on the {BUILDER_DATE_LABEL[dataset].toLowerCase()} (India time).</p>
        <p className={cn((tooMany || (tooWide && !tooMany)) && "text-danger")}>
          {tooMany
            ? `This report has ${data.total} rows. A download holds at most ${BUILDER_EXPORT_MAX_ROWS}: narrow the dates or filters.`
            : tooWide
              ? `A PDF holds at most ${BUILDER_PDF_MAX_COLUMNS} columns. Untick some, or download Excel.`
              : `A download holds every matching row, up to ${BUILDER_EXPORT_MAX_ROWS}, so its row count equals the total above.`}
        </p>
      </div>
    </div>
  );
}
