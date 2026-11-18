"use client";

import {
  CLIENT_PROSPECT_STAGE_LABEL,
  CLIENT_PROSPECT_STAGES,
  DEFAULT_PAGE_SIZE,
  INQUIRY_SOURCE_LABEL,
  INQUIRY_SOURCES,
  PROSPECT_PROPOSAL_DIRECTION_LABEL,
  ROLE_LABEL,
  canManage,
  canManageAppSettings,
  isOwner,
  type ClientProspectStage,
  type InquirySource,
} from "@fa/shared";
import { Archive, Check, Copy, Inbox, Link2, Pencil, Plus, UserCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { basisPointsToPercentInput } from "@/lib/money";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useManagerOptions } from "./queries";
import { ClientsViewSwitch } from "./clients-view-switch";
import { InquiryFormSheet, ProspectFormSheet } from "./prospect-forms";
import {
  useArchiveProspect,
  useClearInquiryClientRoute,
  useClientSearch,
  useConvertProspect,
  useEmployeeSearch,
  useInquiries,
  useInquiryClientRoutes,
  useInquiryPublicPage,
  useMakeInquiryPublicLink,
  useInquiryRoutes,
  useMoveProspect,
  useProspects,
  useSetInquiryClientRoute,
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
 * Client prospects, inquiries and their routing (T-1641, D-1641; FLOW-008 to FLOW-010). The Owner and
 * Managers run it all; anyone else sees and works only the inquiries routed to them and the prospects
 * those started (T-1693, D-2250). The API limits rows to the caller's scope and decides every rule; this
 * page only prints what it sends. The tab, filters and page live in the URL.
 */
export function ProspectsView() {
  const me = useCurrentUser();
  const manages = canManage(me.role);
  const { searchParams, setParams } = useListParams();
  const tabs = manages ? TABS : TABS.filter((t) => t !== "routing");
  const tab: Tab = tabs.find((t) => t === searchParams.get("tab")) ?? "prospects";
  const [adding, setAdding] = useState<ClientProspect | "new" | null>(null);
  const [logging, setLogging] = useState(false);

  return (
    <>
      <PageHeader
        title="Client prospects"
        description={manages ? "Companies you hope to win, the inquiries that start them, and who each source or client goes to." : `Client inquiries routed to you and the prospects they started. ${ROLE_LABEL[me.role]}s see only their own.`}
        actions={
          <>
            <ClientsViewSwitch current="prospects" />
            {manages && (
              <>
                <Button variant="outline" onClick={() => setLogging(true)}>
                  <Inbox /> Log inquiry
                </Button>
                <Button onClick={() => setAdding("new")}>
                  <Plus /> Add prospect
                </Button>
              </>
            )}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Tabs value={tab} onValueChange={(v) => setParams({ tab: v === "prospects" ? null : v, page: null, q: null, stage: null, source: null })}>
          <TabsList>
            <TabsTrigger value="prospects">Prospects</TabsTrigger>
            <TabsTrigger value="inquiries">Inquiries</TabsTrigger>
            {manages && <TabsTrigger value="routing">Routing</TabsTrigger>}
          </TabsList>
        </Tabs>
        {tab === "prospects" && <ProspectList manages={manages} onEdit={setAdding} />}
        {tab === "inquiries" && <InquiryList />}
        {tab === "routing" && (
          <>
            <PublicFormCard />
            <RoutingTable />
            <ClientRoutingTable />
          </>
        )}
      </div>
      <ProspectFormSheet prospect={adding === "new" ? null : adding} open={adding !== null} onOpenChange={(isOpen) => !isOpen && setAdding(null)} />
      {manages && <InquiryFormSheet open={logging} onOpenChange={setLogging} />}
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

/** The proposal fields worth a glance in the list: direction, payout and the next follow-up. */
function proposalLine(p: ClientProspect): string {
  return [
    p.proposalDirection && `Proposal ${PROSPECT_PROPOSAL_DIRECTION_LABEL[p.proposalDirection].toLowerCase()}`,
    p.proposedPayoutBp != null && `${basisPointsToPercentInput(p.proposedPayoutBp)}% payout`,
    p.followUpDate && `Follow up ${formatBusinessDate(p.followUpDate)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function ProspectList({ manages, onEdit }: { manages: boolean; onEdit: (prospect: ClientProspect) => void }) {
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
                    {proposalLine(p) && <span className="block text-xs text-muted-foreground">{proposalLine(p)}</span>}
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
                    {manages && p.stage === "WON" && !p.clientId && (
                      <Button type="button" size="sm" disabled={convert.isPending} aria-label={`Make ${p.company} a client`} onClick={() => onConvert(p)}>
                        <UserCheck /> Make client
                      </Button>
                    )}{" "}
                    <Button type="button" variant="outline" size="sm" aria-label={`Edit ${p.company}`} onClick={() => onEdit(p)}>
                      <Pencil /> Edit
                    </Button>{" "}
                    {manages && (
                      <Button type="button" variant="outline" size="sm" aria-label={`Archive ${p.company}`} onClick={() => setArchiving(p)}>
                        <Archive /> Archive
                      </Button>
                    )}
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
        <EmptyState icon={Inbox} title={filtered ? "No inquiries match these filters" : "No inquiries yet"} hint={filtered ? "Try another source or search." : "Logged inquiries go to the person set for their client or source."} />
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
                    {i.client && <span className="block text-xs text-muted-foreground">About client {i.client.name}</span>}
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

/** Responsible-client rules (T-1693, D-2250, FLOW-010): inquiries about a client go to the person named here. */
function ClientRoutingTable() {
  const [page, setPage] = useState(1);
  const routes = useInquiryClientRoutes(page, true);
  const setRoute = useSetInquiryClientRoute();
  const clearRoute = useClearInquiryClientRoute();
  const clientSearch = useSettledSearch();
  const clients = useClientSearch(clientSearch.q, true);
  const personSearch = useSettledSearch();
  const people = useEmployeeSearch(personSearch.q, true);
  const [client, setClient] = useState<PickerOption | null>(null);
  const [person, setPerson] = useState<PickerOption | null>(null);

  const onSave = () => {
    if (!client || !person) return;
    setRoute.mutate(
      { clientId: client.id, assigneeId: person.id },
      {
        onSuccess: () => {
          toast.success(`Inquiries about ${client.title} go to ${person.title}.`);
          setClient(null);
          setPerson(null);
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-xl border bg-card p-4" aria-labelledby="client-rules">
      <div>
        <h2 id="client-rules" className="text-base font-semibold">
          By client
        </h2>
        <p className="text-sm text-muted-foreground">An inquiry about one of these clients goes to the person named here, before the source rule. With no rule it goes to the client&apos;s manager.</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
        <OptionPicker
          id="ruleClient"
          label="Client"
          placeholder="Search your clients"
          selected={client}
          onSelect={setClient}
          typed={clientSearch.typed}
          onType={clientSearch.setTyped}
          loadError={clients.error}
          isPending={clients.isPending}
          options={clients.data?.items.map((c) => ({ id: c.id, title: c.name, detail: c.city ?? "No city" }))}
          emptyHint="No client matches."
        />
        <OptionPicker
          id="rulePerson"
          label="Handled by"
          placeholder="Search people"
          selected={person}
          onSelect={setPerson}
          typed={personSearch.typed}
          onType={personSearch.setTyped}
          loadError={people.error}
          isPending={people.isPending}
          options={people.data?.items.map((e) => ({ id: e.id, title: e.name, detail: ROLE_LABEL[e.role] }))}
          emptyHint="No one matches."
        />
      </div>
      <div>
        <Button type="button" disabled={!client || !person || setRoute.isPending} onClick={onSave}>
          {setRoute.isPending ? "Saving…" : "Save client rule"}
        </Button>
      </div>
      {routes.error ? (
        <LoadError error={routes.error} />
      ) : routes.isPending ? (
        <TableSkeleton />
      ) : routes.data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No client rules yet.</p>
      ) : (
        <div className="rounded-xl border">
          <Table aria-busy={routes.isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Client</TableHead>
                <TableHead className="text-overline uppercase">Handled by</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {routes.data.items.map((r) => (
                <TableRow key={r.client.id}>
                  <TableCell className="font-medium">{r.client.name}</TableCell>
                  <TableCell>
                    {r.assignee.name} <span className="text-xs text-muted-foreground">{ROLE_LABEL[r.assignee.role]}</span>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={clearRoute.isPending}
                      aria-label={`Clear the rule for ${r.client.name}`}
                      onClick={() =>
                        clearRoute.mutate(r.client.id, {
                          onSuccess: () => toast.success(`Inquiries about ${r.client.name} go to its manager again.`),
                          onError: (e) => toast.error(errorMessage(e)),
                        })
                      }
                    >
                      Clear
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={routes.data.page} pageSize={routes.data.pageSize} total={routes.data.total} onPage={setPage} />
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * The agency's public website inquiry form (T-1692, D-2251): one link for the agency, routed like a Website inquiry.
 * Only its hash is stored, so the Owner sees the link once, when making it; a new link replaces the old. The Owner
 * closes the form with the "Public website inquiry form" setting.
 */
function PublicFormCard() {
  const me = useCurrentUser();
  const page = useInquiryPublicPage(true);
  const make = useMakeInquiryPublicLink();
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  if (page.error) return <LoadError error={page.error} />;
  if (page.isPending) return <Skeleton className="h-24" />;
  const owner = isOwner(me.role);
  const link = make.data ? `${window.location.origin}${make.data.path}` : null;
  const makeLink = () =>
    make.mutate(undefined, {
      onSuccess: () => {
        setConfirming(false);
        setCopied(false);
        toast.success("Inquiry form link made.");
      },
      onError: (e) => {
        setConfirming(false);
        toast.error(errorMessage(e));
      },
    });
  return (
    <section aria-labelledby="public-form-title" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="public-form-title" className="text-sm font-medium">
          Website inquiry form
        </h2>
        <StatusBadge tone={page.data.enabled ? "success" : "neutral"}>{page.data.enabled ? "On" : "Off"}</StatusBadge>
      </div>
      <p className="text-xs text-muted-foreground">
        {page.data.enabled
          ? "Put the link on your website. Each inquiry sent through it is a Website inquiry, routed by the rule below, and starts a prospect."
          : canManageAppSettings(me.role)
            ? "The form is off. Turn on Public website inquiry form in Settings to open it."
            : "The form is off. Ask the Owner to turn it on in Settings."}
      </p>
      {link ? (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">Copy it now: it is shown only once. Lost it? Make a new one; the old link then stops working.</p>
          <div className="flex gap-2">
            <Input id="public-inquiry-link" aria-label="Website inquiry form link" readOnly value={link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button
              type="button"
              variant="outline"
              aria-label="Copy the inquiry form link"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                } catch {
                  toast.error("Could not copy. Select the link and copy it by hand.");
                }
              }}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
        </div>
      ) : page.data.hasLink ? (
        <p className="text-xs text-muted-foreground">
          {owner ? "The link was shown once, when it was made. Lost it? Make a new one; the old link then stops working." : "The Owner made the link and has it. Ask the Owner for it."}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{owner ? "No link yet. Make one to put the form on your website." : "No link yet. The Owner makes it."}</p>
      )}
      {owner && !link && (
        <div>
          <Button type="button" variant="outline" disabled={make.isPending} onClick={() => (page.data.hasLink ? setConfirming(true) : makeLink())}>
            <Link2 />
            {make.isPending ? "Making…" : page.data.hasLink ? "Make a new link" : "Make the link"}
          </Button>
        </div>
      )}
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Make a new link?"
        description="The current link stops working at once, also where it is on your website. Inquiries already received stay."
        confirmLabel="Make a new link"
        pendingLabel="Making…"
        pending={make.isPending}
        onConfirm={makeLink}
      />
    </section>
  );
}
