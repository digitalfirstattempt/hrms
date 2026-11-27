"use client";

import { CLIENT_APPROVAL_STATUS_LABEL, CLIENT_APPROVAL_STATUSES, CLIENT_FEE_MODEL_LABEL, CLIENT_FEE_REVISION_FILTERS, CLIENT_SERVICE_TYPE_LABEL, CLIENT_SERVICE_TYPES, CLIENT_STATUS_LABEL, CLIENT_STATUSES, DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, canDecideFeeRevision, findNavItem, isOwner } from "@fa/shared";
import { Building2, Lock, Plus } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { FiltersPopover, clearFilterParams } from "@/components/patterns/filters-popover";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { useListParams } from "@/lib/list-params";
import { clientCode } from "@/lib/codes";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { ClientApprovalBadge } from "./client-approval-badge";
import { ClientsViewSwitch } from "./clients-view-switch";
import { ClientDetailSheet } from "./client-detail-sheet";
import { ClientFormSheet } from "./client-form-sheet";
import { ClientStatusBadge } from "./client-status-badge";
import { ContractChip } from "./contract-chip";
import { OpenEscalations } from "./open-escalations";
import { useCan } from "@/lib/permissions";
import { canSeeEscalations, clientCities } from "./format";
import { CLIENT_PANEL_KEYS, clientPanelCount } from "./list-filters";
import { useClients, useManagerOptions, type Client } from "./queries";

const ALL = "all";

/**
 * Clients: list, add, edit, archive and their contacts. Search, status, manager (Owner only) and
 * page live in the URL. TL and Accounts read only; the API enforces roles and scope (D-016).
 */
