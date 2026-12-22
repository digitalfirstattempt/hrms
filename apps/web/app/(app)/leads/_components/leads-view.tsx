"use client";

import { DEFAULT_PAGE_SIZE, LEAD_SOURCE_LABEL, LEAD_SOURCES, LEAD_STATUS_LABEL, LEAD_STATUSES, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Briefcase, Lock, Magnet, Plus, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { ShowingChip } from "@/components/patterns/showing-chip";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";
import { readListRange, useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { STICKY_ACTION } from "@/lib/sticky-action";
import { cn } from "@/lib/utils";
import { AssignLeadSheet } from "./assign-lead-sheet";
import { LeadDetailSheet } from "./lead-detail-sheet";
import { LeadFormSheet } from "./lead-form-sheet";
import { LeadImportSheet } from "./lead-import-sheet";
import { LeadStatusBadge } from "./lead-status-badge";
import { useLeads, type Lead } from "./queries";

const ALL = "all";

/**
 * Leads and sourcing inbox (T-306): people sourced from portals, referrals and walk-ins, waiting to
 * be screened and converted into candidates. Search, source, status and page live in the URL, and
 * the days a Sourcing channels row was counted on (`?from=&to=`, T-2508), shown as a chip with Clear. The
 * API limits rows to the caller's reporting line (D-031).
 */
export function LeadsView() {
  const me = useCurrentUser();
  const item = findNavItem("leads", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <LeadList title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function LeadList({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const canCreate = useCan("leads", "create");
  const canAssign = useCan("leads", "assign");
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const source = LEAD_SOURCES.find((s) => s === searchParams.get("source"));
  const status = LEAD_STATUSES.find((s) => s === searchParams.get("status"));

  const range = readListRange(searchParams);

  // `"new"` = the add form; a lead = its edit form.
  const [editing, setEditing] = useState<Lead | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [assigning, setAssigning] = useState<readonly Lead[] | null>(null);
  /** The ticked leads (T-051), kept across pages and filters so a search can add to them; cleared by "Clear" or once assigned. */
  const [selected, setSelected] = useState<Record<string, Lead>>({});
  const selectedLeads = Object.values(selected);

  const { data, isPending, error, isFetching } = useLeads({ q: q || undefined, source, status, createdFrom: range?.from, createdTo: range?.to, page, pageSize: DEFAULT_PAGE_SIZE });

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const toggle = (lead: Lead) =>
    setSelected((current) => {
      const next = { ...current };
      if (next[lead.id]) delete next[lead.id];
      else next[lead.id] = lead;
      return next;
    });
  /** Ticks every lead on this page, or unticks them all when they already are. */
  const togglePage = (leads: readonly Lead[]) =>
    setSelected((current) => {
      const next = { ...current };
      const all = leads.every((lead) => next[lead.id]);
      for (const lead of leads) {
        if (all) delete next[lead.id];
        else next[lead.id] = lead;
      }
      return next;
    });
  const unselect = (leads: readonly Lead[]) =>
    setSelected((current) => {
      const next = { ...current };
      for (const lead of leads) delete next[lead.id];
      return next;
    });

  const filtered = Boolean(q || source || status || range);
  const addButton = canCreate && (
    <Button onClick={() => setEditing("new")}>
      <Plus /> Add lead
    </Button>
  );

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          <>
            {canCreate && (
              <Button variant="outline" onClick={() => setImporting(true)}>
                <Upload /> Import CSV
              </Button>
            )}
            {addButton}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name, skill, place or phone" label="Search leads" />
          <Select value={source ?? ALL} onValueChange={(v) => setParams({ source: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by source">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All sources</SelectItem>
              {LEAD_SOURCES.map((s) => (
                <SelectItem key={s} value={s}>
                  {LEAD_SOURCE_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {LEAD_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {LEAD_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canAssign && selectedLeads.length > 0 && (
            <div className="flex items-center gap-2 sm:ml-auto">
              <span className="text-sm font-medium text-primary" aria-live="polite">
                {selectedLeads.length} selected
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSelected({})}>
                Clear
              </Button>
              <Button type="button" size="sm" className="ml-auto sm:ml-0" onClick={() => setAssigning(selectedLeads)}>
                <Briefcase /> Assign to requirement
              </Button>
            </div>
          )}
        </div>

        {range && (
          <ShowingChip label={`Added ${formatBusinessDate(range.from)} to ${formatBusinessDate(range.to)}`} onClear={() => setParams({ from: null, to: null, page: null })} />
        )}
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
            icon={Magnet}
            title={filtered ? "No leads match these filters" : "No leads yet"}
            hint={filtered ? "Try another source, status or search." : canCreate ? "Add people you sourced from job portals, referrals or walk-ins, then convert them into candidates." : "Leads show here once someone in your team adds them."}
            action={filtered ? undefined : addButton}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow className="group">
                  {canAssign && (
                    <TableHead className="w-0">
                      <SelectAll leads={data.items} selected={selected} onToggle={() => togglePage(data.items)} />
                    </TableHead>
                  )}
                  <TableHead className="text-overline uppercase">Lead</TableHead>
                  <TableHead className="text-overline uppercase">Source</TableHead>
                  <TableHead className="text-overline uppercase">Skills</TableHead>
                  <TableHead className="text-overline text-right uppercase">Experience</TableHead>
                  <TableHead className="text-overline uppercase">Location</TableHead>
                  <TableHead className="text-overline uppercase">Added</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  {canAssign && (
                    <TableHead className={cn("w-0", STICKY_ACTION)}>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((lead) => (
                  <TableRow key={lead.id} data-state={selected[lead.id] ? "selected" : undefined} className="group">
                    {canAssign && (
                      <TableCell>
                        <input
                          type="checkbox"
                          className="block size-4 accent-primary"
                          checked={Boolean(selected[lead.id])}
                          onChange={() => toggle(lead)}
                          aria-label={`Select ${lead.name}`}
                        />
                      </TableCell>
                    )}
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setOpenId(lead.id)}
                        className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="block font-medium hover:underline">{lead.name}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{lead.phone}</span>
                      </button>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{LEAD_SOURCE_LABEL[lead.source]}</TableCell>
                    <TableCell className="max-w-56 truncate">{lead.skills ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="tabular text-right whitespace-nowrap">
                      {formatExperience(lead.experienceMonths) ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell>{lead.location ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span className="block">{formatBusinessDate(kolkataDay(lead.createdAt))}</span>
                      <span className="block text-xs text-muted-foreground">{lead.owner.id === me.id ? "By you" : `By ${lead.owner.name}`}</span>
                    </TableCell>
                    <TableCell>
                      <LeadStatusBadge lead={lead} />
                    </TableCell>
                    {canAssign && (
                      <TableCell className={cn("text-right", STICKY_ACTION)}>
                        <Button type="button" variant="outline" size="sm" aria-label={`Assign ${lead.name} to a requirement`} onClick={() => setAssigning([lead])}>
                          <Briefcase /> Assign
                        </Button>
                      </TableCell>
                    )}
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
      <LeadFormSheet
        lead={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(isOpen) => !isOpen && setEditing(null)}
        onSaved={(saved) => {
          // After an add or an edit, show the lead, where it can be converted.
          setOpenId(saved.id);
          setEditing(null);
        }}
      />
      <LeadImportSheet open={importing} onOpenChange={setImporting} />
      <AssignLeadSheet leads={assigning} onOpenChange={(isOpen) => !isOpen && setAssigning(null)} onAssigned={unselect} />
      <LeadDetailSheet
        leadId={openId}
        onOpenChange={(isOpen) => !isOpen && setOpenId(null)}
        onEdit={(lead) => {
          setOpenId(null);
          setEditing(lead);
        }}
        onAssign={(lead) => {
          setOpenId(null);
          setAssigning([lead]);
        }}
      />
    </>
  );
}

/** The header checkbox: ticks or unticks every lead on this page; shows a dash when only some are ticked. */
function SelectAll({ leads, selected, onToggle }: { leads: readonly Lead[]; selected: Record<string, Lead>; onToggle: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const ticked = leads.filter((lead) => selected[lead.id]).length;
  const some = ticked > 0 && ticked < leads.length;
  // `indeterminate` is a DOM property only; React has no attribute for it.
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some;
  }, [some]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="block size-4 accent-primary"
      checked={ticked > 0 && ticked === leads.length}
      onChange={onToggle}
      aria-label="Select all leads on this page"
    />
  );
}
