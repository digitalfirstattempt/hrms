"use client";

import { PLATFORM_NOTE_MAX, ROLE_LABEL, canManageAgencyRegistrations, findNavItem } from "@fa/shared";
import { Lock, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime } from "@/lib/datetime";
import { useListParams, type SetParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { usePlatformAdminChanges, usePlatformAdmins, useSetPlatformAdmin } from "./queries";

/**
 * Platform admins (T-1611, F-088, D-770) for a platform admin: the Owners of the platform agency with grant and revoke, and
 * every change in a list below (`platform_admin_changes`). The page only hides things; the API checks who may read or change.
 */
export function PlatformAdminsView() {
  const me = useCurrentUser();
  const item = findNavItem("platform-admins", me.role);
  if (!item) return null;
  if (!canManageAgencyRegistrations(me)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Only a platform admin can.`} />;
  }
  return <Body title={item.title} description={item.purpose} meId={me.id} />;
}

function Body({ title, description, meId }: { title: string; description: string; meId: string }) {
  const { page, setParams } = useListParams();
  return (
    <>
      <PageHeader title={title} description={description} />
      <div className="grid gap-6">
        <People meId={meId} />
        <Changes page={page} setParams={setParams} />
      </div>
    </>
  );
}

type Person = { id: string; name: string; email: string; platformAdmin: boolean };

function People({ meId }: { meId: string }) {
  const { data, error, refetch } = usePlatformAdmins();
  const [target, setTarget] = useState<Person | null>(null);
  return (
    <section aria-labelledby="pa-people" className="grid gap-3">
      <h2 id="pa-people" className="text-overline uppercase text-muted-foreground">
        Owners of the platform agency
      </h2>
      {error ? (
        <LoadError error={error} onRetry={refetch} />
      ) : !data ? (
        <Skeleton className="h-32" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={ShieldCheck} compact title="No Owners found" />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Person</TableHead>
                <TableHead className="text-overline uppercase">Platform admin</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="min-w-32 whitespace-normal">
                    <span className="block font-medium">
                      {p.name}
                      {p.id === meId && <span className="font-normal text-muted-foreground"> (you)</span>}
                    </span>
                    <span className="block break-all text-xs text-muted-foreground">{p.email}</span>
                  </TableCell>
                  <TableCell>{p.platformAdmin ? <Badge>Platform admin</Badge> : <Badge variant="outline">Owner only</Badge>}</TableCell>
                  <TableCell className="text-right">
                    <Button variant="outline" size="sm" onClick={() => setTarget(p)}>
                      {p.platformAdmin ? "Revoke" : "Grant"}
                      <span className="sr-only"> platform admin for {p.name}</span>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {target && <ChangeDialog key={target.id} person={target} onClose={() => setTarget(null)} />}
    </section>
  );
}

function ChangeDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const set = useSetPlatformAdmin(person.id);
  const grant = !person.platformAdmin;
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    set.mutate(
      { platformAdmin: grant, note: note || null },
      {
        onSuccess: () => {
          toast.success(grant ? `${person.name} is now a platform admin.` : `${person.name} is no longer a platform admin.`);
          onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <Form error={set.error} onSubmit={onSubmit} aria-label={grant ? "Grant platform admin" : "Revoke platform admin"} className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <DialogHeader>
            <DialogTitle>{grant ? "Grant platform admin" : "Revoke platform admin"}</DialogTitle>
            <DialogDescription>
              {grant
                ? `${person.name} will be able to run the platform across every agency.`
                : `${person.name} will lose access to the platform pages. There must always be at least one platform admin.`}
            </DialogDescription>
          </DialogHeader>
          <Field id="note" label="Note" hint="Optional. Kept in the list of changes.">
            <Textarea id="note" name="note" autoFocus maxLength={PLATFORM_NOTE_MAX} rows={3} />
          </Field>
          <FormErrorNote />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={grant ? "default" : "destructive"} disabled={set.isPending}>
              {set.isPending ? "Saving…" : grant ? "Grant" : "Revoke"}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function Changes({ page, setParams }: { page: number; setParams: SetParams }) {
  const { data, error, refetch } = usePlatformAdminChanges(page);
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  return (
    <section aria-labelledby="pa-changes" className="grid gap-3">
      <h2 id="pa-changes" className="text-overline uppercase text-muted-foreground">
        Changes
      </h2>
      {error ? (
        <LoadError error={error} onRetry={refetch} />
      ) : !data ? (
        <Skeleton className="h-40" />
      ) : data.total === 0 ? (
        <EmptyState icon={ShieldCheck} compact title="No changes yet" hint="Each grant and revoke is listed here with who made it and when." />
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((c) => (
              <li key={c.id} className="grid gap-0.5 rounded-xl border bg-card px-3 py-2 text-sm">
                <span>
                  <span className="font-medium">{c.userName}</span> {c.granted ? "was made a platform admin" : "was removed as a platform admin"}
                </span>
                {c.note && <span className="break-words">{c.note}</span>}
                <span className="text-xs text-muted-foreground">
                  {c.actorName ?? "A removed person"} · {formatDateTime(c.createdAt)}
                </span>
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
        </>
      )}
    </section>
  );
}
