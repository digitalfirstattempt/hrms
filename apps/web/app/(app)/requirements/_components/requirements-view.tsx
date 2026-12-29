"use client";

import {
  DEFAULT_PAGE_SIZE,
  OWN_CANDIDATES_LABEL,
  POSITION_OUTCOMES,
  REQUIREMENT_APPROVAL_LABEL,
  REQUIREMENT_APPROVAL_STATUSES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_PRIORITY_LABEL,
  REQUIREMENT_STATUS_LABEL,
  REQUIREMENT_STATUSES,
  ROLE_LABEL,
  canAccess,
  canSeeRequirementFee,
  canSeeRequirementTerms,
  countsOwnCandidates,
  findNavItem,
} from "@fa/shared";
import { ClipboardList, Lock, Plus } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { useRouter } from "next/navigation";
import { CustomValueFilter, customFilterQuery } from "@/components/patterns/custom-value-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { FiltersPopover, clearFilterParams } from "@/components/patterns/filters-popover";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { SearchBox } from "@/components/patterns/search-box";
import { buttonVariants } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirementCode } from "@/lib/codes";
import { useCustomFields } from "@/lib/custom-field-list";
import { ageInDays, formatAge } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useCreatePageFromUrl } from "@/lib/quick-action";
import { useClampPage } from "@/lib/pagination";
import { salaryRangeText } from "@/lib/salary";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { AssigneeFilter } from "./assignee-filter";
import { ClientFilter } from "./client-filter";
import { canAssignRequirements, positionCountsLabel } from "./format";
import { PositionCountLink } from "./position-count-link";
import { REQUIREMENT_PANEL_KEYS, requirementPanelCount } from "./list-filters";
import { useRequirements } from "./queries";
import { RequirementPaymentDays } from "./requirement-payment-days";
import { RequirementFeeLine } from "./requirement-facts";
import { RequirementDetailSheet } from "./requirement-detail-sheet";
import { requirementEditHref, requirementNewHref } from "./requirement-wizard";
import { RequirementApprovalBadge } from "./requirement-approval-badge";
import { RequirementPriorityBadge } from "./requirement-priority-badge";
import { replacementDaysText } from "./requirement-replacement-days";
import { RequirementStatusBadge } from "./requirement-status-badge";
import { VacancyInventory } from "./vacancy-inventory";

const ALL = "all";

/** Assignee names shown in a row before "+N more". */
const SHOWN_ASSIGNEES = 2;

/**
 * Requirements: list, add, edit, archive and who works on them. Search, client, status, priority,
 * assignee, one custom field and page live in the URL. The API limits rows and columns per role (D-015, D-022).
 */
