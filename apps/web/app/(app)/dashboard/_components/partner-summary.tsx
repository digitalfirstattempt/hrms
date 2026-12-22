"use client";

import { canOpenReport, type ReportKind } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { DASHBOARD_KEY } from "@/lib/query-keys";
import { useCurrentUser } from "@/lib/session";
import { formatCell, type Cell } from "../../reports/_components/format";
import { cellAt, namedRows, shownText, type PartnerRow } from "./partner-format";

const ROWS = 5;

/** The rows of a standard report with the most joinings this month (`GET /reports/:kind?sort=joinings`), so the card never disagrees with it. */
function usePartnerReport(kind: ReportKind, enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "partners", kind],
    queryFn: () => unwrap(api.GET("/reports/{kind}", { params: { path: { kind }, query: { sort: "joinings", page: 1, pageSize: ROWS } } })),
    enabled,
  });
}

/** Open jobs and live candidates of the recruiters on the card (`GET /reports/workload?userIds=`): who is assigned how much. */
function useRecruiterAssignments(userIds: string[] | undefined) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "partners", "workload", userIds],
    queryFn: () => unwrap(api.GET("/reports/workload", { params: { query: { userIds, page: 1, pageSize: ROWS } } })),
    enabled: userIds !== undefined && userIds.length > 0,
  });
}

/**
 * Vendor-wise and recruiter-wise numbers for this month (T-1637, NEW-008, NEW-010, ORG-007, ORG-009). The counts are the
 * Vendor and Recruiter reports' own rows and the Workload report's assignments, so they match those lists; the API
 * scopes them by role. A role that may not open a report does not see its table.
 */
export function PartnerSummary() {
  const me = useCurrentUser();
  const showVendors = canOpenReport(me.role, "VENDOR");
  const showRecruiters = canOpenReport(me.role, "RECRUITER");
  const vendors = usePartnerReport("VENDOR", showVendors);
  const recruiters = usePartnerReport("RECRUITER", showRecruiters);
  const recruiterItems = recruiters.data && namedRows(recruiters.data.items);
  const assignments = useRecruiterAssignments(recruiterItems?.map((r) => r.id));

  if (!showVendors && !showRecruiters) return null;

  const load = new Map((assignments.data?.items ?? []).map((r) => [r.id, r]));
  const vendorReport = vendors.data;
  const recruiterReport = recruiters.data;
  const vendorRows: PartnerRow[] | null = vendorReport
    ? vendorReport.items.map((r) => ({
        id: r.id,
        name: String(cellAt(vendorReport.columns, r.cells, "vendor") ?? ""),
        values: [
          ["Supplied", cellAt(vendorReport.columns, r.cells, "supplied"), "COUNT"],
          ["Placed", cellAt(vendorReport.columns, r.cells, "placed"), "COUNT"],
          ["Success", cellAt(vendorReport.columns, r.cells, "success"), "PERCENT"],
          ["Interviews", cellAt(vendorReport.columns, r.cells, "interviews"), "COUNT"],
          ["Joinings", cellAt(vendorReport.columns, r.cells, "joinings"), "COUNT"],
        ],
      }))
    : null;
  const recruiterRows: PartnerRow[] | null =
    recruiterReport && recruiterItems && (assignments.data || recruiterItems.length === 0)
      ? recruiterItems.map((r) => ({
          id: r.id,
          name: String(cellAt(recruiterReport.columns, r.cells, "recruiter") ?? ""),
          values: [
            ["Open jobs", load.get(r.id)?.openJobs ?? 0, "COUNT"],
            ["Candidates", load.get(r.id)?.activeCandidates ?? 0, "COUNT"],
            ["Joinings", cellAt(recruiterReport.columns, r.cells, "joinings"), "COUNT"],
            ["Success", cellAt(recruiterReport.columns, r.cells, "success"), "PERCENT"],
          ],
        }))
      : null;

  return (
    <section aria-labelledby="partner-summary-heading">
      <h2 id="partner-summary-heading" className="mb-3 text-sm font-semibold">
        Vendors and recruiters this month
      </h2>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {showVendors && (
          <PartnerCard
            title="Vendors"
            rows={vendorRows}
            href="/reports?report=VENDOR"
            empty="No vendors yet."
            note={vendorRows && `${shownText(vendorRows.length, vendorReport?.total ?? 0, "vendor")} Placed and Success count the candidates supplied this month, as Vendor performance does.`}
          />
        )}
        {showRecruiters && (
          <PartnerCard
            title="Recruiters"
            rows={recruiterRows}
            href="/reports?report=RECRUITER"
            empty="No recruiters in your scope yet."
            note={recruiterRows && `${shownText(recruiterRows.length, recruiterReport?.total ?? 0, "recruiter")} Success is joinings divided by submissions.`}
          />
        )}
      </div>
    </section>
  );
}

function PartnerCard({ title, rows, href, empty, note }: { title: string; rows: PartnerRow[] | null; href: string; empty: string; note: string | null }) {
  return (
    <Card className="gap-0 py-0">
      <CardContent className="p-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-muted-foreground">{title}</p>
          <Link href={href} className="text-xs font-medium text-primary hover:underline">
            Open {title.slice(0, -1).toLowerCase()} report
          </Link>
        </div>
        {!rows ? (
          <Skeleton className="mt-3 h-24 rounded-lg" />
        ) : rows.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{empty}</p>
        ) : (
          <>
            <p className="mt-1 text-xs text-muted-foreground">{note}</p>
            <ul className="mt-2 divide-y">
              {rows.map((row) => (
                <li key={row.id} className="py-2">
                  <p className="truncate text-sm font-medium">{row.name}</p>
                  <p className="tabular mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    {row.values.map(([label, value, format]) => (
                      <span key={label}>
                        {label} {formatCell(format, value as Cell)}
                      </span>
                    ))}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
