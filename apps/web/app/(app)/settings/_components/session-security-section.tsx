"use client";

import { DEFAULT_PAGE_SIZE, isOwner } from "@fa/shared";
import { Laptop, LogOut, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import {
  useDeviceSessions,
  useLoginRecords,
  useRevokeDevice,
  useRevokeOtherDevices,
  type DeviceSession,
  type LoginRecord,
  type LoginResult,
} from "./session-security-queries";

const RESULT_LABEL: Record<LoginResult, string> = { SUCCESS: "Signed in", WRONG_PASSWORD: "Wrong password", OUTSIDE_SHIFT: "Outside shift" };
const RESULT_TONE: Record<LoginResult, Tone> = { SUCCESS: "success", WRONG_PASSWORD: "danger", OUTSIDE_SHIFT: "warning" };
const RESULT_FILTERS: readonly { value: LoginResult | null; label: string }[] = [
  { value: null, label: "All" },
  { value: "SUCCESS", label: "Signed in" },
  { value: "WRONG_PASSWORD", label: "Wrong password" },
  { value: "OUTSIDE_SHIFT", label: "Outside shift" },
];

/**
 * "Sessions and sign-ins" (T-867, F-134, D-174, D-175): the devices signed in as this person with a way to sign one
 * out, and the record of sign-in attempts. The Owner can switch the record to everyone's. The API decides who sees what.
 */
export function SessionSecuritySection() {
  return (
    <section aria-labelledby="session-security-heading" className="grid gap-6">
      <div>
        <h2 id="session-security-heading" className="text-xl font-semibold tracking-tight">
          Devices and sign-ins
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Where you are signed in, and every attempt to sign in as you. Sign out a device you do not recognise, then change your password.
        </p>
      </div>
      <DevicesCard />
      <RecordsCard />
    </section>
  );
}

function DevicesCard() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useDeviceSessions(page, DEFAULT_PAGE_SIZE);
  const [target, setTarget] = useState<DeviceSession | "others" | null>(null);
  const revoke = useRevokeDevice();
  const revokeOthers = useRevokeOtherDevices();
  const pending = revoke.isPending || revokeOthers.isPending;

  const done = (message: string) => ({
    onSuccess: () => {
      toast.success(message);
      setTarget(null);
    },
    onError: (err: unknown) => toast.error(errorMessage(err)),
  });
  const onConfirm = () => {
    if (target === "others") revokeOthers.mutate(undefined, done("Other devices signed out."));
    else if (target) revoke.mutate(target.id, done("Device signed out."));
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Signed-in devices</h3>
        <Button variant="outline" size="sm" onClick={() => setTarget("others")} disabled={!data || data.total < 2}>
          <LogOut /> Sign out other devices
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-20 rounded-xl" aria-busy="true" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Laptop} title="No devices" hint="Devices you sign in on appear here." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((device) => (
              <li key={device.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="break-words">{device.userAgent || "Unknown device"}</span>
                    {device.current ? <StatusBadge tone="primary">This device</StatusBadge> : null}
                  </p>
                  <p className="tabular text-sm text-muted-foreground">
                    {device.ip || "Unknown address"} · signed in {formatDateTimeWithYear(device.createdAt)} · last active {formatDateTimeWithYear(device.lastSeenAt)}
                  </p>
                </div>
                {device.current ? null : (
                  <Button variant="outline" size="sm" onClick={() => setTarget(device)} aria-label={`Sign out ${device.userAgent || "unknown device"}`}>
                    <LogOut /> Sign out
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
      <ArchiveDialog
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title={target === "others" ? "Sign out every other device?" : "Sign out this device?"}
        description={target === "others" ? "Every device except this one is signed out now and must sign in again." : "It is signed out now and must sign in again."}
        confirmLabel="Sign out"
        pendingLabel="Signing out…"
        pending={pending}
        onConfirm={onConfirm}
      />
    </div>
  );
}

function RecordsCard() {
  const { role } = useCurrentUser();
  const owner = isOwner(role);
  const [everyone, setEveryone] = useState(false);
  const [result, setResult] = useState<LoginResult | null>(null);
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useLoginRecords({ everyone: owner && everyone, result, page, pageSize: DEFAULT_PAGE_SIZE });
  const shows = owner && everyone;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Sign-in history</h3>
        {owner ? (
          <div role="group" aria-label="Whose sign-ins" className="flex gap-2">
            <Button variant={everyone ? "outline" : "default"} size="sm" aria-pressed={!everyone} onClick={() => { setEveryone(false); setPage(1); }}>
              Mine
            </Button>
            <Button variant={everyone ? "default" : "outline"} size="sm" aria-pressed={everyone} onClick={() => { setEveryone(true); setPage(1); }}>
              Everyone
            </Button>
          </div>
        ) : null}
      </div>
      <div role="group" aria-label="Filter by result" className="flex flex-wrap gap-2">
        {RESULT_FILTERS.map((filter) => (
          <Button
            key={filter.label}
            variant={result === filter.value ? "default" : "outline"}
            size="sm"
            aria-pressed={result === filter.value}
            onClick={() => { setResult(filter.value); setPage(1); }}
          >
            {filter.label}
          </Button>
        ))}
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-20 rounded-xl" aria-busy="true" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="No sign-ins" hint="Sign-in attempts appear here." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((record) => (
              <RecordRow key={record.id} record={record} showWho={shows} />
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
    </div>
  );
}

function RecordRow({ record, showWho }: { record: LoginRecord; showWho: boolean }) {
  return (
    <li className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <StatusBadge tone={RESULT_TONE[record.result]}>{RESULT_LABEL[record.result]}</StatusBadge>
          {showWho ? <span className="break-all">{record.userName ? `${record.userName} · ${record.email}` : `${record.email} (no such person)`}</span> : null}
        </p>
        <p className="break-words text-sm text-muted-foreground">{record.userAgent || "Unknown device"}</p>
      </div>
      <p className="tabular shrink-0 text-sm text-muted-foreground">
        {record.ip || "Unknown address"} · {formatDateTimeWithYear(record.createdAt)}
      </p>
    </li>
  );
}
