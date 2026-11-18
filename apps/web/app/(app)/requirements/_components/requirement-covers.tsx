"use client";

import { ROLE_LABEL } from "@fa/shared";
import { Mail, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import type { PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay, todayInIndia } from "@/lib/datetime";
import { AssigneePicker } from "./assignee-picker";
import { useCancelCover, useCovers, useCreateCover, useSendReminder, type Requirement, type RequirementCover } from "./queries";

const STATUS_LABEL: Record<RequirementCover["status"], string> = {
  PENDING: "Starts later",
  ACTIVE: "Covering now",
  ENDED: "Ended",
  CANCELLED: "Cancelled",
};

/**
 * Who is covering whom on a requirement (T-1644, T-1710, Excel FLOW-052). Everyone who may assign reads the list; only
 * the Owner and Managers (`canSet`) see the Cover action and Cancel, because the API refuses a Team Lead (D-1731). The
 * web works out nothing: it sends the two people and two days and prints the API's answer. A cover has no length cap (D-1768).
 * The list pages on the server, newest first (T-2122); each assignee row also has its own Cover action.
 */
export function RequirementCovers({ requirement, canSet }: { requirement: Requirement; canSet: boolean }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error, refetch } = useCovers(requirement.id, page);
  const cancel = useCancelCover(requirement.id);
  const [creating, setCreating] = useState(false);

  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (isPending) return <Skeleton className="h-16" />;
  if (!canSet && data.items.length === 0) return null;

  return (
    <section aria-labelledby="covers-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="covers-heading" className="text-sm font-semibold">
        Cover
      </h3>
      {data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No one is covering anyone on this requirement.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.items.map((c) => {
            const open = c.status === "PENDING" || c.status === "ACTIVE";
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
                {canSet && open && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Cancel cover by ${c.toUser.name}`}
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
      {canSet && (
        <Button type="button" variant="outline" className="justify-self-start" onClick={() => setCreating(true)}>
          <Plus /> Cover
        </Button>
      )}
      {creating && <CoverDialog requirement={requirement} onClose={() => setCreating(false)} />}
    </section>
  );
}

/** Sets up a cover; `fromUserId` starts it on one assignee, as the Cover action on their row does (T-2122). */
export function CoverDialog({ requirement, fromUserId = "", onClose }: { requirement: Requirement; fromUserId?: string; onClose: () => void }) {
  const create = useCreateCover(requirement.id);
  const today = todayInIndia();
  const [fromId, setFromId] = useState(fromUserId);
  const [to, setTo] = useState<PickerOption | null>(null);
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const assignedIds = new Set(requirement.assignments.map((a) => a.user.id));

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!fromId || !to) return;
    create.mutate(
      { fromUserId: fromId, toUserId: to.id, startsOn, endsOn },
      {
        onSuccess: () => {
          toast.success(`${to.title} covers.`);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Set up a cover</DialogTitle>
          <DialogDescription>
            The cover takes this requirement from the first day and the original person gets it back the day after the last day. Choose one day or any length.
          </DialogDescription>
        </DialogHeader>
        <Form error={create.error} onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Field id="fromUserId" label="Person being covered" required>
            <Select value={fromId} onValueChange={setFromId}>
              <SelectTrigger id="fromUserId" className="w-full">
                <SelectValue placeholder="Choose who is away" />
              </SelectTrigger>
              <SelectContent>
                {requirement.assignments.map((a) => (
                  <SelectItem key={a.user.id} value={a.user.id}>
                    {a.user.name} · {ROLE_LABEL[a.user.role]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <AssigneePicker label="Person who covers" selected={to} onSelect={setTo} assignedIds={assignedIds} />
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
            <Button type="submit" disabled={!fromId || !to || create.isPending}>
              {create.isPending ? "Saving…" : "Set up cover"}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** The optional reminder email (T-1768, FLOW-052). Shown only to someone assigned to the requirement now; the API checks it again. */
export function RequirementReminderButton({ requirementId }: { requirementId: string }) {
  const send = useSendReminder(requirementId);
  return (
    <Button
      type="button"
      variant="outline"
      className="justify-self-start"
      disabled={send.isPending}
      onClick={() =>
        send.mutate(undefined, {
          onSuccess: (r) => toast.success(`Reminder sent to ${r.recipients} ${r.recipients === 1 ? "address" : "addresses"}.`),
          onError: (e) => toast.error(errorMessage(e)),
        })
      }
    >
      <Mail /> {send.isPending ? "Sending…" : "Email a reminder"}
    </Button>
  );
}
