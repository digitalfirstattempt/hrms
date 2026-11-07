import { Input } from "@/components/ui/input";

const INPUT = "w-full sm:w-44";

/** Short visible prefix for a filter-bar date field: a native empty date or month field alone shows only dashes. */
function FilterLabel({ children }: { children: string }) {
  return (
    <span aria-hidden className="text-sm text-muted-foreground">
      {children}
    </span>
  );
}

/** One day or month in a filter bar. `label` is the visible prefix ("Month"); `ariaLabel` names the field for screen readers and tests. */
export function DateFilter({ label, ariaLabel, type, value, onChange }: { label: string; ariaLabel: string; type: "date" | "month"; value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <FilterLabel>{label}</FilterLabel>
      <Input type={type} value={value} onChange={(event) => onChange(event.target.value)} aria-label={ariaLabel} className={INPUT} />
    </div>
  );
}

/** A from–to day range in a filter bar. Each end limits the other. */
export function DateRangeFilter({
  label,
  fromLabel,
  toLabel,
  from,
  to,
  onFrom,
  onTo,
}: {
  label: string;
  fromLabel: string;
  toLabel: string;
  from: string;
  to: string;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <FilterLabel>{label}</FilterLabel>
      <Input type="date" value={from} max={to || undefined} onChange={(event) => onFrom(event.target.value)} aria-label={fromLabel} className={INPUT} />
      <FilterLabel>to</FilterLabel>
      <Input type="date" value={to} min={from || undefined} onChange={(event) => onTo(event.target.value)} aria-label={toLabel} className={INPUT} />
    </div>
  );
}
