import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * The right panel of a wizard built around a record already chosen (T-2386, D-22386, spec PT-7: the partner "Submit
 * candidate" flow pins the job): the record's summary card with label / value rows and a "Change" link.
 */
export function PinnedRecordCard({
  icon: Icon,
  overline,
  title,
  code,
  rows,
  onChange,
  children,
}: {
  icon: LucideIcon;
  /** "Job". */
  overline: string;
  title: string;
  /** Human code (`REQ-0012`), shown in mono. */
  code?: string;
  rows: readonly { label: string; value: string | null }[];
  /** Omit when the record cannot be changed here. */
  onChange?: () => void;
  children?: ReactNode;
}) {
  return (
    <aside aria-label={`${overline}: ${title}`} className="grid content-start gap-3 rounded-xl border bg-card p-4 text-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="text-overline text-muted-foreground uppercase">{overline}</p>
        {onChange && (
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={onChange}>
            Change
          </Button>
        )}
      </div>
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="grid min-w-0 gap-0.5">
          <p className="font-medium break-words">{title}</p>
          {code && <p className="font-mono text-xs text-muted-foreground">{code}</p>}
        </div>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="min-w-0 break-words">{row.value ?? "Not stated"}</dd>
          </div>
        ))}
      </dl>
      {children}
    </aside>
  );
}
