"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { DecisionDialog, type DecisionAction } from "@/components/patterns/decision-dialog";
import { DetailList } from "@/components/patterns/detail-list";
import { Field } from "@/components/patterns/field";
import { StatusTimeline } from "@/components/patterns/status-timeline";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatRelativeTime } from "@/lib/datetime";

const RECRUITERS = [
  { id: "r1", name: "Deepa" },
  { id: "r2", name: "Deepa (Pune desk)" },
];

const MINUTE = 60_000;

/**
 * The feedback kit on /design (T-2387, D-22387): PT-10 confirm and decision dialogs, PT-13 status timeline and the
 * PT-14 relative times, and a detail dialog with `DetailList` groups (D-22500). Nothing here calls the API; a confirm
 * just closes the dialog.
 */
export function FeedbackKit() {
  const [confirm, setConfirm] = useState(false);
  const [detail, setDetail] = useState(false);
  const [decision, setDecision] = useState<DecisionAction | null>(null);
  const [blocked, setBlocked] = useState(true);
  const [recruiter, setRecruiter] = useState("");
  const [now] = useState(() => Date.now());

  const steps = [
    { id: "submitted", label: "Registration submitted", state: "done" as const, at: new Date(now - 2 * 86_400_000).toISOString(), by: "Deepa" },
    { id: "review", label: "Documents under review", state: "current" as const, at: new Date(now - 3 * 3_600_000).toISOString(), by: "Deepa" },
    { id: "approved", label: "Approved", state: "upcoming" as const },
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="grid content-start gap-3 rounded-xl border bg-card p-4">
        <h3 className="text-base font-semibold">Dialogs (PT-10)</h3>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setConfirm(true)}>
            Confirm
          </Button>
          <Button variant="outline" onClick={() => setDecision("approve")}>
            Approve
          </Button>
          <Button variant="outline" onClick={() => setDecision("reject")}>
            Reject
          </Button>
          <Button variant="outline" onClick={() => setDecision("request-changes")}>
            Request changes
          </Button>
          <Button variant="outline" onClick={() => setDetail(true)}>
            Detail dialog
          </Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={blocked} onChange={(e) => setBlocked(e.target.checked)} />
          Show the KYC blocker on Approve
        </label>
        <h3 className="pt-2 text-base font-semibold">Relative time (PT-14)</h3>
        <ul className="grid gap-1 text-sm text-muted-foreground">
          {[0, 4 * MINUTE, 2 * 60 * MINUTE, 3 * 24 * 60 * MINUTE, 9 * 24 * 60 * MINUTE].map((ago) => (
            <li key={ago}>{formatRelativeTime(new Date(now - ago).toISOString(), new Date(now))}</li>
          ))}
        </ul>
      </div>

      <div className="rounded-xl border bg-card p-4">
        <StatusTimeline
          status={{ label: "Under review", tone: "warning" }}
          steps={steps}
          note="You get an email and a notice here when the status changes."
          nextSteps="We check your documents within two working days."
        />
      </div>

      <Sheet open={detail} onOpenChange={setDetail}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle>Deepa Textiles</SheetTitle>
            <SheetDescription>Textiles · Pune</SheetDescription>
          </SheetHeader>
          <SheetBody>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6 rounded-lg border p-4">
              <DetailList
                title="Overview"
                items={[
                  { label: "Manager", value: "Deepa" },
                  { label: "Industry", value: "Textiles" },
                  { label: "Onboarding owner", value: null },
                  { label: "Target joinings", value: 0 },
                ]}
              />
              <DetailList
                title="Billing"
                items={[
                  { label: "GSTIN", value: "27ABCDE1234F1Z5", mono: true },
                  { label: "Payment days", value: 30 },
                  { label: "Billing address", value: "7 Sample Lane, Pune, Maharashtra 411002", wide: true },
                ]}
              />
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDetail(false)}>
              Close
            </Button>
            <Button onClick={() => setDetail(false)}>Edit</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        description="The requirement goes to the Owner for approval and you cannot edit it until then."
        confirmLabel="Submit for approval"
        pending={false}
        onConfirm={() => setConfirm(false)}
      />
      <DecisionDialog
        open={decision !== null}
        onOpenChange={(open) => !open && setDecision(null)}
        action={decision ?? "approve"}
        name="Career Hollic"
        description={
          decision === "approve"
            ? "The vendor can sign in, see shared requirements and submit candidates."
            : "The vendor is told the reason and can correct the registration."
        }
        blocker={decision === "approve" && blocked ? "KYC is not fully verified yet (PAN pending). Approval will be refused until then." : null}
        ready={decision !== "approve" || recruiter !== ""}
        remarks
        pending={false}
        error={null}
        onSubmit={() => setDecision(null)}
      >
        {decision === "approve" && (
          <Field id="decision-recruiter" label="Assign a recruiter" required>
            <Select value={recruiter} onValueChange={setRecruiter}>
              <SelectTrigger id="decision-recruiter" className="w-full">
                <SelectValue placeholder="Choose a recruiter" />
              </SelectTrigger>
              <SelectContent>
                {RECRUITERS.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
      </DecisionDialog>
    </div>
  );
}
