"use client";

import { DEFAULT_PAGE_SIZE, EMPLOYER_CONTRIBUTION_COMPONENT_ROLES, EMPLOYER_COST_CATEGORY_LABEL } from "@fa/shared";
import { Archive, Building2, CalendarPlus, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { describeDays, describeEmployerCost } from "@/lib/employer-cost";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { EmployerContributionChangeLog } from "./employer-contribution-change-log";
import { EmployerContributionDialog, type EmployerContributionMode } from "./employer-contribution-dialog";
import { useArchiveEmployerContribution, useEmployerContributionComponents, type EmployerContribution } from "./employer-contribution-queries";
import { EmployerCostExemptions } from "./employer-cost-exemptions";
import { EmployerCostPreviewCard } from "./employer-cost-preview";

/** The most distinct costs the Owner may have (`EMPLOYER_CONTRIBUTION_COMPONENTS_MAX`) is 12; the page lists versions, so it pages. */
const HEADING = "contributions-heading";

/**
 * "Employer contributions and statutory costs" (T-754 D-086, T-900 D-357): the shares the agency pays on top of pay (employer PF,
 * ESIC, gratuity provision, insurance), each a list of dated versions with a wage ceiling, rounding and the employee types it
 * covers. The Owner configures; Accounts reads. A payslip uses the version in force on the last day of its month and keeps it.
 */
export function EmployerContributionsSection() {
  const { role } = useCurrentUser();
  const canEdit = (EMPLOYER_CONTRIBUTION_COMPONENT_ROLES as readonly string[]).includes(role);
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useEmployerContributionComponents(page, DEFAULT_PAGE_SIZE);
  useClampPage(data, setPage);
  const [editing, setEditing] = useState<{ mode: EmployerContributionMode; component: EmployerContribution | null } | null>(null);
  const [archiving, setArchiving] = useState<EmployerContribution | null>(null);
  const archive = useArchiveEmployerContribution();

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: () => {
        toast.success(`${archiving.name} archived.`);
        setArchiving(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <section aria-labelledby={HEADING} className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={HEADING} className="text-xl font-semibold tracking-tight">
            Employer contributions
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            What the agency pays on top of each person&apos;s pay: employer PF, ESIC, a gratuity provision, insurance. {canEdit ? "You enter every rate, wage ceiling and rounding rule; start from a preset if it helps. " : "Only the Owner changes them. "}
            It is shown on the payslip and counted in the payroll cost, and never taken from net pay. A payslip uses the version in force on the last day of its month and keeps it: a new rate is a new version from a date.
          </p>
        </div>
        {canEdit && (
          <Button onClick={() => setEditing({ mode: "add", component: null })}>
            <Plus /> Add contribution
          </Button>
        )}
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={Building2} title="No employer contributions" hint="Payslips show no employer share, and the payroll cost is gross pay alone. Add a contribution to start counting it." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((component) => (
              <li key={component.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {component.name}
                    <Badge variant="outline">{EMPLOYER_COST_CATEGORY_LABEL[component.category]}</Badge>
                    {!component.active && <Badge variant="secondary">Paused</Badge>}
                  </p>
                  <p className="text-sm text-muted-foreground">{describeDays(component)}</p>
                  <p className="text-sm text-muted-foreground">{describeEmployerCost(component).join(" · ")}</p>
                </div>
                {canEdit && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => setEditing({ mode: "edit", component })} aria-label={`Edit ${component.name} from ${component.effectiveFrom}`}>
                      <Pencil /> Edit
                    </Button>
                    {component.effectiveTo === null && (
                      <Button variant="outline" size="sm" onClick={() => setEditing({ mode: "version", component })} aria-label={`New version of ${component.name}`}>
                        <CalendarPlus /> New version
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setArchiving(component)} aria-label={`Archive ${component.name} from ${component.effectiveFrom}`}>
                      <Archive /> Archive
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
      <EmployerCostExemptions canEdit={canEdit} />
      <EmployerCostPreviewCard />
      <EmployerContributionChangeLog />
      {canEdit && <EmployerContributionDialog open={editing !== null} mode={editing?.mode ?? "add"} component={editing?.component ?? null} onOpenChange={(open) => !open && setEditing(null)} />}
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.name ?? "contribution"} from ${archiving?.effectiveFrom ?? ""}?`}
        description="Payslips written from now on won't count this version. Payslips already issued keep it."
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
