"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, clientTrackerExportFileName, findNavItem } from "@fa/shared";
import { ClipboardList, Download, Lock } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { FilterSelect, type FilterChoice } from "@/components/patterns/filter-select";
import { FiltersPopover, clearFilterParams } from "@/components/patterns/filters-popover";
import { LoadError } from "@/components/patterns/load-error";
import { pagedPicker, useSettledSearch } from "@/components/patterns/option-picker";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { SortHead } from "@/components/patterns/sort-head";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { requirementCode } from "@/lib/codes";
import { todayInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { useStageName } from "@/lib/pipeline-config";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { trackerColumns } from "./client-tracker-columns";
import {
  DEFAULT_TRACKER_SORT,
  TRACKER_EXPERIENCE_LABEL,
  TRACKER_FORM_LABEL,
  TRACKER_PANEL_KEYS,
  nextTrackerSort,
  parseTrackerSort,
  trackerFiltered,
  trackerFilters,
  trackerPanelCount,
  type TrackerSortKey,
} from "./client-tracker-filters";
import {
  useClientTracker,
  useExportClientTracker,
  useTrackerClientChoice,
  useTrackerClientOptions,
  useTrackerOwnerChoice,
  useTrackerOwnerOptions,
  useTrackerRequirementChoice,
  useTrackerRequirementOptions,
  useTrackerVendorChoice,
  useTrackerVendorOptions,
} from "./queries";

const TRACKER_SLUG = "requirements/client-tracker";

/** The "everything" choice of the panel's selects; the URL then has no key. */
const ALL = "all";

/** Columns that hold a time, kept on one line. */
const TIME_COLUMNS = new Set(["clientFormFilledAt", "createdAt", "interview"]);

/**
 * Requirements → Client tracker (T-2465, T-2492, Book1 REQUIREMENTS): every candidate aligned in the caller's scope with
 * whether and when their client form was filled, their stage, outcome and latest interview; choosing a client adds one column
 * per client field. Filters, order, search and page live in the URL (T-2503); the API applies the caller's scope (a Recruiter sees their own).
 */
export function ClientTrackerView() {
  const me = useCurrentUser();
  const item = findNavItem(TRACKER_SLUG, me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <Tracker title={item.title} purpose={item.purpose} />;
}

/** The page body, rendered only for roles that may open it, so a refused role never calls the API. */
function Tracker({ title, purpose }: { title: string; purpose: string }) {
  const { searchParams, page, setParams } = useListParams();
  const filters = trackerFilters(searchParams);
  const sort = parseTrackerSort(searchParams.get("sort"));

  // No client = every client in the caller's scope (T-2492).
  const { data, isPending, error, isFetching } = useClientTracker({ ...filters, sort, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const stageName = useStageName();

  const set = (key: string) => (value: string | undefined) => setParams({ [key]: value ?? null, page: null });
  /** A header click re-sorts on the server and returns to page 1; the default sort leaves the URL clean. */
  const onSort = (key: TrackerSortKey) => {
    const next = nextTrackerSort(sort, key);
    setParams({ sort: next === DEFAULT_TRACKER_SORT ? null : next, page: null });
  };
  const columns = data ? trackerColumns(data.fields, data.items, { clientChosen: filters.clientId !== undefined, stageName }) : [];
  const filtered = trackerFiltered(filters);
  // The API asks for both, as the report builder's export does (T-2512, D-22512).
  const canView = useCan("report_builder", "view");
  const canExport = useCan("report_builder", "export") && canView;
  const exportCsv = useExportClientTracker();
  /** The file is the API's: this page's filters and order, every matching row, recorded as an export. */
  const onExport = () =>
    exportCsv.mutate(
      { ...filters, sort },
      {
        onSuccess: (blob) => {
          saveBlob(blob, clientTrackerExportFileName(todayInIndia()));
          toast.success("The CSV was downloaded and the export recorded.");
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  const qualificationForm = useRef<HTMLFormElement>(null);

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          canExport && (
            <Button variant="outline" onClick={onExport} disabled={exportCsv.isPending || !data?.total}>
              <Download /> {exportCsv.isPending ? "Preparing…" : "Export CSV"}
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="w-full sm:w-56">
            <ClientFilter value={filters.clientId} onChange={(value) => setParams({ client: value ?? null, requirement: null, page: null })} />
          </div>
          <div className="w-full sm:w-56">
            <RequirementFilter clientId={filters.clientId} value={filters.requirementId} onChange={set("requirement")} />
          </div>
          <SearchBox
            value={filters.q ?? ""}
            onSearch={(value) => setParams({ q: value, page: null })}
            placeholder="Search name, phone, job, vendor or recruiter"
            label="Search the client tracker"
          />
          <FiltersPopover
            active={trackerPanelCount(filters)}
            onClearAll={() => setParams(clearFilterParams(TRACKER_PANEL_KEYS))}
            // The typed box saves when the panel closes, before it unmounts.
            onOpenChange={(isOpen) => !isOpen && qualificationForm.current?.requestSubmit()}
          >
            <QualificationFilter ref={qualificationForm} value={filters.qualification ?? ""} onChange={set("qualification")} />
            <ChoiceFilter label="Filter by experience" allLabel="Fresher and experienced" choices={TRACKER_EXPERIENCE_LABEL} value={filters.experience} onChange={set("experience")} />
            <OwnerFilter value={filters.ownerId} onChange={set("owner")} />
            <VendorFilter value={filters.vendorId} onChange={set("vendor")} />
            <ChoiceFilter label="Filter by client form" allLabel="Form filled or not" choices={TRACKER_FORM_LABEL} value={filters.form} onChange={set("form")} />
            <div className="sm:col-span-2">
              <DateRangeFilter
                label="Interview"
                fromLabel="Interview from"
                toLabel="Interview to"
                from={filters.interviewFrom ?? ""}
                to={filters.interviewTo ?? ""}
                onFrom={set("interviewFrom")}
                onTo={set("interviewTo")}
              />
            </div>
            <div className="sm:col-span-2">
              <DateRangeFilter
                label="Form filled"
                fromLabel="Form filled from"
                toLabel="Form filled to"
                from={filters.filledFrom ?? ""}
                to={filters.filledTo ?? ""}
                onFrom={set("filledFrom")}
                onTo={set("filledTo")}
              />
            </div>
            <div className="sm:col-span-2">
              <DateRangeFilter
                label="DOB"
                fromLabel="Date of birth from"
                toLabel="Date of birth to"
                from={filters.dobFrom ?? ""}
                to={filters.dobTo ?? ""}
                onFrom={set("dobFrom")}
                onTo={set("dobTo")}
              />
            </div>
          </FiltersPopover>
        </div>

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
            icon={ClipboardList}
            title={filtered ? "No candidates match these filters" : "No candidates aligned yet"}
            hint={filtered ? "Try another client, position, filter or search." : "Candidates show here once they are put forward for a client's jobs."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <div className="overflow-x-auto">
              <Table aria-busy={isFetching}>
                <TableHeader>
                  <TableRow>
                    {columns.map((c) =>
                      c.sortKey ? (
                        <SortHead key={c.key} label={c.label} column={c.sortKey} sort={sort} onSort={onSort} />
                      ) : (
                        <TableHead key={c.key} className="text-overline whitespace-nowrap uppercase">
                          {c.label}
                        </TableHead>
                      ),
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.map((row) => (
                    <TableRow key={row.id}>
                      {columns.map((c) => {
                        const text = c.cell(row);
                        return (
                          <TableCell key={c.key} className={TIME_COLUMNS.has(c.key) ? "tabular whitespace-nowrap" : undefined}>
                            {c.key === "clientForm" ? (
                              <StatusBadge tone={row.clientFormFilled ? "success" : "neutral"}>{text}</StatusBadge>
                            ) : (
                              (text ?? <span className="text-muted-foreground">—</span>)
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

type FilterProps = { value: string | undefined; onChange: (value: string | undefined) => void };

/** The id to look up on its own: the chosen one, once the pages are in and none of them has it (a link, or a search hides it). */
function missingFrom(options: FilterChoice[] | undefined, value: string | undefined): string | undefined {
  return options === undefined || options.some((o) => o.id === value) ? undefined : value;
}

/** The looked-up choice; one with no row in the tracker (a link from a job nobody is aligned to yet) says so. */
function chosenChoice(value: string | undefined, found: FilterChoice | null | undefined): FilterChoice | undefined {
  return found === null && value !== undefined ? { id: value, label: "No aligned candidates" } : (found ?? undefined);
}

/** Every client with a row in the caller's tracker, closed jobs included (T-2503). */
function ClientFilter({ value, onChange }: FilterProps) {
  const search = useSettledSearch();
  const { items, props: paging } = pagedPicker(useTrackerClientOptions(search.q));
  const options = items?.map((c) => ({ id: c.id, label: c.name }));
  const chosen = useTrackerClientChoice(missingFrom(options, value));
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="All clients"
      label="Filter by client"
      noun="client"
      className="w-full"
      options={options}
      hasMore={paging.hasMore}
      onLoadMore={paging.onLoadMore}
      isLoadingMore={paging.isLoadingMore}
      typed={search.typed}
      onType={search.setTyped}
      selected={chosenChoice(value, chosen.data && { id: chosen.data.id, label: chosen.data.name })}
      unavailable={chosen.isError}
    />
  );
}

/** Every job with a row in the caller's tracker, any status: the chosen client's, else every client's (T-2503). */
function RequirementFilter({ clientId, value, onChange }: FilterProps & { clientId: string | undefined }) {
  const search = useSettledSearch();
  const { items, props: paging } = pagedPicker(useTrackerRequirementOptions(clientId, search.q));
  const named = (r: { id: string; title: string; code: number }) => ({ id: r.id, label: `${r.title} (${requirementCode(r.code)})` });
  const options = items?.map(named);
  const chosen = useTrackerRequirementChoice(missingFrom(options, value));
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="All positions"
      label="Filter by position"
      noun="position"
      className="w-full"
      options={options}
      hasMore={paging.hasMore}
      onLoadMore={paging.onLoadMore}
      isLoadingMore={paging.isLoadingMore}
      typed={search.typed}
      onType={search.setTyped}
      selected={chosenChoice(value, chosen.data && named(chosen.data))}
      unavailable={chosen.isError}
    />
  );
}

/** Who aligned the candidate: everyone with a row in the caller's tracker (T-2503). */
function OwnerFilter({ value, onChange }: FilterProps) {
  const search = useSettledSearch();
  const { items, props: paging } = pagedPicker(useTrackerOwnerOptions(search.q));
  const options = items?.map((p) => ({ id: p.id, label: p.name }));
  const chosen = useTrackerOwnerChoice(missingFrom(options, value));
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="Aligned by anyone"
      label="Filter by aligned by"
      noun="person"
      className="w-full"
      options={options}
      hasMore={paging.hasMore}
      onLoadMore={paging.onLoadMore}
      isLoadingMore={paging.isLoadingMore}
      typed={search.typed}
      onType={search.setTyped}
      selected={chosenChoice(value, chosen.data && { id: chosen.data.id, label: chosen.data.name })}
      unavailable={chosen.isError}
    />
  );
}

/** Who sent the candidate: every vendor with a row in the caller's tracker (T-2512). */
function VendorFilter({ value, onChange }: FilterProps) {
  const search = useSettledSearch();
  const { items, props: paging } = pagedPicker(useTrackerVendorOptions(search.q));
  const options = items?.map((v) => ({ id: v.id, label: v.name }));
  const chosen = useTrackerVendorChoice(missingFrom(options, value));
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="Any vendor"
      label="Filter by vendor"
      noun="vendor"
      className="w-full"
      options={options}
      hasMore={paging.hasMore}
      onLoadMore={paging.onLoadMore}
      isLoadingMore={paging.isLoadingMore}
      typed={search.typed}
      onType={search.setTyped}
      selected={chosenChoice(value, chosen.data && { id: chosen.data.id, label: chosen.data.name })}
      unavailable={chosen.isError}
    />
  );
}

/** A panel select over a fixed list of choices. */
function ChoiceFilter({ label, allLabel, choices, value, onChange }: FilterProps & { label: string; allLabel: string; choices: Record<string, string> }) {
  return (
    <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? undefined : v)}>
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {Object.entries(choices).map(([id, text]) => (
          <SelectItem key={id} value={id}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Text in the candidate's qualification; Enter, leaving the box or closing the panel applies it. `key` empties it on Clear all. */
function QualificationFilter({ ref, value, onChange }: { ref: React.Ref<HTMLFormElement>; value: string; onChange: (value: string | undefined) => void }) {
  return (
    <form
      ref={ref}
      onSubmit={(event) => {
        event.preventDefault();
        const typed = String(new FormData(event.currentTarget).get("qualification") ?? "").trim();
        if (typed !== value) onChange(typed || undefined);
      }}
    >
      <Input
        key={value}
        name="qualification"
        defaultValue={value}
        placeholder="Qualification"
        aria-label="Filter by qualification"
        maxLength={100}
        onBlur={(event) => event.currentTarget.form?.requestSubmit()}
      />
    </form>
  );
}
