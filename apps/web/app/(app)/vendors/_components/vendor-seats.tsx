"use client";

import { KeyRound, Power, PowerOff, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { generatePassword } from "./format";
import { useResetVendorSeat, useSwitchVendorSeat, useVendorSeatEvents, useVendorSeats, type Vendor, type VendorSeat, type VendorSeatEvent } from "./queries";

const EVENT_LABEL: Record<VendorSeatEvent["kind"], string> = {
  CREATED: "added the seat",
  PASSWORD_RESET: "reset the password of",
  DISABLED: "switched off",
  ENABLED: "switched on",
  CAP_CHANGED: "changed the submission limit of",
};

/**
 * The vendor's recruiter seats (T-1140, F-153, D-430 to D-432), in the vendor's detail sheet. The vendor's main login
 * makes the seats in its portal; staff only see them, switch one off or on and reset its password (`canWrite`: Owner
 * and Managers of the vendor). Both end the seat's open sessions. The password is shown only while it is typed or
 * generated, like the vendor login's.
 */
export function VendorSeats({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const canChange = useCan("vendor_logins", "edit") && canWrite;
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useVendorSeats(vendor.id, page);
  useClampPage(data, setPage);
  const [resetting, setResetting] = useState<VendorSeat | null>(null);
  const [switching, setSwitching] = useState<VendorSeat | null>(null);
  const change = useSwitchVendorSeat(vendor.id);

  const switchSeat = (seat: VendorSeat, off: boolean, onDone?: () => void) =>
    change.mutate(
      { seatId: seat.id, off },
      {
        onSuccess: () => {
          toast.success(off ? `${seat.name} is switched off and signed out.` : `${seat.name} is switched on.`);
          onDone?.();
        },
        onError: (e) => {
          toast.error(errorMessage(e));
          onDone?.();
        },
      },
    );

  return (
    <section aria-labelledby="vendor-seats-heading" className="grid gap-3">
      <h3 id="vendor-seats-heading" className="text-sm font-semibold">
        Recruiter seats{data && data.total > 0 ? ` (${data.total})` : ""}
      </h3>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">
          No seats yet. The vendor&apos;s main login adds recruiters in its portal; each sees only the candidates it adds.
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((seat) => (
              <li key={seat.id} className="grid gap-1 rounded-md border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{seat.name}</span>
                  <StatusBadge tone={seat.disabled ? "danger" : "success"}>{seat.disabled ? "Switched off" : "Active"}</StatusBadge>
                </div>
                <p className="text-xs break-all text-muted-foreground">{seat.email}</p>
                <p className="text-xs text-muted-foreground">
                  <span className="tabular">{seat.submissionsCount}</span> {seat.submissionsCount === 1 ? "candidate" : "candidates"} · <span className="tabular">{seat.openSubmissions}</span> open{seat.maxOpenSubmissions !== null ? ` of ${seat.maxOpenSubmissions}` : ""} · Added {formatDateTime(seat.createdAt)}
                </p>
                {canChange && (
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setResetting(seat)}>
                      <KeyRound /> Reset password
                    </Button>
                    {seat.disabled ? (
                      <Button type="button" variant="outline" size="sm" disabled={change.isPending} onClick={() => switchSeat(seat, false)}>
                        <Power /> Switch on
                      </Button>
                    ) : (
                      <Button type="button" variant="outline" size="sm" onClick={() => setSwitching(seat)}>
                        <PowerOff /> Switch off
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          <SeatHistory vendorId={vendor.id} />
        </>
      )}
      <Dialog open={resetting !== null} onOpenChange={(open) => !open && setResetting(null)}>
        <DialogContent>{resetting && <ResetForm key={resetting.id} vendorId={vendor.id} seat={resetting} onDone={() => setResetting(null)} />}</DialogContent>
      </Dialog>
      <ArchiveDialog
        open={switching !== null}
        onOpenChange={(open) => !open && setSwitching(null)}
        title={`Switch off ${switching?.name ?? "this seat"}?`}
        description="The recruiter is signed out at once and cannot sign in until you switch the seat on. The candidates it added stay with the vendor."
        confirmLabel="Switch off"
        pendingLabel="Switching off…"
        pending={change.isPending}
        onConfirm={() => switching && switchSeat(switching, true, () => setSwitching(null))}
      />
    </section>
  );
}

/** Who did what to which seat, newest first (`GET /vendors/:id/seats/events`). Shows nothing until there is a row. */
function SeatHistory({ vendorId }: { vendorId: string }) {
  const [page, setPage] = useState(1);
  const { data, error } = useVendorSeatEvents(vendorId, page);
  useClampPage(data, setPage);
  if (error) return <LoadError error={error} compact />;
  if (!data || data.total === 0) return null;
  return (
    <section aria-label="Seat history" className="grid gap-2">
      <h4 className="text-overline text-muted-foreground uppercase">Seat history</h4>
      <ul className="grid gap-2">
        {data.items.map((event) => (
          <li key={event.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs break-words">
            <span>
              <span className="font-medium">{event.actorName}</span> {event.actorKind === "VENDOR" && <span className="text-muted-foreground">(vendor) </span>}
              {EVENT_LABEL[event.kind]} <span className="font-medium">{event.seatName}</span>
            </span>
            <span className="text-muted-foreground">{formatDateTime(event.createdAt)}</span>
          </li>
        ))}
      </ul>
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
    </section>
  );
}

function ResetForm({ vendorId, seat, onDone }: { vendorId: string; seat: VendorSeat; onDone: () => void }) {
  const reset = useResetVendorSeat(vendorId);
  const [password, setPassword] = useState(() => generatePassword());
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    reset.mutate(
      { seatId: seat.id, password },
      {
        onSuccess: () => {
          toast.success(`Password reset for ${seat.name}. Share the new password with the recruiter.`);
          onDone();
        },
      },
    );
  };
  return (
    <Form error={reset.error} onSubmit={onSubmit} className="grid gap-3">
      <DialogHeader>
        <DialogTitle>Reset password for {seat.name}</DialogTitle>
        <DialogDescription>The recruiter is signed out of every open session.</DialogDescription>
      </DialogHeader>
      <Field id="seat-password" name="password" label="New password" required>
        <div className="flex gap-2">
          <Input
            id="seat-password"
            name="password"
            required
            minLength={8}
            maxLength={256}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
          <Button type="button" variant="outline" size="icon" aria-label="Generate a password" onClick={() => setPassword(generatePassword())}>
            <RefreshCw />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">At least 8 characters. Copy it before you save: it cannot be shown again.</p>
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={reset.isPending}>
          {reset.isPending ? "Saving…" : "Reset password"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
