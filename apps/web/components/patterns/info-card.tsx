import { BadgeCheck, Pencil, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export type InfoRow = {
  label: string;
  /** `null`, `undefined` or `""` shows "—". */
  value?: React.ReactNode;
  /** Adds a green "Verified" chip after the value. */
  verified?: boolean;
};

/** A value with nothing to show: missing, null or an empty or blank string. `0` is a value. */
export function isEmptyValue(value: React.ReactNode): boolean {
  return value === null || value === undefined || value === false || (typeof value === "string" && value.trim() === "");
}

/**
 * A card of label / value rows on a detail page's Overview (PT-11, T-2385, D-22385): title with an icon, an optional
 * pencil "Edit" (shown only with `onEdit`), and a "Verified" chip per row that asks for it. An empty value shows "—".
 */
export function InfoCard({
  title,
  icon: Icon,
  rows,
  onEdit,
  editLabel,
}: {
  title: string;
  icon: LucideIcon;
  rows: InfoRow[];
  onEdit?: () => void;
  /** Screen-reader name of the Edit button; default "Edit <title>". */
  editLabel?: string;
}) {
  return (
    <Card className="gap-3">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
          {title}
        </CardTitle>
        {onEdit && (
          <Button variant="ghost" size="sm" onClick={onEdit} aria-label={editLabel ?? `Edit ${title.toLowerCase()}`}>
            <Pencil aria-hidden="true" />
            Edit
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 text-sm">
          {rows.map((row) => {
            const empty = isEmptyValue(row.value);
            return (
              <div key={row.label} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="flex min-w-0 flex-wrap items-center gap-1.5 font-medium">
                  <span className="min-w-0 break-words">{empty ? "—" : row.value}</span>
                  {row.verified && !empty && (
                    <span className="inline-flex h-5 items-center gap-1 rounded-full bg-success-soft px-2 text-xs font-medium text-success">
                      <BadgeCheck className="size-3" aria-hidden="true" />
                      Verified
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </CardContent>
    </Card>
  );
}
