"use client";

import { Check, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { requirementCode } from "@/app/(app)/requirements/_components/format";
import { errorMessage } from "@/lib/api/errors";
import { cn } from "@/lib/utils";
import { candidateCode } from "./format";
import { useCandidateOptions, useCreateSubmission, useRequirementOptions, type Submission } from "./queries";

/** Wait after the last keystroke before searching. */
const SEARCH_DELAY_MS = 250;

/** "Add to pipeline": put one of your candidates forward for an open requirement you work on. It starts at Interested. */
export function AddSubmissionSheet({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (submission: Submission) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Add to pipeline</SheetTitle>
          <SheetDescription>Put a candidate forward for an open requirement. They start at Interested.</SheetDescription>
        </SheetHeader>
        {open && <AddForm onCancel={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

type Option = { id: string; title: string; detail: string };

function AddForm({ onCancel, onSaved }: { onCancel: () => void; onSaved: (submission: Submission) => void }) {
  const create = useCreateSubmission();
  const [candidate, setCandidate] = useState<Option | null>(null);
  const [requirement, setRequirement] = useState<Option | null>(null);
  const [errors, setErrors] = useState<{ candidate?: string; requirement?: string }>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrors({
      candidate: candidate ? undefined : "Choose a candidate.",
      requirement: requirement ? undefined : "Choose a requirement.",
    });
    if (!candidate || !requirement) return;
    create.mutate(
      { candidateId: candidate.id, requirementId: requirement.id },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.candidate.name} added to the pipeline for ${saved.requirement.title}.`);
          onSaved(saved);
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
      <CandidatePicker selected={candidate} onSelect={setCandidate} error={errors.candidate} />
      <RequirementPicker selected={requirement} onSelect={setRequirement} error={errors.requirement} />
      <SheetFooter className="flex-row justify-end p-0">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Adding…" : "Add to pipeline"}
        </Button>
      </SheetFooter>
    </form>
  );
}

type PickerProps = { selected: Option | null; onSelect: (option: Option) => void; error?: string };

/** The search text, settled `SEARCH_DELAY_MS` after the last keystroke, so typing doesn't call the API per key. */
function useSettledSearch() {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  return { typed, setTyped, q };
}

/** Your candidates (`GET /candidates`, one small page). */
function CandidatePicker(props: PickerProps) {
  const search = useSettledSearch();
  const { data, error, isPending } = useCandidateOptions(search.q);
  return (
    <Picker
      {...props}
      id="add-candidate"
      label="Candidate"
      placeholder="Search name, phone or CAND-0001"
      typed={search.typed}
      onType={search.setTyped}
      loadError={error}
      isPending={isPending}
      options={data?.items.map((c) => ({
        id: c.id,
        title: c.name,
        detail: [candidateCode(c.code), c.currentCompany].filter(Boolean).join(" · "),
      }))}
      emptyHint="No candidates of yours match. Add the candidate in Candidates first."
    />
  );
}

/** Open requirements you work on (`GET /requirements?status=OPEN`, one small page). */
function RequirementPicker(props: PickerProps) {
  const search = useSettledSearch();
  const { data, error, isPending } = useRequirementOptions(search.q);
  return (
    <Picker
      {...props}
      id="add-requirement"
      label="Requirement"
      placeholder="Search title, client or location"
      typed={search.typed}
      onType={search.setTyped}
      loadError={error}
      isPending={isPending}
      options={data?.items.map((r) => ({ id: r.id, title: r.title, detail: `${requirementCode(r.code)} · ${r.client.name}` }))}
      emptyHint="No open requirements of yours match."
    />
  );
}

/** A search box with its matches as a list of choices; the chosen one is marked. */
function Picker({
  id,
  label,
  placeholder,
  selected,
  onSelect,
  error,
  typed,
  onType,
  loadError,
  isPending,
  options,
  emptyHint,
}: PickerProps & {
  id: string;
  label: string;
  placeholder: string;
  typed: string;
  onType: (text: string) => void;
  loadError: Error | null;
  isPending: boolean;
  options: Option[] | undefined;
  emptyHint: string;
}) {
  return (
    <Field id={id} label={label} required error={error}>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={id}
          type="search"
          value={typed}
          onChange={(e) => onType(e.target.value)}
          placeholder={placeholder}
          className="pl-8"
          {...invalidProps(id, error ?? null)}
        />
      </div>
      {loadError ? (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">
          {errorMessage(loadError)}
        </p>
      ) : isPending ? (
        <div className="grid gap-1">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : !options || options.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyHint}</p>
      ) : (
        <ul aria-label={`${label} matches`} className="grid gap-1">
          {options.map((option) => {
            const isSelected = selected?.id === option.id;
            return (
              <li key={option.id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelect(option)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                    isSelected && "border-primary bg-primary-soft hover:bg-primary-soft",
                  )}
                >
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-sm font-medium">{option.title}</span>
                    <span className="truncate text-xs text-muted-foreground">{option.detail}</span>
                  </span>
                  {isSelected && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {selected && !options?.some((o) => o.id === selected.id) && (
        <p className="text-xs text-muted-foreground">
          Chosen: <span className="font-medium text-foreground">{selected.title}</span> · {selected.detail}
        </p>
      )}
    </Field>
  );
}
