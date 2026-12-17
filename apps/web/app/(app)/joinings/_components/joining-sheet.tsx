"use client";

import { JOINING_EMPLOYEE_CODE_MAX, canScheduleJoining } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { SubmissionPicker } from "@/components/patterns/submission-picker";
import { ChangeLog } from "@/components/patterns/change-log";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { JoiningPayouts } from "./joining-payouts";
import { JoiningRemarksSection, JoiningStatusSection } from "./joining-status";
import { useJoiningChanges, useMoveJoining, useScheduleJoining, type Joining } from "./queries";
import { joiningTermsLine } from "./views";

/** "Schedule joining" for a selected candidate (no `joining`), or move an existing joining date. */
export function JoiningSheet({ open, onOpenChange, joining }: { open: boolean; onOpenChange: (open: boolean) => void; joining?: Joining }) {
  const me = useCurrentUser();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>{joining ? `Joining: ${joining.submission.candidate.name}` : "Schedule joining"}</SheetTitle>
          <SheetDescription>
            {joining ? "Set the status, move the joining date, or enter the offered CTC, last working day and EMP ID. Every date change is kept below." : "Only candidates at Selected can be given a joining date. Mark them Joined from the pipeline once they join."}
          </SheetDescription>
        </SheetHeader>
        {open && (
          <JoiningForm
            joining={joining}
            onDone={() => onOpenChange(false)}
            before={
              joining && (
                // The status and remark sections are forms of their own, so they sit beside the joining form, not in it.
                <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
                  {canScheduleJoining(me.role) && <JoiningStatusSection joining={joining} onDone={() => onOpenChange(false)} />}
                  {canScheduleJoining(me.role) && <JoiningRemarksSection joining={joining} onDone={() => onOpenChange(false)} />}
                  <JoiningPayouts id={joining.id} hasVendor={joining.vendor !== null} />
                </div>
              )
            }
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The joining date form. `before` (the status, remarks and payouts of an existing joining) scrolls with it, above it. */
function JoiningForm({ joining, onDone, before }: { joining?: Joining; onDone: () => void; before?: React.ReactNode }) {
  const schedule = useScheduleJoining();
  const move = useMoveJoining();
  const [submissionId, setSubmissionId] = useState("");
  const [pickError, setPickError] = useState<string | null>(null);
  const [ctcError, setCtcError] = useState<string | null>(null);
  const [takeHomeError, setTakeHomeError] = useState<string | null>(null);
  const mutation = joining ? move : schedule;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const joiningDate = text("joiningDate");
    const note = text("note") || null;
    // The offered CTC, in rupees on screen and paise to the API; empty = not known (T-702, D-100).
    const annualCtcPaise = rupeeInputToPaise(text("annualCtc"));
    if (annualCtcPaise === undefined) {
      setCtcError("Enter the CTC in rupees, such as 6,00,000.");
      return;
    }
    setCtcError(null);
    // The offered monthly take-home, for a client whose fee is a share of it (T-1797, D-2230).
    const monthlyTakeHomePaise = rupeeInputToPaise(text("monthlyTakeHome"));
    if (monthlyTakeHomePaise === undefined) {
      setTakeHomeError("Enter the take-home in rupees, such as 40,000.");
      return;
    }
    setTakeHomeError(null);
    if (joining) {
      move.mutate(
        {
          id: joining.id,
          // A blank EMP ID clears it (T-2361).
          body: { joiningDate, note, annualCtcPaise, monthlyTakeHomePaise, lastWorkingDay: text("lastWorkingDay") || null, employeeCode: text("employeeCode") || null },
        },
        {
          onSuccess: () => {
            toast.success("Joining saved.");
            onDone();
          },
        },
      );
      return;
    }
    if (!submissionId) {
      setPickError("Choose a candidate.");
      return;
    }
    schedule.mutate(
      { submissionId, joiningDate, note, annualCtcPaise, monthlyTakeHomePaise },
      {
        onSuccess: () => {
          toast.success("Joining scheduled.");
          onDone();
        },
      },
    );
  };

  // The replacement period and payment days (T-2464), when the API sends them to the role.
  const terms = joining ? joiningTermsLine(joining) : null;
  return (
    <>
      <SheetBody>
        {before}
        <Form id="joining-form" error={mutation.error} className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2" onSubmit={onSubmit} aria-describedby={mutation.isError ? "joining-error" : undefined}>
          {!joining && (
            <div className="sm:col-span-2">
              <Field id="candidate-search" name="submissionId" label="Selected candidate" required error={pickError}>
                <SubmissionPicker
                  id="candidate-search"
                  error={pickError}
                  stage="SELECTED"
                  value={submissionId}
                  onChange={(id) => {
                    setSubmissionId(id);
                    setPickError(null);
                  }}
                />
              </Field>
            </div>
          )}
          <Field
            id="joiningDate"
            label="Joining date"
            required
            hint={joining ? `Billing matures on ${formatBusinessDate(joining.maturesOn)} (${joining.billingDays} billing days). A new joining date moves it.` : undefined}
          >
            <Input id="joiningDate" name="joiningDate" type="date" required defaultValue={joining?.joiningDate ?? todayInIndia()} />
          </Field>
          {terms && <p className="text-sm text-muted-foreground sm:col-span-2">{terms}</p>}
          <Field
            id="annualCtc"
            name="annualCtcPaise"
            label="Offered CTC (₹ a year)"
            error={ctcError}
            hint="Needed before the candidate can be marked Joined when their vendor is paid a percentage of CTC."
          >
            <Input
              id="annualCtc"
              name="annualCtc"
              inputMode="decimal"
              defaultValue={joining?.annualCtcPaise != null ? paiseToRupeeInput(joining.annualCtcPaise) : ""}
              placeholder="600000"
              autoComplete="off"
              className="tabular"
            />
          </Field>
          <Field
            id="monthlyTakeHome"
            name="monthlyTakeHomePaise"
            label="Offered take-home (₹ a month)"
            error={takeHomeError}
            hint="Needed to invoice a client whose fee is a percentage of take-home."
          >
            <Input
              id="monthlyTakeHome"
              name="monthlyTakeHome"
              inputMode="decimal"
              defaultValue={joining?.monthlyTakeHomePaise != null ? paiseToRupeeInput(joining.monthlyTakeHomePaise) : ""}
              placeholder="40000"
              autoComplete="off"
              className="tabular"
            />
          </Field>
          {joining && (
            <Field id="lastWorkingDay" label="Last working day" hint="The last day at the old employer, if they serve notice. Not after the joining date.">
              <Input id="lastWorkingDay" name="lastWorkingDay" type="date" defaultValue={joining.lastWorkingDay ?? ""} />
            </Field>
          )}
          {joining && (
            <Field id="employeeCode" label="EMP ID" hint="The client's employee ID for the joiner. Leave it blank to clear it.">
              <Input id="employeeCode" name="employeeCode" maxLength={JOINING_EMPLOYEE_CODE_MAX} autoComplete="off" className="font-mono" defaultValue={joining.employeeCode ?? ""} />
            </Field>
          )}
          <Field id="note" label={joining ? "Reason for the change" : "Note"}>
            <Input id="note" name="note" maxLength={500} autoComplete="off" />
          </Field>
          <div className="empty:hidden sm:col-span-2">
            <FormErrorNote id="joining-error" />
          </div>
        </Form>
        {joining && <JoiningHistory id={joining.id} />}
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" form="joining-form" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : joining ? "Save changes" : "Schedule joining"}
        </Button>
      </SheetFooter>
    </>
  );
}

/** Who set or moved this joining date, newest first. */
function JoiningHistory({ id }: { id: string }) {
  const { data, isPending, error } = useJoiningChanges(id);
  return (
    <ChangeLog data={data} isPending={isPending} error={error}>
      {(change) => (
        <span className="tabular font-medium">
          {change.fromDate ? `${formatBusinessDate(change.fromDate)} → ` : ""}
          {formatBusinessDate(change.toDate)}
        </span>
      )}
    </ChangeLog>
  );
}
