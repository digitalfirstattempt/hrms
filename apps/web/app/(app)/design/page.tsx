import type { Metadata } from "next";
import { Inbox, Plus } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { StatCard } from "@/components/patterns/stat-card";
import { STAGES, STAGE_LABEL } from "@fa/shared";
import { StageLabelBadge, StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FiltersPopoverDemo } from "./_components/filters-popover-demo";
import { PagerDemo } from "./_components/pager-demo";
import { ListKitSection } from "./_sections/list-kit";
import { DetailKitSection } from "./_sections/detail-kit";
import { WizardKitSection } from "./_sections/wizard-kit";
import { FeedbackKit } from "./_sections/feedback-kit";

export const metadata: Metadata = { title: "Design system" };

const COLORS = [
  ["primary", "bg-primary"], ["primary-soft", "bg-primary-soft"], ["foreground", "bg-foreground"],
  ["background", "bg-background"], ["muted", "bg-muted"], ["border", "bg-border"], ["sidebar", "bg-sidebar"],
  ["sidebar-accent", "bg-sidebar-accent"],
  ["success", "bg-success"], ["warning", "bg-warning"], ["danger", "bg-danger"], ["info", "bg-info"],
  ["role-owner", "bg-role-owner"], ["role-manager", "bg-role-manager"], ["role-tl", "bg-role-tl"],
  ["role-recruiter", "bg-role-recruiter"], ["role-accounts", "bg-role-accounts"],
] as const;

const TYPE = [
  ["text-3xl font-semibold", "30 · Display"], ["text-2xl font-semibold", "24 · Page title"],
  ["text-xl font-semibold", "20 · Section"], ["text-base font-semibold", "16 · Card title"],
  ["text-sm", "14 · Body (default)"], ["text-xs text-muted-foreground", "12 · Caption / label"],
  ["text-overline uppercase text-muted-foreground", "11 · Overline"],
] as const;

const TONES: Tone[] = ["neutral", "primary", "success", "warning", "danger", "info"];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

export default function DesignPage() {
  return (
    <div className="space-y-10">
      <PageHeader
        title="Design system"
        description="Tokens, components and patterns for First Attempt HRMS. Source: docs/design-system.md."
        actions={<Button><Plus /> Primary action</Button>}
      />

      <Section title="Colors">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {COLORS.map(([name, cls]) => (
            <div key={name} className="overflow-hidden rounded-lg border">
              <div className={`h-12 ${cls}`} />
              <p className="px-2 py-1.5 font-mono text-xs">{name}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Typography · Inter">
        <div className="space-y-2">
          {TYPE.map(([cls, label]) => <p key={label} className={cls}>{label}</p>)}
          <p className="font-mono text-xs text-muted-foreground">CAND-00042 · JetBrains Mono for IDs</p>
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Delete</Button>
          <Button size="sm">Small</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Section>

      <Section title="Status & pipeline badges">
        <div className="flex flex-wrap gap-2">
          {TONES.map((t) => <StatusBadge key={t} tone={t}>{t}</StatusBadge>)}
          <Badge>Badge</Badge>
          <Badge variant="outline">Outline</Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          {STAGES.map((s) => <StageLabelBadge key={s} stage={s} label={STAGE_LABEL[s]} />)}
        </div>
      </Section>

      <Section title="KPI cards">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Open requirements" value="48" delta={12} deltaLabel="vs last month" />
          <StatCard label="Interviews today" value="9" delta={-4} deltaLabel="vs last month" />
          <StatCard label="Revenue (month)" value="₹4,20,000" delta={8} deltaLabel="vs last month" />
          <StatCard label="Loading state" />
        </div>
      </Section>

      <Section title="Form">
        <Card className="max-w-md">
          <CardHeader><CardTitle className="text-base">Add candidate</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-2"><Label htmlFor="d-name">Full name</Label><Input id="d-name" placeholder="Deepa" /></div>
            <div className="grid gap-2"><Label htmlFor="d-phone">Phone</Label><Input id="d-phone" placeholder="+91" /></div>
            <div className="flex justify-end gap-2"><Button variant="outline">Cancel</Button><Button>Save</Button></div>
          </CardContent>
        </Card>
      </Section>

      <Section title="Data table">
        <Tabs defaultValue="all">
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="active">Active</TabsTrigger>
          </TabsList>
          <TabsContent value="all">
            <div className="rounded-xl border bg-card">
              <div className="flex items-center gap-2 border-b p-3"><Input placeholder="Filter…" className="h-8 max-w-xs" /></div>
              <Table>
                <TableHeader>
                  <TableRow><TableHead>ID</TableHead><TableHead>Candidate</TableHead><TableHead>Stage</TableHead><TableHead className="text-right">CTC (LPA)</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {([["CAND-0001", "Deepa", "INTERVIEW_SCHEDULED", "6.5"], ["CAND-0002", "Deepa", "JOINED", "12.0"]] as const).map(([id, n, s, c]) => (
                    <TableRow key={id}>
                      <TableCell className="font-mono text-xs">{id}</TableCell>
                      <TableCell>{n}</TableCell>
                      <TableCell><StageLabelBadge stage={s} label={STAGE_LABEL[s]} /></TableCell>
                      <TableCell className="text-right">{c}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="border-t px-4 py-3">
                <PagerDemo />
              </div>
            </div>
          </TabsContent>
          <TabsContent value="active"><EmptyState icon={Inbox} title="No active rows" hint="Empty states explain what goes here and how to add it." /></TabsContent>
        </Tabs>
      </Section>

      <Section title="List kit · PT-3 to PT-6"><ListKitSection /></Section>

      <Section title="Filters popover">
        <FiltersPopoverDemo />
      </Section>

      <Section title="Detail page kit (PT-11, PT-12)"><DetailKitSection /></Section>

      <Section title="Wizard kit · PT-7, PT-8, PT-9"><WizardKitSection /></Section>

      <Section title="Dialogs, status timeline and notifications"><FeedbackKit /></Section>

      <Section title="Empty state">
        <EmptyState icon={Inbox} title="No candidates yet" hint="Add your first candidate or import from a job portal." action={<Button><Plus /> Add candidate</Button>} />
      </Section>
    </div>
  );
}
