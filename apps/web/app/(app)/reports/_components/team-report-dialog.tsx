"use client";

import {
  TEAM_REPORT_PERIODS,
  TEAM_REPORT_PERIOD_LABEL,
  canUseAssistant,
  type TeamReportPeriod,
} from "@fa/shared";
import { Copy, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useAssistantStatus, useTeamReport } from "@/lib/assistant";

/**
 * "Team report" (T-810, F-076): the AI writes a short summary of the signed-in person's own scope for this week or this
 * month, from counts only (the numbers on this page and the dashboard). Nothing is saved. Owner, Manager and Team Lead
 * only; without an AI key the dialog says so and the page works as before.
 */
export function TeamReportButton() {
  const me = useCurrentUser();
  const [open, setOpen] = useState(false);
  if (!canUseAssistant(me.role)) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Sparkles /> Team report
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>{open && <TeamReportForm />}</DialogContent>
      </Dialog>
    </>
  );
}

function TeamReportForm() {
  const status = useAssistantStatus();
  const write = useTeamReport();
  const [period, setPeriod] = useState<TeamReportPeriod>("WEEK");
  const enabled = status.data?.enabled === true;
  const report = write.data;

  const copy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.report);
      toast.success("Report copied.");
    } catch {
      toast.error("Could not copy. Select the text and copy it.");
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Team report</DialogTitle>
        <DialogDescription>
          A short summary of your team&apos;s numbers, written by AI from counts
          only. Nothing is saved.
        </DialogDescription>
      </DialogHeader>
      {status.error ? (
        <ErrorNote>{errorMessage(status.error)}</ErrorNote>
      ) : !status.data ? (
        <p className="text-sm text-muted-foreground">Checking…</p>
      ) : !enabled ? (
        <p className="text-sm text-muted-foreground">
          AI is not set up yet. Ask the Owner to add the AI key. The reports on
          this page work without it.
        </p>
      ) : (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={period}
              onValueChange={(v) => setPeriod(v as TeamReportPeriod)}
              disabled={write.isPending}
            >
              <SelectTrigger className="w-40" aria-label="Period">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TEAM_REPORT_PERIODS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {TEAM_REPORT_PERIOD_LABEL[p]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              disabled={write.isPending}
              onClick={() => write.mutate({ period })}
            >
              {write.isPending
                ? "Writing…"
                : report
                  ? "Write again"
                  : "Write report"}
            </Button>
          </div>
          {write.error && <ErrorNote>{errorMessage(write.error)}</ErrorNote>}
          {report && (
            <div className="grid gap-2">
              <p className="text-xs text-muted-foreground">
                {TEAM_REPORT_PERIOD_LABEL[report.period]}:{" "}
                {formatBusinessDate(report.from)} to{" "}
                {formatBusinessDate(report.to)}
              </p>
              <p
                className="whitespace-pre-line rounded-lg border bg-muted/30 p-3 text-sm"
                data-testid="team-report-text"
              >
                {report.report}
              </p>
              <p className="text-xs text-muted-foreground">
                Written by AI from counts. Check before you share it.
              </p>
            </div>
          )}
        </div>
      )}
      {report && (
        <DialogFooter>
          <Button variant="outline" onClick={() => void copy()}>
            <Copy /> Copy
          </Button>
        </DialogFooter>
      )}
    </>
  );
}
