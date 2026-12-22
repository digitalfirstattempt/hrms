"use client";

import { Suspense, type ReactNode } from "react";
import { CalendarCheck, FileSpreadsheet, FileText, Plus, UserCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { EntityCell } from "@/components/patterns/entity-cell";
import { ExportMenu } from "@/components/patterns/export-menu";
import { KpiStrip } from "@/components/patterns/kpi-strip";
import { pageCrumbs } from "@/components/patterns/page-crumbs";
import { PageHeader } from "@/components/patterns/page-header";
import { PeriodSelect } from "@/components/patterns/period-select";
import { RouteTabs } from "@/components/patterns/route-tabs";
import { RowActions } from "@/components/patterns/row-actions";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusTabs } from "@/components/patterns/status-tabs";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ShellNavContext } from "@/lib/shell-nav";
import { DEMO_ROUTE_NAV } from "./route-tabs-demo";

function Demo({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <div className="rounded-xl border bg-background p-4">{children}</div>
    </div>
  );
}

const ROWS = [
  { id: "1", name: "Deepa Rao", code: "CAND-0001", client: "Deepa Logistics" },
  { id: "2", name: "Deepa", code: "CAND-0002", client: "Deepa Retail" },
] as const;

/** The list kit of the pattern catalogue (PT-3 to PT-6, T-2384, D-22384), as it looks on a list page like Lineups. */
export function ListKitSection() {
  const say = (what: string) => () => toast(what);
  return (
    <div className="space-y-6">
      <Demo title="PT-3 · Page header: breadcrumb, then filters, period, export and the primary action">
        <Suspense fallback={<Skeleton className="h-20" />}>
          <PageHeader
            breadcrumb={pageCrumbs("/interviews", { search: new URLSearchParams("when=LINEUP") })}
            title="Line-up sheet"
            description="Candidates going to interviews, by day."
            filters={<Button variant="outline">Filters</Button>}
            period={<PeriodSelect param="demoPeriod" fromParam="demoFrom" toParam="demoTo" />}
            exportMenu={<ExportMenu items={[{ label: "Excel", icon: FileSpreadsheet, onSelect: say("Excel export") }, { label: "PDF", icon: FileText, onSelect: say("PDF export") }]} />}
            primaryAction={
              <Button>
                <Plus /> Add lineup
              </Button>
            }
          />
        </Suspense>
      </Demo>

      <Demo title="PT-4 · KPI strip with deltas (scrolls sideways on a phone)">
        <KpiStrip label="Lineup numbers">
          <StatCard label="Lineups" value="126" icon={Users} current={126} previous={100.6} secondary={{ label: "Show only these", href: "/design" }} />
          <StatCard label="Interviews today" value="9" icon={CalendarCheck} tone="info" current={9} previous={12} />
          <StatCard label="Selected" value="14" icon={UserCheck} tone="success" current={14} previous={14} />
          <StatCard label="New this month" value="5" tone="warning" current={5} previous={0} compareLabel="vs last month" />
          <StatCard label="Loading" />
        </KpiStrip>
      </Demo>

      <Demo title="PT-5 · Status tabs with counts, a danger tab and More">
        <Suspense fallback={<Skeleton className="h-10" />}>
          <StatusTabs
            label="Lineup status"
            param="demoStatus"
            all={{ count: 126 }}
            maxVisible={5}
            tabs={[
              { value: "SCHEDULED", label: "Scheduled", count: 40 },
              { value: "ATTENDED", label: "Attended", count: 31 },
              { value: "NO_SHOW", label: "Not attended", count: 7, danger: true },
              { value: "SELECTED", label: "Selected", count: 14 },
              { value: "REJECTED", label: "Rejected", count: 22 },
              { value: "ON_HOLD", label: "On hold" },
            ]}
            search={{ value: "", onSearch: (q) => toast(q ? `Search: ${q}` : "Search cleared"), placeholder: "Search candidate", label: "Search lineups" }}
          />
        </Suspense>
      </Demo>

      <Demo title="R-13 · Route tabs: the pages of one sub-area, the open page marked (scrolls sideways on a phone)">
        {/* A sample nav stands in for the shell's: the row is always drawn from `NavItem.tabs`, never by hand. */}
        <ShellNavContext value={DEMO_ROUTE_NAV}>
          <RouteTabs />
        </ShellNavContext>
      </Demo>

      <Demo title="PT-6 · Entity cell and row actions">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-overline uppercase">Candidate</TableHead>
              <TableHead className="hidden text-overline uppercase sm:table-cell">Client</TableHead>
              <TableHead className="text-right text-overline uppercase">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ROWS.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <EntityCell name={row.name} href="/design" secondary={<span className="font-mono">{row.code}</span>} />
                </TableCell>
                <TableCell className="hidden sm:table-cell">{row.client}</TableCell>
                <TableCell>
                  <RowActions name={row.name} view={{ href: "/design" }} edit={{ onClick: say(`Edit ${row.name}`) }} archive={{ onClick: say(`Archive ${row.name}`) }} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Demo>
    </div>
  );
}