export function RequirementsView() {
  const me = useCurrentUser();
  const item = findNavItem("requirements", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <RequirementList title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function RequirementList({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const canCreate = useCan("requirements", "create");
  const canAssign = canAssignRequirements(me.role);
  const seesFee = canSeeRequirementFee(me.role);
  // Payment days and replacement days (T-2491): the roles the API sends the terms to (T-2477, D-22475 line 8).
  const seesTerms = canSeeRequirementTerms(me.role);
  // Recruiters can't read clients (`GET /clients` is 403 for them), so they get no client filter.
  const clientsItem = findNavItem("clients");
  const canFilterClient = clientsItem !== undefined && canAccess(me.role, clientsItem);

  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const clientId = canFilterClient ? (searchParams.get("client") ?? undefined) : undefined;
  const status = REQUIREMENT_STATUSES.find((s) => s === searchParams.get("status"));
  const priority = REQUIREMENT_PRIORITIES.find((p) => p === searchParams.get("priority"));
  const approval = REQUIREMENT_APPROVAL_STATUSES.find((a) => a === searchParams.get("approval"));
  const assigneeId = canAssign ? (searchParams.get("assignee") ?? undefined) : undefined;

  // The live job fields the caller may see (T-2426, D-22407), to filter the list by one of them.
  const customFields = useCustomFields("REQUIREMENT").data?.items ?? [];
  const custom = customFilterQuery(customFields, searchParams);

  // Add and edit are full pages (T-2386, D-22386); the detail sheet's requirement is `?open=<id>`, so a save there
  // comes back to the list with it open.
  const router = useRouter();
  const openId = searchParams.get("open");
  const setOpenId = (id: string | null) => setParams({ open: id });

  useCreatePageFromUrl(canCreate, requirementNewHref);

  const { data, isPending, error, isFetching } = useRequirements({
    q: q || undefined,
    clientId,
    status,
    priority,
    approval,
    assigneeId,
    ...custom,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const filtered = Boolean(q || clientId || status || priority || approval || assigneeId || custom.customField);
  const addButton = canCreate && (
    <Link href={requirementNewHref} className={buttonVariants()}>
      <Plus /> Add requirement
    </Link>
  );

  return (
    <>
      <PageHeader title={title} description={purpose} actions={addButton} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <VacancyInventory />
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search title, client or location" label="Search requirements" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-36" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {REQUIREMENT_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {REQUIREMENT_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FiltersPopover active={requirementPanelCount({ clientId, approval, priority, assigneeId, customField: custom.customField })} onClearAll={() => setParams(clearFilterParams(REQUIREMENT_PANEL_KEYS))}>
            {canFilterClient && <ClientFilter value={clientId} onChange={(v) => setParams({ client: v ?? null, page: null })} />}
            <Select value={approval ?? ALL} onValueChange={(v) => setParams({ approval: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by approval">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All approvals</SelectItem>
                {REQUIREMENT_APPROVAL_STATUSES.map((a) => (
                  <SelectItem key={a} value={a}>
                    {REQUIREMENT_APPROVAL_LABEL[a]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={priority ?? ALL} onValueChange={(v) => setParams({ priority: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by priority">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All priorities</SelectItem>
                {REQUIREMENT_PRIORITIES.map((p) => (
                  <SelectItem key={p} value={p}>
                    {REQUIREMENT_PRIORITY_LABEL[p]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {canAssign && <AssigneeFilter value={assigneeId} onChange={(v) => setParams({ assignee: v ?? null, page: null })} />}
            <CustomValueFilter fields={customFields} params={searchParams} setParams={setParams} />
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
            title={filtered ? "No requirements match these filters" : "No requirements yet"}
            hint={
              filtered
                ? "Try another client, status, approval, priority or search."
                : canCreate
                  ? "Add a requirement for a client, then assign team leads and recruiters to it."
                  : "Requirements show here once you are assigned to one."
            }
            action={filtered ? undefined : addButton}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Requirement</TableHead>
                  <TableHead className="text-overline uppercase">Client</TableHead>
                  <TableHead className="text-overline text-right uppercase">Openings</TableHead>
                  <TableHead className="text-overline text-right uppercase whitespace-nowrap" title="Aligned / selected / rejected / joined">
                    {countsOwnCandidates(me.role) && <span className="block">{OWN_CANDIDATES_LABEL}</span>}
                    Aligned / Sel / Rej / Joined
                  </TableHead>
                  <TableHead className="text-overline uppercase">Assigned</TableHead>
                  <TableHead className="text-overline uppercase">Priority</TableHead>
                  <TableHead className="text-overline text-right uppercase">Age</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Salary</TableHead>
                  {seesFee && <TableHead className="text-overline text-right uppercase">Fee</TableHead>}
                  {seesTerms && <TableHead className="hidden text-overline uppercase whitespace-nowrap lg:table-cell">Payment days</TableHead>}
                  {seesTerms && <TableHead className="hidden text-overline uppercase whitespace-nowrap lg:table-cell">Replacement days</TableHead>}
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="text-overline uppercase">Approval</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((req) => (
                  <TableRow key={req.id}>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setOpenId(req.id)}
                        className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="block font-medium hover:underline">{req.title}</span>
                        <span className="block text-xs text-muted-foreground">
                          <span className="font-mono">{requirementCode(req.code)}</span>
                          {req.location && ` · ${req.location}`}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell>{req.client.name}</TableCell>
                    <TableCell className="tabular text-right">{req.openings}</TableCell>
                    <TableCell className="tabular text-right whitespace-nowrap">
                      {req.counts ? (
                        // Each count opens the candidates behind it (T-2493, D-22493); a zero stays plain text.
                        <span title={positionCountsLabel(req.counts)}>
                          {POSITION_OUTCOMES.map((outcome, i) => (
                            <Fragment key={outcome}>
                              {i > 0 && " / "}
                              <PositionCountLink requirementId={req.id} outcome={outcome} count={req.counts?.[outcome] ?? 0} />
                            </Fragment>
                          ))}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {req.assignments.length === 0 ? (
                        <span className="text-muted-foreground">No one yet</span>
                      ) : (
                        <span>
                          {req.assignments
                            .slice(0, SHOWN_ASSIGNEES)
                            .map((a) => (a.user.id === me.id ? `${a.user.name} (you)` : a.user.name))
                            .join(", ")}
                          {req.assignments.length > SHOWN_ASSIGNEES && (
                            <span className="text-muted-foreground"> +{req.assignments.length - SHOWN_ASSIGNEES} more</span>
                          )}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <RequirementPriorityBadge priority={req.priority} />
                    </TableCell>
                    <TableCell className="tabular text-right whitespace-nowrap">{formatAge(ageInDays(req.createdAt))}</TableCell>
                    <TableCell className="hidden whitespace-normal lg:table-cell">{salaryRangeText(req) ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    {seesFee && (
                      <TableCell className="max-w-44 min-w-32 text-right whitespace-normal">
                        <RequirementFeeLine requirement={req} />
                      </TableCell>
                    )}
                    {seesTerms && (
                      <TableCell className="hidden tabular whitespace-nowrap lg:table-cell">
                        <RequirementPaymentDays requirement={req} />
                      </TableCell>
                    )}
                    {seesTerms && (
                      <TableCell className="hidden tabular whitespace-nowrap lg:table-cell">
                        {req.replacementDays != null ? replacementDaysText(req.replacementDays) : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                    )}
                    <TableCell>
                      <RequirementStatusBadge status={req.status} />
                    </TableCell>
                    <TableCell>
                      <RequirementApprovalBadge status={req.approvalStatus} />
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
      <RequirementDetailSheet
        requirementId={openId}
        onOpenChange={(isOpen) => !isOpen && setOpenId(null)}
        onEdit={(req) => router.push(requirementEditHref(req.id))}
      />
    </>
  );
}
