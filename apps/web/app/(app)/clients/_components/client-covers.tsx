"use client";

import { ROLE_LABEL } from "@fa/shared";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay, todayInIndia } from "@/lib/datetime";
import { useCan } from "@/lib/permissions";
import { useCancelClientCover, useClientCovers, useCoverManagers, useCreateClientCover, type Client, type ClientCover } from "./queries";

const STATUS_LABEL: Record<ClientCover["status"], string> = {
  PENDING: "Starts later",
  ACTIVE: "Covering now",
  ENDED: "Ended",
  CANCELLED: "Cancelled",
};

/**
 * Who covers the client's manager, until when (T-1901, D-2301, Excel FLOW-052). For the Owner and Managers: another Owner or
 * Manager runs the client between two days and it goes back the day after. `canSet` (the Owner, or the Manager running it)
 * shows the Cover action; Cancel shows on a waiting or running cover and the API decides who may end it.
 */
export function ClientCovers({ client, canSet }: { client: Client; canSet: boolean }) {
  const canCover = useCan("client_covers", "create") && canSet;
  const canEnd = useCan("client_covers", "delete");
  const [page, setPage] = useState(1);
  const { data, isPending, error, refetch } = useClientCovers(client.id, page);
  const cancel = useCancelClientCover(client.id);
  const [creating, setCreating] = useState(false);

  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (isPending) return <Skeleton className="h-16" />;
  if (!canCover && data.items.length === 0) return null;
  const open = data.items.some((c) => c.status === "PENDING" || c.status === "ACTIVE");

  return (
    <section aria-labelledby="client-covers-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="client-covers-heading" className="text-overline text-muted-foreground uppercase">
          Manager cover
        </h3>
        {canCover && !open && (
          <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
            <Plus /> Cover
          </Button>
        )}
      </div>
      {data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          No one is covering this client&apos;s manager. A cover hands the client to another manager for a few days.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.items.map((c) => {
            const live = c.status === "PENDING" || c.status === "ACTIVE";
            return (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {c.toUser.name} covers {c.fromUser.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatBusinessDay(c.startsOn)} to {formatBusinessDay(c.endsOn)} · {STATUS_LABEL[c.status]}
                  </p>
                </div>
                {live && canEnd && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`End cover by ${c.toUser.name}`}
                    disabled={cancel.isPending}
                    onClick={() =>
                      cancel.mutate(c.id, {
                        onSuccess: () => toast.success("Cover ended."),
                        onError: (e) => toast.error(errorMessage(e)),
                      })
                    }
                  >
                    <X />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      {creating && <ClientCoverDialog client={client} onClose={() => setCreating(false)} />}
    </section>
  );
}

function ClientCoverDialog({ client, onClose }: { client: Client; onClose: () => void }) {
  const create = useCreateClientCover(client.id);
  const { people, error } = useCoverManagers();
  const today = todayInIndia();
  const [toUserId, setToUserId] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const options = people?.filter((p) => p.id !== client.manager.id) ?? [];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!toUserId) return;
    create.mutate(
      { toUserId, startsOn, endsOn },
      {
        onSuccess: (cover) => {
          toast.success(`${cover.toUser.name} covers ${client.name}.`);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cover the manager of {client.name}</DialogTitle>
          <DialogDescription>
            The person you choose runs this client from the first day, and {client.manager.name} gets it back the day after the last day. Both are told when it starts and ends.
          </DialogDescription>
        </DialogHeader>
        <Form error={create.error} onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Field id="toUserId" label="Manager who covers" required error={error ? errorMessage(error) : undefined}>
            <Select value={toUserId} onValueChange={setToUserId}>
              <SelectTrigger id="toUserId" className="w-full">
                <SelectValue placeholder={people ? "Choose a manager" : "Loading…"} />
              </SelectTrigger>
              <SelectContent>
                {options.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} · {ROLE_LABEL[p.role]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="startsOn" label="First day" required>
              <Input id="startsOn" type="date" required min={today} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </Field>
            <Field id="endsOn" label="Last day" required>
              <Input id="endsOn" type="date" required min={startsOn} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </Field>
          </div>
          <FormErrorNote />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!toUserId || create.isPending}>
              {create.isPending ? "Saving…" : "Set up cover"}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
