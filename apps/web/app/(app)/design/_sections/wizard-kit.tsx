"use client";

import { Briefcase, ClipboardCheck, ClipboardList, UserRound } from "lucide-react";
import { useState } from "react";
import { HelperPanel } from "@/components/patterns/helper-panel";
import { PinnedRecordCard } from "@/components/patterns/pinned-record-card";
import { ReviewCards } from "@/components/patterns/review-cards";
import { SuccessPanel } from "@/components/patterns/success-panel";
import { WizardLayout, type WizardStep } from "@/components/patterns/wizard-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const STEPS: WizardStep[] = [
  { key: "candidate", label: "Candidate", subtitle: "Who is going", icon: UserRound },
  { key: "interview", label: "Interview", subtitle: "Where and when", icon: Briefcase },
  { key: "review", label: "Review", subtitle: "Check and submit", icon: ClipboardCheck },
];

/**
 * The wizard kit on `/design` (T-2386, D-22386, spec PT-7 to PT-9): a three-step "New lineup" with the helper panel or a
 * pinned job, the review cards on the last step and the success panel after submit. Local state only; nothing is sent.
 */
export function WizardKitSection() {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("Deepa");
  const [pinned, setPinned] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  if (submitted) {
    return (
      <div className="grid gap-3">
        <SuccessPanel
          title="Lineup submitted successfully!"
          line="The client gets the interview details. You can follow the lineup in Interviews."
          reference="LINE-0042"
          date="27 Nov 2026, 7:30 pm"
          status={{ label: "Pending", tone: "warning" }}
          steps={[
            { title: "Client confirms the slot", status: { label: "In progress", tone: "info" }, time: "Within 1 working day" },
            { title: "Candidate attends", status: { label: "Pending", tone: "neutral" }, time: "On the interview day" },
          ]}
          help={["Check your email", "Track the status in Interviews", "Need help? Ask your TL"]}
          action={{ label: "Go to dashboard", href: "/dashboard" }}
        />
        <Button type="button" variant="outline" className="justify-self-center" onClick={() => { setSubmitted(false); setStep(0); }}>
          Start the demo again
        </Button>
      </div>
    );
  }

  const steps = STEPS.map((s, index) => (index === 0 ? { ...s, value: name || null } : s));
  const last = step === STEPS.length - 1;
  return (
    <div className="grid gap-3 rounded-xl border p-4">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        Pin the job on the right instead of the helper panel
      </label>
      <WizardLayout
        breadcrumb={[{ label: "Interviews", href: "/interviews" }, { label: "New lineup" }]}
        title="New lineup"
        subtitle="Line a candidate up for a client interview."
        back={{ label: "Back to interviews", href: "/interviews" }}
        steps={steps}
        current={step}
        done={(index) => index < step}
        onSelect={setStep}
        reachable={(index) => index <= step}
        progressId="wizard-kit-progress"
        onCancel={() => setStep(0)}
        onPrevious={() => setStep((s) => s - 1)}
        onContinue={() => (last ? setSubmitted(true) : setStep((s) => s + 1))}
        continueLabel={step === STEPS.length - 2 ? "Continue to review" : "Continue"}
        finalLabel="Submit lineup"
        panel={
          pinned ? (
            <PinnedRecordCard
              icon={Briefcase}
              overline="Job"
              title="Customer support executive"
              code="REQ-0012"
              rows={[
                { label: "Client", value: "Deepa Mills" },
                { label: "Location", value: "Pune" },
                { label: "Openings", value: "3" },
              ]}
              onChange={() => setPinned(false)}
            />
          ) : (
            <HelperPanel
              icon={ClipboardList}
              title="A new lineup"
              line="One candidate lined up for one client interview."
              steps={steps}
              current={step}
              done={(index) => index < step}
              tips={["The client sees the candidate only after you submit.", "You can move the slot later from Interviews."]}
            />
          )
        }
      >
        {step === 0 && (
          <div className="grid gap-2">
            <Label htmlFor="wizard-kit-name">Candidate name</Label>
            <Input id="wizard-kit-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        )}
        {step === 1 && (
          <div className="grid gap-2">
            <Label htmlFor="wizard-kit-date">Interview date</Label>
            <Input id="wizard-kit-date" type="date" defaultValue="2026-12-01" className="sm:max-w-48" />
          </div>
        )}
        {last && (
          <ReviewCards
            sections={[
              { key: "candidate", title: "Candidate", step: 0, rows: [{ label: "Name", value: name || null }] },
              { key: "interview", title: "Interview", step: 1, rows: [{ label: "Date", value: "1 Dec 2026" }, { label: "Venue", value: null }] },
            ]}
            onEdit={setStep}
            missing={name ? [] : ["Candidate: Enter the candidate name."]}
            next={{ text: "The client confirms the slot and the candidate gets the details.", time: "Usually within 1 working day." }}
          />
        )}
      </WizardLayout>
    </div>
  );
}
