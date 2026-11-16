"use client";

import { SAVED_FILTER_NAME_MAX, SAVED_PERIOD_LABEL, type SavedPeriod } from "@fa/shared";
import { Bookmark, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/api/errors";
import { useDeleteSavedFilter, useSaveFilter, useSavedFilters, type SavedFilter, type SavedTarget } from "./queries";

/** What is on screen now. `period` is the relative period the dates match, if any (the page works it out); `people` are the recruiters ticked on Compare. */
type Current = { q?: string; status?: string; costCentre?: string; period?: SavedPeriod | null; people?: string[] };

/**
 * Saved filters of a standard report or of the dropouts, workload and compare tabs (T-1909, D-1909, T-1923, D-2031): the person
 * names what is on screen, opens a saved set later and deletes it. Private to the person. Absolute dates are never saved; when the
 * dates on screen are a relative period (this month, last 30 days) the set can keep the period by name and opens on the right
 * dates whenever it is used. The API checks which filters the report takes and keeps the list per person.
 */
export function SavedFilters({ target, current, onApply }: { target: SavedTarget; current: Current; onApply: (filter: Pick<SavedFilter, "q" | "status" | "costCentre" | "period" | "people">) => void }) {
  const saved = useSavedFilters(target);
  const save = useSaveFilter();
  const remove = useDeleteSavedFilter();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string>("");
  const [keepPeriod, setKeepPeriod] = useState(true);
  const [deleting, setDeleting] = useState<SavedFilter | null>(null);

  const anySet = Boolean(current.q || current.status || current.costCentre || current.period || (current.people?.length ?? 0) > 0);
  const items = saved.data?.items ?? [];

  const open = (id: string) => {
    const filter = items.find((f) => f.id === id);
    if (!filter) return;
    setChosen(id);
    onApply(filter);
  };
  const submit = () => {
    save.mutate(
      { ...target, name, q: current.q || null, status: current.status ?? null, costCentre: current.costCentre ?? null, period: keepPeriod ? (current.period ?? null) : null, people: current.people ?? [] },
      {
        onSuccess: (created) => {
          toast.success("Filters saved.");
          setNaming(false);
          setName("");
          setChosen(created.id);
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-2" aria-label="Saved filters" role="group">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={chosen} onValueChange={open} disabled={items.length === 0}>
          <SelectTrigger className="w-full sm:w-52" aria-label="Saved filters">
            <SelectValue placeholder={items.length === 0 ? "No saved filters" : "Saved filters"} />
          </SelectTrigger>
          <SelectContent>
            {items.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {f.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {chosen !== "" && items.some((f) => f.id === chosen) && (
          <Button type="button" variant="outline" size="icon" aria-label="Delete saved filter" onClick={() => setDeleting(items.find((f) => f.id === chosen) ?? null)}>
            <Trash2 />
          </Button>
        )}
        <Button type="button" variant="outline" disabled={!anySet} onClick={() => setNaming((v) => !v)} aria-expanded={naming}>
          <Bookmark /> Save filters
        </Button>
      </div>
      {naming && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center" role="group" aria-label="Name this filter">
          <Input
            value={name}
            maxLength={SAVED_FILTER_NAME_MAX}
            placeholder="Name, for example Active clients"
            aria-label="Saved filter name"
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
        title="Delete this saved filter?"
        description={`"${deleting?.name ?? ""}" is removed from your saved filters. The report itself is not changed.`}
        confirmLabel="Delete"
        pendingLabel="Deleting…"
        pending={remove.isPending}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success("Saved filter deleted.");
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
