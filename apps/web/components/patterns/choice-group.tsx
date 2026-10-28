/** A set of tick boxes where none ticked means "all" (T-752, D-085; leave types per employee type, T-762). */
export function ChoiceGroup<T extends string>({ legend, hint, options, labels, chosen, onChange }: { legend: string; hint: string; options: readonly T[]; labels: Record<T, string>; chosen: T[]; onChange: (next: T[]) => void }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {options.map((option) => (
          <label key={option} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={chosen.includes(option)}
              onChange={(event) => onChange(event.target.checked ? [...chosen, option] : chosen.filter((c) => c !== option))}
            />
            {labels[option]}
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </fieldset>
  );
}
