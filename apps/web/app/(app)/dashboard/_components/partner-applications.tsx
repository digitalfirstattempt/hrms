"use client";

import { SUBMISSION_ORIGIN_LABEL, isRecruiter, isTeamLead } from "@fa/shared";
import { Handshake } from "lucide-react";
import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { DashboardCard } from "./dashboard-card";
import { useMyVendors } from "./queries";

/** The Partner applications tab of Candidates: every vendor-sent submission in scope (T-2359). */
export const PARTNER_APPLICATIONS_HREF = "/candidates/partner-applications";

/**
 * New partner applications (T-2339, D-22339): the vendor-sent submissions the signed-in Recruiter or Team Lead owns that
 * are still at the first stage, their count and the newest few, as `GET /dashboard/my-vendors` sends them. Nothing renders
 * for other roles, and an error shows once, in the dashboard's own banner.
 */
export function PartnerApplications() {
  const me = useCurrentUser();
  const mayRead = isRecruiter(me.role) || isTeamLead(me.role);
  const { data, isPending } = useMyVendors(mayRead);

  if (!mayRead || (!isPending && !data)) return null;
  const partner = data?.partnerApplications;

  return (
    <DashboardCard
      id="partner-applications-heading"
      title={SUBMISSION_ORIGIN_LABEL.VENDOR}
      icon={Handshake}
      aside={partner && <span className="tabular ml-auto text-sm text-muted-foreground">{partner.count} new</span>}
      action={{ href: PARTNER_APPLICATIONS_HREF, label: "View all" }}
    >
      {!partner ? (
        <Skeleton className="h-24 rounded-lg" />
      ) : partner.latest.length === 0 ? (
        <p className="text-sm text-muted-foreground">No new candidates from your vendors.</p>
      ) : (
        <ul className="divide-y">
          {partner.latest.map((row) => (
            <li key={row.id} className="py-2">
              <Link
                href={`/candidates/pipeline?candidate=${row.candidateId}`}
                className="block truncate text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                {row.candidateName}
              </Link>
              <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                <span className="truncate">{row.jobTitle}</span>
                <span className="truncate">via {row.vendorName}</span>
                <span>{formatDateTime(row.submittedAt)}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </DashboardCard>
  );
}
