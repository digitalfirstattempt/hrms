"use client";

import { useState } from "react";
import { AGENCY_ACCESS_STATE_LABEL, SUBSCRIPTION_STATUS_LABEL, type AgencyAccessState } from "@fa/shared";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { CUSTOMER_AGENCIES_NOTE } from "@/lib/platform-agencies";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { Input } from "@/components/ui/input";
import { usePlatformAccessStep, usePlatformPeriodStep, usePlatformSubscriptions, type PlatformSubscription } from "./queries";

const ACCESS_TONE: Record<AgencyAccessState, Tone> = { FULL: "success", GRACE: "warning", RESTRICTED: "danger", SUSPENDED: "danger" };

type PeriodStep = { agency: PlatformSubscription; step: "extend-trial" | "grant-comp" };
type Step = { agency: PlatformSubscription; step: "suspend" | "reactivate" };

/**
 * Platform operator's view of every agency's access state, with an explicit Suspend and Reactivate (T-826, F-093, D-750).
 * Shown only to the Owner of the platform agency; the API answers 403 to anyone else.
 */
export function PlatformAgencies() {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [step, setStep] = useState<Step | null>(null);
  const [period, setPeriod] = useState<PeriodStep | null>(null);
  const { data, error, refetch, isFetching } = usePlatformSubscriptions(page, q);
  useClampPage(data, setPage);
  return (
    <section aria-labelledby="platform-agencies-heading" className="grid gap-3">
      <h2 id="platform-agencies-heading" className="text-xl font-semibold tracking-tight">
        Agencies
      </h2>
      <p className="text-sm text-muted-foreground">{CUSTOMER_AGENCIES_NOTE}</p>
      <SearchBox
        value={q}
        onSearch={(value) => {
          setQ(value);
          setPage(1);
        }}
        placeholder="Search agencies"
        label="Search agencies"
      />
      {error ? (
        <LoadError error={error} compact onRetry={refetch} />
      ) : !data ? (
        <Skeleton className="h-24" />
      ) : data.total === 0 ? (
        <p className="text-sm text-muted-foreground">No agencies yet.</p>
      ) : (
        <>
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead>Agency</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Period ends</TableHead>
                <TableHead>Access</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.agencyId}>
                  <TableCell className="font-medium">{row.agencyName}</TableCell>
                  <TableCell>
                    {row.planName} · {SUBSCRIPTION_STATUS_LABEL[row.status]}
                  </TableCell>
                  <TableCell className="tabular">{formatBusinessDate(kolkataDay(row.currentPeriodEnd))}</TableCell>
                  <TableCell>
                    <StatusBadge tone={ACCESS_TONE[row.access]}>{AGENCY_ACCESS_STATE_LABEL[row.access]}</StatusBadge>
                    {row.suspendedByPlatform && <span className="ml-2 text-xs text-muted-foreground">by the platform</span>}
                  </TableCell>
                  <TableCell className="text-right">
                    {row.status === "TRIALING" && (
                      <Button size="sm" variant="outline" onClick={() => setPeriod({ agency: row, step: "extend-trial" })}>
                        Extend trial
                      </Button>
                    )}
                    {row.status === "ACTIVE" && (
                      <Button size="sm" variant="outline" onClick={() => setPeriod({ agency: row, step: "grant-comp" })}>
                        Free days
                      </Button>
                    )}
                    {row.suspendedByPlatform || row.access === "RESTRICTED" || row.access === "SUSPENDED" ? (
                      <Button size="sm" variant="outline" onClick={() => setStep({ agency: row, step: "reactivate" })}>
                        Reactivate
                      </Button>
                    ) : null}
                    {!row.suspendedByPlatform && (
                      <Button size="sm" variant="ghost" onClick={() => setStep({ agency: row, step: "suspend" })}>
                        Suspend
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
      <StepDialog step={step} onClose={() => setStep(null)} />
      <PeriodDialog step={period} onClose={() => setPeriod(null)} />
    </section>
  );
}

function StepDialog({ step, onClose }: { step: Step | null; onClose: () => void }) {
  const action = usePlatformAccessStep();
  const suspend = step?.step === "suspend";
  const close = () => {
    action.reset();
    onClose();
  };
  return (
    <Dialog open={step !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        {step && (
          <Form
            error={action.error}
            onSubmit={(event) => {
              event.preventDefault();
              const text = String(new FormData(event.currentTarget).get("text") ?? "");
              action.mutate(
                { agencyId: step.agency.agencyId, step: step.step, text },
                {
                  onSuccess: () => {
                    toast.success(suspend ? "Agency suspended." : "Agency reactivated.");
                    close();
                  },
                },
              );
            }}
          >
            <DialogHeader>
              <DialogTitle>{suspend ? `Suspend ${step.agency.agencyName}?` : `Reactivate ${step.agency.agencyName}?`}</DialogTitle>
              <DialogDescription>
                {suspend
                  ? "Everyone in the agency is blocked except on Subscription and Support. Choosing a plan does not lift it; you reactivate it here."
                  : "Full access returns. An agency whose plan has ended gets a fresh grace period."}
              </DialogDescription>
            </DialogHeader>
            <Field id="platform-step-text" name={suspend ? "reason" : "note"} label={suspend ? "Reason" : "Note"} required={suspend}>
              <Textarea id="platform-step-text" name="text" rows={3} required={suspend} maxLength={500} />
            </Field>
            <FormErrorNote />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                Back
              </Button>
              <Button type="submit" variant={suspend ? "destructive" : "default"} disabled={action.isPending}>
                {action.isPending ? "Saving…" : suspend ? "Suspend" : "Reactivate"}
              </Button>
            </DialogFooter>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PeriodDialog({ step, onClose }: { step: PeriodStep | null; onClose: () => void }) {
  const action = usePlatformPeriodStep();
  const trial = step?.step === "extend-trial";
  const close = () => {
    action.reset();
    onClose();
  };
  return (
    <Dialog open={step !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        {step && (
          <Form
            error={action.error}
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              action.mutate(
                { agencyId: step.agency.agencyId, step: step.step, days: Number(data.get("days")), text: String(data.get("text") ?? "") },
                {
                  onSuccess: () => {
                    toast.success(trial ? "Trial extended." : "Free days added.");
                    close();
                  },
                },
              );
            }}
          >
            <DialogHeader>
              <DialogTitle>{trial ? `Extend the trial of ${step.agency.agencyName}` : `Give ${step.agency.agencyName} free days`}</DialogTitle>
              <DialogDescription>
                {trial
                  ? "The trial ends later by this many days. It is recorded in the subscription history."
                  : "The paid period ends later by this many days and nothing is billed for them. It is recorded in the subscription history."}
              </DialogDescription>
            </DialogHeader>
            <Field id="platform-period-days" name="days" label="Days" required>
              <Input id="platform-period-days" name="days" type="number" min={1} step={1} required className="tabular" />
            </Field>
            <Field id="platform-period-text" name={trial ? "note" : "reason"} label={trial ? "Note" : "Reason"} required={!trial}>
              <Textarea id="platform-period-text" name="text" rows={3} required={!trial} maxLength={500} />
            </Field>
            <FormErrorNote />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                Back
              </Button>
              <Button type="submit" disabled={action.isPending}>
                {action.isPending ? "Saving…" : trial ? "Extend trial" : "Add free days"}
              </Button>
            </DialogFooter>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}
