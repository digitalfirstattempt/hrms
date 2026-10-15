"use client";

import { CLIENT_FEE_MODEL_LABEL, CLIENT_STATUS_LABEL, CLIENT_STATUSES, DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem, isOwner } from "@fa/shared";
import { Building2, Lock, Plus, Search } from "lucide-react";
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
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { ClientDetailSheet } from "./client-detail-sheet";
import { ClientFormSheet } from "./client-form-sheet";
import { ClientStatusBadge } from "./client-status-badge";
import { canWriteClients, clientCode } from "./format";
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
  const canWrite = canWriteClients(me.role);
  const meIsOwner = isOwner(me.role);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const status = CLIENT_STATUSES.find((s) => s === searchParams.get("status"));
  const managerId = meIsOwner ? (searchParams.get("manager") ?? undefined) : undefined;
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  // `"new"` = the add form; a client = its edit form.
  const [editing, setEditing] = useState<Client | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const managers = useManagerOptions(meIsOwner);
  const { data, isPending, error, isFetching } = useClients({ q: q || undefined, status, managerId, page, pageSize: DEFAULT_PAGE_SIZE });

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

  const filtered = Boolean(q || status || managerId);
  const addButton = canWrite && (
    <Button onClick={() => setEditing("new")}>
      <Plus /> Add client
    </Button>
  );

  return (
    <>
      <PageHeader title={title} description={purpose} actions={addButton} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input key={q} name="q" defaultValue={q} placeholder="Search name, code, city or GSTIN" aria-label="Search clients" className="pl-8" />
          </form>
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
          {meIsOwner && (
            <Select value={managerId ?? ALL} onValueChange={(v) => setParams({ manager: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Filter by manager">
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
                ? "Try another status, manager or search."
                : canWrite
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
                  <TableHead className="text-overline uppercase">City</TableHead>
                  <TableHead className="text-overline uppercase">Manager</TableHead>
                  <TableHead className="text-overline text-right uppercase">Fee</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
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
                      </button>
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
                    <TableCell>{client.city ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell>{client.manager.id === me.id ? `${client.manager.name} (you)` : client.manager.name}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {client.feePaise === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <span className="tabular font-medium">{formatPaise(client.feePaise)}</span>
                      )}
                      <span className="block text-xs text-muted-foreground">{CLIENT_FEE_MODEL_LABEL[client.feeModel]}</span>
                    </TableCell>
                    <TableCell>
                      <ClientStatusBadge status={client.status} />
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
        <ClientFormSheet
          client={editing === "new" ? null : editing}
          open={editing !== null}
          onOpenChange={(isOpen) => !isOpen && setEditing(null)}
          onSaved={(saved) => {
            // After an edit, go back to the client it came from.
            if (editing !== "new") setOpenId(saved.id);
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
