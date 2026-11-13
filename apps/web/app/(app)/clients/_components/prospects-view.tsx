"use client";

import {
  CLIENT_PROSPECT_STAGE_LABEL,
  CLIENT_PROSPECT_STAGES,
  DEFAULT_PAGE_SIZE,
  INQUIRY_SOURCE_LABEL,
  INQUIRY_SOURCES,
  ROLE_LABEL,
  canManage,
  type ClientProspectStage,
  type InquirySource,
} from "@fa/shared";
import { Archive, Inbox, Lock, Pencil, Plus, UserCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useManagerOptions } from "./queries";
import { ClientsViewSwitch } from "./clients-view-switch";
import { InquiryFormSheet, ProspectFormSheet } from "./prospect-forms";
import {
  useArchiveProspect,
  useConvertProspect,
  useInquiries,
  useInquiryRoutes,
  useMoveProspect,
  useProspects,
  useSetInquiryRoute,
  type ClientProspect,
} from "./prospect-queries";

const ALL = "all";
const TABS = ["prospects", "inquiries", "routing"] as const;
type Tab = (typeof TABS)[number];

const STAGE_TONE: Record<ClientProspectStage, Tone> = {
  NEW: "info",
  CONTACTED: "neutral",
  PROPOSAL: "primary",
  NEGOTIATION: "warning",
  WON: "success",
  LOST: "danger",
};

/**
 * Client prospects, inquiries and their routing (T-1641, D-1641; FLOW-008 to FLOW-010). Owner and
 * Managers only. The API limits rows to the caller's scope and decides every rule; this page only
 * prints what it sends. The tab, filters and page live in the URL.
 */
