"use client";

import type { ClientFeeCtcBasis } from "@fa/shared";
import { Check, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field, invalidProps } from "@/components/patterns/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { cn } from "@/lib/utils";

/** Wait after the last keystroke before searching. */
const SEARCH_DELAY_MS = 250;

/** `requiredFields`: what the option's client requires of a candidate (the requirement picker only, T-2322). */
export type PickerOption = {
  id: string;
  title: string;
  detail: string;
  requiredFields?: string[];
  /** A client's fee basis, for the form that follows it (T-2437). Null or missing when it has none or the caller may not read it. */
  feeCtcBasis?: ClientFeeCtcBasis | null;
};

/** The search text, settled `SEARCH_DELAY_MS` after the last keystroke, so typing doesn't call the API per key. */
export function useSettledSearch() {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  return { typed, setTyped, q };
}

export type PickerProps = { selected: PickerOption | null; onSelect: (option: PickerOption) => void; error?: string };

/** A search box with its matches as a list of choices; the chosen one is marked. Used by "Add to pipeline" and "Assign to requirement". */
export function OptionPicker({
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
  required = true,
}: PickerProps & {
  id: string;
  label: string;
  placeholder: string;
  typed: string;
  onType: (text: string) => void;
  loadError: Error | null;
  isPending: boolean;
  options: PickerOption[] | undefined;
  emptyHint: string;
  /** False for a choice that may be left empty: no required asterisk. */
  required?: boolean;
}) {
  return (
    <Field id={id} label={label} required={required} error={error}>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={id}
          type="search"
          value={typed}
          onChange={(e) => onType(e.target.value)}
          // The picker usually sits in a longer form: Enter in the search box must not submit it.
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          placeholder={placeholder}
          className="pl-8"
          {...invalidProps(id, error ?? null)}
        />
      </div>
      {loadError ? (
        <ErrorNote size="xs">
          {errorMessage(loadError)}
        </ErrorNote>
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
