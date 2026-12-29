"use client";

import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  VENDOR_REGISTRATION_LINK_DAYS,
  VENDOR_REGISTRATION_LINK_MAX_DAYS,
  VENDOR_REGISTRATION_LINK_STATES,
  VENDOR_REGISTRATION_LINK_STATE_LABEL,
  canAccess,
  canManageAppSettings,
  canManageVendorRegistration,
  findNavItem,
  isOwner,
  type VendorRegistrationLinkState,
} from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api/client";
import { errorMessage, unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { formatDateTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";

type Link = components["schemas"]["VendorRegistrationLinkResponse"];
type Created = components["schemas"]["CreatedVendorRegistrationLinkResponse"];

const KEY = "vendors";
const ALL = "all";
const TONE: Record<VendorRegistrationLinkState, Tone> = { OPEN: "info", EXPIRED: "neutral", REVOKED: "danger" };

function useLinks(state: VendorRegistrationLinkState | undefined, page: number) {
  return useQuery({
    queryKey: [KEY, "registration-links", state, page],
    queryFn: () => unwrap(api.GET("/vendor-registration/links", { params: { query: { state, page, pageSize: DEFAULT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * Vendor registration links (T-1905, D-1930): Owner and Managers issue a shared link, many vendors register through it,
 * each lands in the onboarding review. The token is shown once. The API scopes the rows (a Manager sees their own links).
 */
export function RegistrationLinksView() {
  const me = useCurrentUser();
  const item = findNavItem("vendors", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canManageVendorRegistration(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open registration links. Ask your manager if you need it.`} />;
  }
  return <LinkList />;
}

function LinkList() {
  const canCreate = useCan("vendor_registration_links", "create");
  const canRevoke = useCan("vendor_registration_links", "delete");
  const { searchParams, page, setParams } = useListParams();
  const state = VENDOR_REGISTRATION_LINK_STATES.find((s) => s === searchParams.get("state"));
  const { data, isPending, error, isFetching } = useLinks(state, page);
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<Link | null>(null);
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/vendor-registration/links/{id}/revoke", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY, "registration-links"] }),
  });

  return (
    <>
      <PageHeader
        title="Registration links"
        description="Share one link and vendors register themselves. Each registration goes to Onboarding for review."
        actions={
          canCreate && (
            <Button type="button" onClick={() => setCreating(true)}>
              <Link2 /> New link
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <PublicPageCard />
        <Select value={state ?? ALL} onValueChange={(v) => setParams({ state: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Filter by link state">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All links</SelectItem>
            {VENDOR_REGISTRATION_LINK_STATES.map((s) => (
              <SelectItem key={s} value={s}>
                {VENDOR_REGISTRATION_LINK_STATE_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={Link2} title={state ? "No links in this state" : "No links yet"} hint={canCreate ? "Create one with New link." : undefined} />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">For</TableHead>
                  <TableHead className="text-overline uppercase">State</TableHead>
                  <TableHead className="text-overline uppercase">Vendors</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Expires</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Manager</TableHead>
                  <TableHead className="w-24 text-overline uppercase">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="min-w-32 max-w-64 whitespace-normal">{l.label ?? <span className="text-muted-foreground">Not named</span>}</TableCell>
                    <TableCell>
                      <StatusBadge tone={TONE[l.state]}>{VENDOR_REGISTRATION_LINK_STATE_LABEL[l.state]}</StatusBadge>
                    </TableCell>
                    <TableCell className="tabular">{l.vendorsCount}</TableCell>
                    <TableCell className="hidden sm:table-cell">{formatDateTime(l.expiresAt)}</TableCell>
                    <TableCell className="hidden whitespace-normal lg:table-cell">
                      <span className="block">{l.owner.name}</span>
                      <span className="block text-xs text-muted-foreground">created by {l.createdBy.name}</span>
                    </TableCell>
                    <TableCell>
                      {canRevoke && l.state === "OPEN" && (
                        <Button type="button" variant="outline" size="sm" onClick={() => setRevoking(l)} aria-label={`Revoke the link for ${l.label ?? "this drive"}`}>
                          Revoke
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
      </div>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>{creating && <NewLink onDone={() => setCreating(false)} />}</DialogContent>
      </Dialog>
      <ArchiveDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Revoke this link?"
        description="Vendors can no longer register through it. Vendors who already registered stay."
        confirmLabel="Revoke link"
        pendingLabel="Revoking…"
        pending={revoke.isPending}
        onConfirm={() =>
          revoking &&
          revoke.mutate(revoking.id, {
            onSuccess: () => {
              toast.success("Link revoked.");
              setRevoking(null);
            },
            onError: (e) => {
              toast.error(errorMessage(e));
              setRevoking(null);
            },
          })
        }
      />
    </>
  );
}

/**
 * The agency's always-on public registration page (T-2049, D-2141): one link for the whole agency that never expires.
 * Only its hash is stored (T-2090, D-2200), so the Owner sees the link once, when making it; a new link replaces the old.
 * The Owner closes the page with the "Public vendor registration page" setting; staff see that it is off.
 */
function PublicPageCard() {
  const me = useCurrentUser();
  const queryClient = useQueryClient();
  const page = useQuery({
    queryKey: [KEY, "registration-public-page"],
    queryFn: () => unwrap(api.GET("/vendor-registration/public-page")),
  });
  const make = useMutation({
    mutationFn: () => unwrap(api.POST("/vendor-registration/public-page/link")),
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY, "registration-public-page"] }),
  });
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
        toast.success("Public page link made.");
      },
      onError: (e) => {
        setConfirming(false);
        toast.error(errorMessage(e));
      },
    });
  return (
    <section aria-labelledby="public-page-title" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="public-page-title" className="text-sm font-medium">
          Public registration page
        </h2>
        <StatusBadge tone={page.data.enabled ? "success" : "neutral"}>{page.data.enabled ? "On" : "Off"}</StatusBadge>
      </div>
      <p className="text-xs text-muted-foreground">
        {page.data.enabled
          ? "Put the link on your website or share it anywhere. It never expires; every registration goes to Onboarding with source Public website link, managed by the Owner."
          : canManageAppSettings(me.role)
            ? "The page is off. Turn on Public vendor registration page in Settings to open it."
            : "The page is off. Ask the Owner to turn it on in Settings."}
      </p>
      {link ? (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">Copy it now: it is shown only once. Lost it? Make a new one; the old link then stops working.</p>
          <div className="flex gap-2">
            <Input id="public-registration-link" aria-label="Public registration page link" readOnly value={link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button
              type="button"
              variant="outline"
              aria-label="Copy the public page link"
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
          {owner
            ? "The link was shown once, when it was made. Lost it? Make a new one; the old link then stops working."
            : "The Owner made the link and has it. Ask the Owner for it."}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{owner ? "No link yet. Make one to share the page." : "No link yet. The Owner makes it."}</p>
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
        description="The current link stops working at once, also where it is on your website. Vendors who already registered stay."
        confirmLabel="Make a new link"
        pendingLabel="Making…"
        pending={make.isPending}
        onConfirm={makeLink}
      />
    </section>
  );
}

function NewLink({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (body: components["schemas"]["CreateVendorRegistrationLinkDto"]) => unwrap(api.POST("/vendor-registration/links", { body })),
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY, "registration-links"] }),
  });
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);

  if (created) {
    const link = `${window.location.origin}/vendor-register/${created.token}`;
    return (
      <>
        <DialogHeader>
          <DialogTitle>Link ready</DialogTitle>
          <DialogDescription>Share this with vendors. It is shown only now: close this and you cannot see it again, but you can make another.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <label htmlFor="registration-link" className="text-sm font-medium">
            Registration link
          </label>
          <div className="flex gap-2">
            <Input id="registration-link" readOnly value={link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button
              type="button"
              variant="outline"
              aria-label="Copy the link"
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
        <DialogFooter>
          <Button type="button" onClick={onDone}>
            Done
          </Button>
        </DialogFooter>
      </>
    );
  }

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const days = Number(form.get("days"));
    create.mutate({ label: String(form.get("label") ?? "").trim() || null, days: Number.isInteger(days) && days > 0 ? days : undefined }, { onSuccess: setCreated });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>New registration link</DialogTitle>
        <DialogDescription>
          Vendors who register through it are managed by you. They see only the form, and nothing else of yours.
        </DialogDescription>
      </DialogHeader>
      <Form error={create.error} onSubmit={onSubmit} aria-label="New registration link" className="grid gap-4">
        <Field id="label" label="Who is it for" hint="Shown to staff only. Optional.">
          <Input id="label" name="label" maxLength={160} autoComplete="off" placeholder="Pune vendor drive" />
        </Field>
        <Field id="days" label="Days it stays open" hint={`Default ${VENDOR_REGISTRATION_LINK_DAYS}, at most ${VENDOR_REGISTRATION_LINK_MAX_DAYS}.`}>
          <Input id="days" name="days" type="number" min={1} max={VENDOR_REGISTRATION_LINK_MAX_DAYS} defaultValue={VENDOR_REGISTRATION_LINK_DAYS} inputMode="numeric" />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create link"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}