export function ProspectsView() {
  const me = useCurrentUser();
  if (!canManage(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open client prospects. Ask your manager if you need it.`} />;
  }
  return <ProspectsBody />;
}

function ProspectsBody() {
  const { searchParams, setParams } = useListParams();
  const tab: Tab = TABS.find((t) => t === searchParams.get("tab")) ?? "prospects";
  const [adding, setAdding] = useState<ClientProspect | "new" | null>(null);
  const [logging, setLogging] = useState(false);

  return (
    <>
      <PageHeader
        title="Client prospects"
        description="Companies you hope to win, the inquiries that start them, and who each source goes to."
        actions={
          <>
            <ClientsViewSwitch current="prospects" />
            <Button variant="outline" onClick={() => setLogging(true)}>
              <Inbox /> Log inquiry
            </Button>
            <Button onClick={() => setAdding("new")}>
              <Plus /> Add prospect
            </Button>
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Tabs value={tab} onValueChange={(v) => setParams({ tab: v === "prospects" ? null : v, page: null, q: null, stage: null, source: null })}>
          <TabsList>
            <TabsTrigger value="prospects">Prospects</TabsTrigger>
            <TabsTrigger value="inquiries">Inquiries</TabsTrigger>
            <TabsTrigger value="routing">Routing</TabsTrigger>
          </TabsList>
        </Tabs>
        {tab === "prospects" && <ProspectList onEdit={setAdding} />}
        {tab === "inquiries" && <InquiryList />}
        {tab === "routing" && <RoutingTable />}
      </div>
      <ProspectFormSheet prospect={adding === "new" ? null : adding} open={adding !== null} onOpenChange={(isOpen) => !isOpen && setAdding(null)} />
      <InquiryFormSheet open={logging} onOpenChange={setLogging} />
    </>
  );
}

function SourceFilter({ source, onChange }: { source: InquirySource | undefined; onChange: (source: string | null) => void }) {
  return (
    <Select value={source ?? ALL} onValueChange={(v) => onChange(v === ALL ? null : v)}>
      <SelectTrigger className="w-full sm:w-40" aria-label="Filter by source">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All sources</SelectItem>
        {INQUIRY_SOURCES.map((s) => (
          <SelectItem key={s} value={s}>
            {INQUIRY_SOURCE_LABEL[s]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TableSkeleton() {
  return (
    <div className="grid gap-2 rounded-xl border bg-card p-4">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-10" />
      ))}
    </div>
  );
}

function ProspectList({ onEdit }: { onEdit: (prospect: ClientProspect) => void }) {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const stage = CLIENT_PROSPECT_STAGES.find((s) => s === searchParams.get("stage"));
  const source = INQUIRY_SOURCES.find((s) => s === searchParams.get("source"));
  const { data, isPending, error, isFetching } = useProspects({ q: q || undefined, stage, source, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const move = useMoveProspect();
  const convert = useConvertProspect();
  const archive = useArchiveProspect();
  const [losing, setLosing] = useState<ClientProspect | null>(null);
  const [archiving, setArchiving] = useState<ClientProspect | null>(null);

  const onMove = (prospect: ClientProspect, next: ClientProspectStage) => {
    if (next === prospect.stage) return;
    if (next === "LOST") return setLosing(prospect);
    move.mutate({ id: prospect.id, body: { stage: next } }, { onSuccess: () => toast.success(`${prospect.company} moved to ${CLIENT_PROSPECT_STAGE_LABEL[next]}.`), onError: (e) => toast.error(errorMessage(e)) });
  };
  const onConvert = (prospect: ClientProspect) =>
    convert.mutate(prospect.id, { onSuccess: () => toast.success(`${prospect.company} is now a client.`), onError: (e) => toast.error(errorMessage(e)) });

  const filtered = Boolean(q || stage || source);
  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search company, contact or email" label="Search prospects" />
        <Select value={stage ?? ALL} onValueChange={(v) => setParams({ stage: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by stage">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All stages</SelectItem>
            {CLIENT_PROSPECT_STAGES.map((s) => (
              <SelectItem key={s} value={s}>
                {CLIENT_PROSPECT_STAGE_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <SourceFilter source={source} onChange={(v) => setParams({ source: v, page: null })} />
      </div>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <TableSkeleton />
      ) : data.items.length === 0 ? (
        <EmptyState icon={UserCheck} title={filtered ? "No prospects match these filters" : "No prospects yet"} hint={filtered ? "Try another stage, source or search." : "Add a prospect, or log an inquiry to start one."} />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Company</TableHead>
                <TableHead className="text-overline uppercase">Source</TableHead>
                <TableHead className="text-overline uppercase">Stage</TableHead>
                <TableHead className="text-overline uppercase">Owner</TableHead>
                <TableHead className="text-overline uppercase">Added</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <span className="block font-medium">{p.company}</span>
                    <span className="block text-xs text-muted-foreground">{[p.contactName, p.location].filter(Boolean).join(" · ") || "—"}</span>
                    {p.lostReason && <span className="block text-xs text-muted-foreground">Lost: {p.lostReason}</span>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{INQUIRY_SOURCE_LABEL[p.source]}</TableCell>
                  <TableCell>
                    {p.clientId ? (
                      <Link href={`/clients?open=${p.clientId}`} className="inline-flex items-center gap-1">
                        <StatusBadge tone="success">Client</StatusBadge>
                      </Link>
                    ) : (
                      <Select value={p.stage} onValueChange={(v) => onMove(p, CLIENT_PROSPECT_STAGES.find((s) => s === v) ?? p.stage)}>
                        <SelectTrigger className="w-40" aria-label={`Stage of ${p.company}`}>
                          <SelectValue>
                            <StatusBadge tone={STAGE_TONE[p.stage]}>{CLIENT_PROSPECT_STAGE_LABEL[p.stage]}</StatusBadge>
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {CLIENT_PROSPECT_STAGES.map((s) => (
                            <SelectItem key={s} value={s}>
                              {CLIENT_PROSPECT_STAGE_LABEL[s]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{p.owner.name}</TableCell>
                  <TableCell className="tabular whitespace-nowrap">{formatBusinessDate(p.createdAt.slice(0, 10))}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {p.stage === "WON" && !p.clientId && (
                      <Button type="button" size="sm" disabled={convert.isPending} aria-label={`Make ${p.company} a client`} onClick={() => onConvert(p)}>
                        <UserCheck /> Make client
                      </Button>
                    )}{" "}
                    <Button type="button" variant="outline" size="sm" aria-label={`Edit ${p.company}`} onClick={() => onEdit(p)}>
                      <Pencil /> Edit
                    </Button>{" "}
                    <Button type="button" variant="outline" size="sm" aria-label={`Archive ${p.company}`} onClick={() => setArchiving(p)}>
                      <Archive /> Archive
                    </Button>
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
      {losing && <LostDialog prospect={losing} pending={move.isPending} onClose={() => setLosing(null)} onConfirm={(reason) => move.mutate({ id: losing.id, body: { stage: "LOST", lostReason: reason } }, { onSuccess: () => { toast.success(`${losing.company} marked lost.`); setLosing(null); }, onError: (e) => toast.error(errorMessage(e)) })} />}
      {archiving && (
        <ArchiveDialog
          open
          onOpenChange={(isOpen) => !isOpen && setArchiving(null)}
          title={`Archive ${archiving.company}?`}
          description="The prospect leaves the list and can no longer be edited."
          confirmLabel="Archive prospect"
          pending={archive.isPending}
          onConfirm={() =>
            archive.mutate(archiving.id, {
              onSuccess: () => { toast.success(`${archiving.company} archived.`); setArchiving(null); },
              onError: (e) => { toast.error(errorMessage(e)); setArchiving(null); },
            })
          }
        />
      )}
    </>
  );
}

function LostDialog({ prospect, pending, onClose, onConfirm }: { prospect: ClientProspect; pending: boolean; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark {prospect.company} as lost</DialogTitle>
          <DialogDescription>Say why, so the team can learn from it.</DialogDescription>
        </DialogHeader>
        <Field id="lostReason" label="Reason" required>
          <Textarea id="lostReason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={2000} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={pending || reason.trim() === ""} onClick={() => onConfirm(reason.trim())}>
            {pending ? "Saving…" : "Mark lost"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InquiryList() {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const source = INQUIRY_SOURCES.find((s) => s === searchParams.get("source"));
  const { data, isPending, error, isFetching } = useInquiries({ q: q || undefined, source, page, pageSize: DEFAULT_PAGE_SIZE }, true);
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || source);

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name, company or message" label="Search inquiries" />
        <SourceFilter source={source} onChange={(v) => setParams({ source: v, page: null })} />
      </div>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <TableSkeleton />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Inbox} title={filtered ? "No inquiries match these filters" : "No inquiries yet"} hint={filtered ? "Try another source or search." : "Log an inquiry and it goes to the person set for its source."} />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">From</TableHead>
                <TableHead className="text-overline uppercase">Source</TableHead>
                <TableHead className="text-overline uppercase">Message</TableHead>
                <TableHead className="text-overline uppercase">Routed to</TableHead>
                <TableHead className="text-overline uppercase">Received</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((i) => (
                <TableRow key={i.id}>
                  <TableCell>
                    <span className="block font-medium">{i.name}</span>
                    <span className="block text-xs text-muted-foreground">{i.company ?? "—"}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{INQUIRY_SOURCE_LABEL[i.source]}</TableCell>
                  <TableCell className="max-w-72 min-w-40 whitespace-pre-line break-words">{i.message}</TableCell>
                  <TableCell className="whitespace-nowrap">{i.assignee.name}</TableCell>
                  <TableCell className="tabular whitespace-nowrap">{formatBusinessDate(i.createdAt.slice(0, 10))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
    </>
  );
}

/** One row per source: who its inquiries go to. A source with no rule goes to the Owner. */
function RoutingTable() {
  const me = useCurrentUser();
  const routes = useInquiryRoutes(true);
  const managers = useManagerOptions(true);
  const setRoute = useSetInquiryRoute();

  // The Owner (when signed in as one) and the active Managers; the current person stays choosable.
  const options = new Map<string, string>();
  if (me.role === "BOSS") options.set(me.id, `${me.name} (Owner)`);
  managers.data?.items.forEach((m) => options.set(m.id, m.name));
  routes.data?.items.forEach((r) => r.assignee && !options.has(r.assignee.id) && options.set(r.assignee.id, r.assignee.name));

  if (routes.error) return <LoadError error={routes.error} />;
  if (routes.isPending) return <TableSkeleton />;
  return (
    <div className="rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-overline uppercase">Source</TableHead>
            <TableHead className="text-overline uppercase">Handled by</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {routes.data.items.map((r) => (
            <TableRow key={r.source}>
              <TableCell className="font-medium">{INQUIRY_SOURCE_LABEL[r.source]}</TableCell>
              <TableCell>
                <Select
                  value={r.assignee?.id ?? ""}
                  onValueChange={(assigneeId) =>
                    setRoute.mutate({ source: r.source, assigneeId }, { onSuccess: () => toast.success(`${INQUIRY_SOURCE_LABEL[r.source]} inquiries updated.`), onError: (e) => toast.error(errorMessage(e)) })
                  }
                >
                  <SelectTrigger className="w-full sm:w-64" aria-label={`Who handles ${INQUIRY_SOURCE_LABEL[r.source]} inquiries`}>
                    <SelectValue placeholder="Not set (goes to the Owner)" />
                  </SelectTrigger>
                  <SelectContent>
                    {[...options].map(([id, name]) => (
                      <SelectItem key={id} value={id}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
