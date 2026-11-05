"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { Link2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useOnboardingInvites, useRevokeOnboardingInvite, type OnboardingInvite } from "./onboarding-queries";

const ALL = "all";
const STATES = ["OPEN", "USED", "EXPIRED", "REVOKED"] as const;
const STATE_LABEL: Record<OnboardingInvite["state"], string> = { OPEN: "Open", USED: "Used", EXPIRED: "Expired", REVOKED: "Revoked" };
const STATE_TONE: Record<OnboardingInvite["state"], Tone> = { OPEN: "info", USED: "success", EXPIRED: "neutral", REVOKED: "danger" };

/** The links staff issued. The secret part of a link is never shown again after it is made. */
export function OnboardingInvites() {
  const { searchParams, page, setParams } = useListParams();
  const state = STATES.find((s) => s === searchParams.get("state"));
  const { data, isPending, error, isFetching } = useOnboardingInvites({ state, page, pageSize: DEFAULT_PAGE_SIZE }, true);
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const [revoking, setRevoking] = useState<OnboardingInvite | null>(null);
  const revoke = useRevokeOnboardingInvite();

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Select value={state ?? ALL} onValueChange={(v) => setParams({ state: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Filter by link state">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All links</SelectItem>
            {STATES.map((s) => (
              <SelectItem key={s} value={s}>
                {STATE_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={Link2} title={state ? "No links in this state" : "No links yet"} hint="Create one with New link." />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">For</TableHead>
                <TableHead className="text-overline uppercase">State</TableHead>
                <TableHead className="hidden text-overline uppercase sm:table-cell">Expires</TableHead>
                <TableHead className="hidden text-overline uppercase lg:table-cell">Created</TableHead>
                <TableHead className="w-24 text-overline uppercase">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="min-w-32 max-w-64 whitespace-normal">{i.companyHint ?? <span className="text-muted-foreground">Not named</span>}</TableCell>
                  <TableCell>
                    <StatusBadge tone={STATE_TONE[i.state]}>{STATE_LABEL[i.state]}</StatusBadge>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">{formatDateTime(i.expiresAt)}</TableCell>
                  <TableCell className="hidden whitespace-normal lg:table-cell">
                    <span className="block">{formatDateTime(i.createdAt)}</span>
                    <span className="block text-xs text-muted-foreground">by {i.createdBy.name}</span>
                  </TableCell>
                  <TableCell>
                    {i.state === "OPEN" && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setRevoking(i)} aria-label={`Revoke the link for ${i.companyHint ?? "this client"}`}>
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
      <ArchiveDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Revoke this link?"
        description="The client will no longer be able to open it. Nothing they already sent is lost."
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
