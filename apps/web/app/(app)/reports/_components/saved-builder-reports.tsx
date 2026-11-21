"use client";

import { BUILDER_DATASET_LABEL, SAVED_BUILDER_NAME_MAX, SAVED_PERIOD_LABEL, type BuilderDataset, type SavedPeriod } from "@fa/shared";
import { Bookmark, CalendarClock, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/api/errors";
import { useDeleteSavedBuilderReport, useSaveBuilderReport, useSavedBuilderReports, type SavedBuilderReport } from "./queries";

/** What is on screen now: the dataset, the ticked columns, the search and filter, and the relative period the dates match, if any. */
type Current = { dataset: BuilderDataset; columns: string[]; q?: string; filter?: string; period: SavedPeriod | null };

/**
 * Saved custom reports (T-2300, D-22300): the person names the report on screen, opens a saved one later (the builder re-runs it on
 * today's dates), deletes it, or schedules it as a CSV mail. Private to the person. Absolute dates are never saved; when the dates on
 * screen are a relative period the report keeps it by name. A schedule uses its own window, not the saved period.
 */
export function SavedBuilderReports({ current, onOpen, onSchedule }: { current: Current; onOpen: (report: SavedBuilderReport) => void; onSchedule: (reportId: string) => void }) {
  const saved = useSavedBuilderReports();
  const save = useSaveBuilderReport();
  const remove = useDeleteSavedBuilderReport();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState("");
  const [keepPeriod, setKeepPeriod] = useState(true);
  const [deleting, setDeleting] = useState<SavedBuilderReport | null>(null);

  const items = saved.data?.items ?? [];
  const selected = items.find((r) => r.id === chosen) ?? null;

  const open = (id: string) => {
    const report = items.find((r) => r.id === id);
    if (!report) return;
    setChosen(id);
    onOpen(report);
  };
  const submit = () => {
    save.mutate(
      { dataset: current.dataset, name, columns: current.columns, q: current.q || null, filter: current.filter ?? null, period: keepPeriod ? current.period : null },
      {
        onSuccess: (created) => {
          toast.success("Report saved.");
          setNaming(false);
          setName("");
          setChosen(created.id);
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Saved reports">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={chosen} onValueChange={open} disabled={items.length === 0}>
          <SelectTrigger className="w-full sm:w-64" aria-label="Saved reports">
            <SelectValue placeholder={items.length === 0 ? "No saved reports" : "Saved reports"} />
          </SelectTrigger>
          <SelectContent>
            {items.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name} ({BUILDER_DATASET_LABEL[r.dataset]})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {selected && (
          <>
            <Button type="button" variant="outline" onClick={() => onSchedule(selected.id)}>
              <CalendarClock /> Schedule by email
            </Button>
            <Button type="button" variant="outline" size="icon" aria-label="Delete saved report" onClick={() => setDeleting(selected)}>
              <Trash2 />
            </Button>
          </>
        )}
        <Button type="button" variant="outline" onClick={() => setNaming((v) => !v)} aria-expanded={naming}>
          <Bookmark /> Save report
        </Button>
      </div>
      {naming && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center" role="group" aria-label="Name this report">
          <Input
            value={name}
            maxLength={SAVED_BUILDER_NAME_MAX}
            placeholder="Name, for example Open submissions"
            aria-label="Saved report name"
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (name.trim() !== "" && !save.isPending) submit();
            }}
          />
          <Button type="button" disabled={name.trim() === "" || save.isPending} onClick={submit}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setNaming(false)}>
            Cancel
          </Button>
        </div>
      )}
      {naming && current.period && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={keepPeriod} onChange={(e) => setKeepPeriod(e.target.checked)} />
          Keep the period &ldquo;{SAVED_PERIOD_LABEL[current.period]}&rdquo;, so it opens on the right dates later
        </label>
      )}
      {naming && save.error && <ErrorNote size="xs">{errorMessage(save.error)}</ErrorNote>}
      {saved.error && <ErrorNote size="xs">{errorMessage(saved.error)}</ErrorNote>}
      <ArchiveDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this saved report?"
        description={`"${deleting?.name ?? ""}" is removed from your saved reports and any email schedule of it stops sending.`}
        confirmLabel="Delete"
        pendingLabel="Deleting…"
        pending={remove.isPending}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success("Saved report deleted.");
              setChosen("");
              setDeleting(null);
            },
            onError: (e) => toast.error(errorMessage(e)),
          });
        }}
      />
    </div>
  );
}
