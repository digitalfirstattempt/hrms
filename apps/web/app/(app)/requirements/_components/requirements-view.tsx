"use client";

import {
  DEFAULT_PAGE_SIZE,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_PRIORITY_LABEL,
  REQUIREMENT_STATUS_LABEL,
  REQUIREMENT_STATUSES,
  ROLE_LABEL,
  canAccess,
  canSeeRequirementFee,
  findNavItem,
} from "@fa/shared";
import { ClipboardList, Lock, Plus, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirementCode } from "@/lib/codes";
import { ageInDays, formatAge } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { assignableFor, canAssignRequirements, canWriteRequirements } from "./format";
import { useClientOptions, useRecruitingStaff, useRequirements, type Requirement } from "./queries";
import { RequirementDetailSheet } from "./requirement-detail-sheet";
import { RequirementFormSheet } from "./requirement-form-sheet";
import { RequirementPriorityBadge } from "./requirement-priority-badge";
import { RequirementStatusBadge } from "./requirement-status-badge";

const ALL = "all";

/** Assignee names shown in a row before "+N more". */
const SHOWN_ASSIGNEES = 2;

/**
 * Requirements: list, add, edit, archive and who works on them. Search, client, status, priority,
 * assignee and page live in the URL. The API limits rows and columns per role (D-015, D-022).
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
  const canWrite = canWriteRequirements(me.role);
  const canAssign = canAssignRequirements(me.role);
  const seesFee = canSeeRequirementFee(me.role);
  // Recruiters can't read clients (`GET /clients` is 403 for them), so they get no client filter.
  const clientsItem = findNavItem("clients");
  const canFilterClient = clientsItem !== undefined && canAccess(me.role, clientsItem);

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const clientId = canFilterClient ? (searchParams.get("client") ?? undefined) : undefined;
  const status = REQUIREMENT_STATUSES.find((s) => s === searchParams.get("status"));
  const priority = REQUIREMENT_PRIORITIES.find((p) => p === searchParams.get("priority"));
  const assigneeId = canAssign ? (searchParams.get("assignee") ?? undefined) : undefined;
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  // `"new"` = the add form; a requirement = its edit form.
  const [editing, setEditing] = useState<Requirement | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const clients = useClientOptions(canFilterClient);
  const { staff } = useRecruitingStaff(canAssign);
  const assignees = staff ? assignableFor(me, staff) : [];
  const { data, isPending, error, isFetching } = useRequirements({
    q: q || undefined,
    clientId,
    status,
    priority,
    assigneeId,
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

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
  };

  const filtered = Boolean(q || clientId || status || priority || assigneeId);
  const addButton = canWrite && (
    <Button onClick={() => setEditing("new")}>
      <Plus /> Add requirement
    </Button>
  );

  return (
    <>
      <PageHeader title={title} description={purpose} actions={addButton} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input key={q} name="q" defaultValue={q} placeholder="Search title, client or location" aria-label="Search requirements" className="pl-8" />
          </form>
          {canFilterClient && (
            <Select value={clientId ?? ALL} onValueChange={(v) => setParams({ client: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Filter by client">
                <SelectValue placeholder="All clients" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All clients</SelectItem>
                {clients.data?.items.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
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
          <Select value={priority ?? ALL} onValueChange={(v) => setParams({ priority: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-36" aria-label="Filter by priority">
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
          {canAssign && (
            <Select value={assigneeId ?? ALL} onValueChange={(v) => setParams({ assignee: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter by assignee">
                <SelectValue placeholder="Anyone assigned" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Anyone assigned</SelectItem>
                {assignees.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.id === me.id ? `${p.name} (you)` : p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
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
                ? "Try another client, status, priority or search."
                : canWrite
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
                  <TableHead className="text-overline uppercase">Assigned</TableHead>
                  <TableHead className="text-overline uppercase">Priority</TableHead>
                  <TableHead className="text-overline text-right uppercase">Age</TableHead>
                  {seesFee && <TableHead className="text-overline text-right uppercase">Fee</TableHead>}
                  <TableHead className="text-overline uppercase">Status</TableHead>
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
                    {seesFee && (
                      <TableCell className="text-right whitespace-nowrap">
                        {req.feePaise == null ? (
                          <span className="text-muted-foreground">Client&apos;s fee</span>
                        ) : (
                          <span className="tabular font-medium">{formatPaise(req.feePaise)}</span>
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      <RequirementStatusBadge status={req.status} />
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
      {canWrite && (
        <RequirementFormSheet
          requirement={editing === "new" ? null : editing}
          open={editing !== null}
          onOpenChange={(isOpen) => !isOpen && setEditing(null)}
          onSaved={(saved) => {
            // After an edit, go back to the requirement it came from; after an add, open it to assign people.
            setOpenId(saved.id);
            setEditing(null);
          }}
        />
      )}
      <RequirementDetailSheet
        requirementId={openId}
        onOpenChange={(isOpen) => !isOpen && setOpenId(null)}
        onEdit={(req) => {
          setOpenId(null);
          setEditing(req);
        }}
      />
    </>
  );
}
