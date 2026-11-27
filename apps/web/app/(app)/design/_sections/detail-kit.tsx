"use client";

import { Suspense, useState } from "react";
import { Briefcase, Building2, CalendarDays, FileText, LayoutGrid, Landmark, Mail, MapPin, Phone, User, Users } from "lucide-react";
import { ActivityStepper } from "@/components/patterns/activity-stepper";
import { BackLink } from "@/components/patterns/back-link";
import { ChecklistCard } from "@/components/patterns/checklist-card";
import { DecisionBar, type Decision } from "@/components/patterns/decision-bar";
import { DetailTabs } from "@/components/patterns/detail-tabs";
import { DocumentCard, type DocumentReviewStatus } from "@/components/patterns/document-card";
import { EmptyState } from "@/components/patterns/empty-state";
import { InfoCard } from "@/components/patterns/info-card";
import { RecordHeader } from "@/components/patterns/record-header";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";

const noop = () => undefined;

/** The PT-11 detail kit and the PT-12 document card on the design page (T-2385). Demo data only; nothing is saved. */
export function DetailKitSection() {
  const [panStatus, setPanStatus] = useState<DocumentReviewStatus>("pending");
  const [decision, setDecision] = useState<Decision | null>(null);

  const overview = (
    <div className="grid gap-4 lg:grid-cols-3">
      <InfoCard
        title="Business details"
        icon={Building2}
        onEdit={noop}
        rows={[
          { label: "Legal name", value: "Deepa Staffing Services" },
          { label: "PAN", value: "ABCDE1234F", verified: true },
          { label: "GSTIN", value: null },
          { label: "City", value: "Pune" },
        ]}
      />
      <InfoCard
        title="Bank account"
        icon={Landmark}
        onEdit={noop}
        rows={[
          { label: "Account", value: "XXXX XXXX 4321", verified: true },
          { label: "IFSC", value: "HDFC0001234" },
          { label: "Branch", value: "" },
        ]}
      />
      <ChecklistCard
        items={[
          { label: "Profile", status: "complete" },
          { label: "PAN", status: "verified" },
          { label: "Bank account", status: "pending" },
          { label: "Agreement", status: "missing" },
        ]}
      />
    </div>
  );

  const documents = (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <DocumentCard
        name="PAN card"
        required
        maskedNumber="XXXXX1234F"
        status={panStatus}
        onView={noop}
        onDownload={noop}
        onVerify={panStatus === "pending" ? () => setPanStatus("verified") : undefined}
        onReject={panStatus === "pending" ? () => setPanStatus("rejected") : undefined}
      />
      <DocumentCard name="Cancelled cheque" required maskedNumber="XXXX 4321" status="verified" onView={noop} onDownload={noop} />
      <DocumentCard name="GST certificate" status="rejected" onView={noop} onDownload={noop} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <BackLink href="/design" list="hiring partners" />
      </div>
      <RecordHeader
        name="Deepa Staffing"
        status={<StatusBadge tone="warning">Pending verification</StatusBadge>}
        code="VEN-0007"
        type="Agency"
        contacts={[
          { icon: Phone, label: "Phone", text: "98765 43210" },
          { icon: User, label: "Recruiter", text: "Deepa" },
          { icon: Mail, label: "Email", text: "deepa@example.com" },
          { icon: CalendarDays, label: "Registered", text: "9 Oct 2026" },
          { icon: MapPin, label: "Location", text: "Pune" },
        ]}
        kpis={[
          { label: "Status", value: "In review", highlight: true },
          { label: "Jobs", value: 0 },
          { label: "Candidates", value: 3 },
          { label: "Joined", value: 1 },
        ]}
        secondaryAction={<Button variant="outline">View documents</Button>}
        primaryAction={<Button>Edit</Button>}
        moreActions={[
          { label: "Suspend", onSelect: noop },
          { label: "Archive", onSelect: noop, destructive: true },
        ]}
      />
      {/* The tab lives in ?tab=, so this part reads the URL. */}
      <Suspense>
        <DetailTabs
          label="Hiring partner sections"
          tabs={[
            { value: "overview", label: "Overview", icon: LayoutGrid, content: overview },
            {
              value: "jobs",
              label: "Jobs",
              icon: Briefcase,
              count: 0,
              content: <EmptyState icon={Briefcase} title="No jobs yet" hint="Jobs shared with this partner show here." compact />,
            },
            { value: "documents", label: "Documents", icon: FileText, count: 3, content: documents },
            {
              value: "candidates",
              label: "Candidates",
              icon: Users,
              count: 3,
              content: <EmptyState icon={Users} title="Candidates list" hint="The partner's submissions show here." compact />,
            },
          ]}
        />
      </Suspense>
      <div className="rounded-xl border p-4">
        <ActivityStepper
          label="Registration activity"
          steps={[
            { key: "submitted", label: "Application submitted", state: "done", at: "2026-10-09T05:30:00Z" },
            { key: "documents", label: "Documents uploaded", state: "done", at: "2026-10-09T07:15:00Z" },
            { key: "review", label: "Under review", state: "current" },
            { key: "approved", label: "Approved", state: "upcoming" },
          ]}
        />
      </div>
      <DecisionBar
        pending={decision}
        onRequestChanges={() => setDecision("changes")}
        onReject={() => setDecision("reject")}
        onApprove={() => setDecision("approve")}
      />
      {decision && (
        <Button variant="link" className="px-0" onClick={() => setDecision(null)}>
          Reset the demo decision
        </Button>
      )}
    </div>
  );
}
