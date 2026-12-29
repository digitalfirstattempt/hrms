"use client";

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
import { useCancelVendorCover, useCreateVendorCover, useVendorCovers, useVendorRecruiterOptions, type Vendor, type VendorCover } from "./queries";

const STATUS_LABEL: Record<VendorCover["status"], string> = {
  PENDING: "Starts later",
  ACTIVE: "Covering now",
  ENDED: "Ended",
  CANCELLED: "Cancelled",
};

/**
 * Who covers the vendor's recruiter, until when (T-2315, D-22315, Excel FLOW-052). For the Owner and Managers: another
 * recruiter is the vendor's mapped recruiter between two days and it goes back the day after. `canSet` shows the Cover
 * action (a live vendor that has a recruiter); Cancel shows on a waiting or running cover and the API decides who may end it.
 */
export function VendorCovers({ vendor, canSet }: { vendor: Vendor; canSet: boolean }) {
  const canCover = useCan("vendor_covers", "create") && canSet;
  const canEnd = useCan("vendor_covers", "delete");
  const [page, setPage] = useState(1);
  const { data, isPending, error, refetch } = useVendorCovers(vendor.id, page);
  const cancel = useCancelVendorCover(vendor.id);
  const [creating, setCreating] = useState(false);

  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (isPending) return <Skeleton className="h-16" />;
  if (!canCover && data.items.length === 0) return null;
  const open = data.items.some((c) => c.status === "PENDING" || c.status === "ACTIVE");

  return (
    <section aria-labelledby="vendor-covers-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="vendor-covers-heading" className="text-overline text-muted-foreground uppercase">
          Recruiter cover
        </h3>
        {canCover && !open && (
          <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
            <Plus /> Cover
          </Button>
        )}
      </div>
      {data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          No one is covering this vendor&apos;s recruiter. A cover maps the vendor to another recruiter for a few days.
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
      {creating && <VendorCoverDialog vendor={vendor} onClose={() => setCreating(false)} />}
    </section>
  );
}

function VendorCoverDialog({ vendor, onClose }: { vendor: Vendor; onClose: () => void }) {
  const create = useCreateVendorCover(vendor.id);
  const recruiters = useVendorRecruiterOptions();
  const error = recruiters.error;
  const today = todayInIndia();
  const [toUserId, setToUserId] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const options = recruiters.data?.items.filter((o) => o.recruiter.id !== vendor.recruiter?.id) ?? [];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!toUserId) return;
    create.mutate(
      { toUserId, startsOn, endsOn },
      {
        onSuccess: (cover) => {
          toast.success(`${cover.toUser.name} covers ${vendor.name}.`);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cover the recruiter of {vendor.name}</DialogTitle>
          <DialogDescription>
            The recruiter you choose is this vendor&apos;s recruiter from the first day, and {vendor.recruiter?.name} gets it back the day after the last day. Both are told when it starts and ends.
          </DialogDescription>
        </DialogHeader>
        <Form error={create.error} onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Field id="toUserId" label="Recruiter who covers" required error={error ? errorMessage(error) : undefined}>
            <Select value={toUserId} onValueChange={setToUserId}>
              <SelectTrigger id="toUserId" className="w-full">
                <SelectValue placeholder={recruiters.data ? "Choose a recruiter" : "Loading…"} />
              </SelectTrigger>
              <SelectContent>
                {options.map((o) => (
                  <SelectItem key={o.recruiter.id} value={o.recruiter.id}>
                    {o.recruiter.name}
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
