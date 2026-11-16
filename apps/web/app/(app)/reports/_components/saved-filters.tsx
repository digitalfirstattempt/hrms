"use client";

import { SAVED_FILTER_NAME_MAX, type ReportKind } from "@fa/shared";
import { Bookmark, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/api/errors";
import { useDeleteSavedFilter, useSaveFilter, useSavedFilters, type SavedFilter } from "./queries";

type Current = { q: string; status?: string; costCentre?: string };

/**
 * Saved filters of a standard report (T-1909, D-1909): the person names the search, status and cost centre now on screen,
 * opens a saved set later and deletes it. Private to the person; the dates are never saved, so a set opens on the dates
 * on screen. Not a report builder: the API checks which filters the report takes and keeps the list per person.
 */
export function SavedFilters({ kind, current, onApply }: { kind: ReportKind; current: Current; onApply: (filter: Pick<SavedFilter, "q" | "status" | "costCentre">) => void }) {
  const saved = useSavedFilters(kind);
  const save = useSaveFilter();
  const remove = useDeleteSavedFilter();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string>("");
  const [deleting, setDeleting] = useState<SavedFilter | null>(null);

  const anySet = Boolean(current.q || current.status || current.costCentre);
  const items = saved.data?.items ?? [];

  const open = (id: string) => {
    const filter = items.find((f) => f.id === id);
    if (!filter) return;
    setChosen(id);
    onApply(filter);
  };
  const submit = () => {
    save.mutate(
      { kind, name, q: current.q || null, status: current.status ?? null, costCentre: current.costCentre ?? null },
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