export function ClientsView() {
  const me = useCurrentUser();
  const item = findNavItem("clients", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <ClientList title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function ClientList({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const canCreate = useCan("clients", "create");
  const canEdit = useCan("clients", "edit");
  const meIsOwner = isOwner(me.role);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = CLIENT_STATUSES.find((s) => s === searchParams.get("status"));
  const approvalStatus = CLIENT_APPROVAL_STATUSES.find((s) => s === searchParams.get("approval"));
  const serviceType = CLIENT_SERVICE_TYPES.find((s) => s === searchParams.get("service"));
  const feeRevision = CLIENT_FEE_REVISION_FILTERS.find((f) => f === searchParams.get("feeRevision"));
  const managerId = meIsOwner ? (searchParams.get("manager") ?? undefined) : undefined;

  // `"new"` = the add form; a client = its edit form.
  const [editing, setEditing] = useState<Client | "new" | null>(null);
  // The open client sheet lives in `?open=<id>`, so a dashboard alert can link straight to a client (T-785b).
  const openId = searchParams.get("open");
  const setOpenId = (id: string | null) => setParams({ open: id });

  const managers = useManagerOptions(meIsOwner);
  const { data, isPending, error, isFetching } = useClients({ q: q || undefined, status, approvalStatus, serviceType, feeRevision, managerId, page, pageSize: DEFAULT_PAGE_SIZE });

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const filtered = Boolean(q || status || approvalStatus || serviceType || feeRevision || managerId);
  const addButton = (
    <div className="flex max-w-full flex-wrap items-center gap-2">
      <ClientsViewSwitch current="list" />
      {canCreate && (
        <Button onClick={() => setEditing("new")}>
          <Plus /> Add client
        </Button>
      )}
    </div>
  );

  return (
    <>
      <PageHeader title={title} description={purpose} actions={addButton} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {canSeeEscalations(me.role) && <OpenEscalations onOpenClient={setOpenId} />}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name, code, city or GSTIN" label="Search clients" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {CLIENT_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {CLIENT_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FiltersPopover active={clientPanelCount({ approvalStatus, serviceType, managerId })} onClearAll={() => setParams(clearFilterParams(CLIENT_PANEL_KEYS))}>
            <Select value={approvalStatus ?? ALL} onValueChange={(v) => setParams({ approval: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by approval">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All approvals</SelectItem>
                {CLIENT_APPROVAL_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {CLIENT_APPROVAL_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={serviceType ?? ALL} onValueChange={(v) => setParams({ service: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by service">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All services</SelectItem>
                {CLIENT_SERVICE_TYPES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {CLIENT_SERVICE_TYPE_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {meIsOwner && (
              <Select value={managerId ?? ALL} onValueChange={(v) => setParams({ manager: v === ALL ? null : v, page: null })}>
                <SelectTrigger className="w-full" aria-label="Filter by manager">
                  <SelectValue placeholder="All managers" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All managers</SelectItem>
                  <SelectItem value={me.id}>Me ({ROLE_LABEL[me.role]})</SelectItem>
                  {managers.data?.items.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FiltersPopover>
          {(canDecideFeeRevision(me.role) || feeRevision) && (
            <button
              type="button"
              aria-pressed={feeRevision !== undefined}
              onClick={() => setParams({ feeRevision: feeRevision ? null : "PENDING", page: null })}
              className={cn(
                "inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                feeRevision ? "border-primary bg-primary-soft text-primary" : "bg-card hover:bg-muted",
              )}
            >
              Fee revision to decide
            </button>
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
            icon={Building2}
            title={filtered ? "No clients match these filters" : "No clients yet"}
            hint={
              filtered
                ? "Try another status, approval, service, fee revision, manager or search."
                : canCreate
                  ? "Add your first client to start creating requirements and tracking joinings."
                  : "Clients show here once the Owner or a manager adds them."
            }
            action={filtered ? undefined : addButton}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Client</TableHead>
                  <TableHead className="text-overline uppercase">Primary contact</TableHead>
                  <TableHead className="text-overline uppercase">Locations</TableHead>
                  <TableHead className="text-overline uppercase">Manager</TableHead>
                  <TableHead className="text-overline text-right uppercase">Fee</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="text-overline uppercase">Approval</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((client) => (
                  <TableRow key={client.id}>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setOpenId(client.id)}
                        className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="block font-medium hover:underline">{client.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          <span className="font-mono">{clientCode(client.code)}</span>
                          {client.industry && ` · ${client.industry}`}
                        </span>
                        <span className="block text-xs text-muted-foreground">{CLIENT_SERVICE_TYPE_LABEL[client.serviceType]}</span>
                      </button>
                      {client.contractEndsInDays !== null && (
                        <span className="mt-1 block">
                          <ContractChip days={client.contractEndsInDays} />
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {client.primaryContact ? (
                        <>
                          <span className="block">{client.primaryContact.name}</span>
                          {(client.primaryContact.phone ?? client.primaryContact.email) && (
                            <span className="block text-xs text-muted-foreground">{client.primaryContact.phone ?? client.primaryContact.email}</span>
                          )}
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-48 break-words">{clientCities(client) ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell>{client.manager.id === me.id ? `${client.manager.name} (you)` : client.manager.name}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {client.feePaise === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <span className="tabular font-medium">{formatPaise(client.feePaise)}</span>
                      )}
                      {client.feeModel !== null && <span className="block text-xs text-muted-foreground">{CLIENT_FEE_MODEL_LABEL[client.feeModel]}</span>}
                    </TableCell>
                    <TableCell>
                      <ClientStatusBadge status={client.status} />
                    </TableCell>
                    <TableCell>
                      <ClientApprovalBadge status={client.approvalStatus} />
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
      {(canCreate || canEdit) && (
        <ClientFormSheet
          client={editing === "new" ? null : editing}
          open={editing !== null}
          onOpenChange={(isOpen) => !isOpen && setEditing(null)}
          onSaved={(saved) => {
            // A first save keeps the sheet open on the new client, so its contacts and documents tabs open (T-2347).
            if (editing === "new") {
              setEditing(saved);
              return;
            }
            // After an edit, go back to the client it came from.
            setOpenId(saved.id);
            setEditing(null);
          }}
        />
      )}
      <ClientDetailSheet
        clientId={openId}
        onOpenChange={(isOpen) => !isOpen && setOpenId(null)}
        onEdit={(client) => {
          setOpenId(null);
          setEditing(client);
        }}
      />
    </>
  );
}
