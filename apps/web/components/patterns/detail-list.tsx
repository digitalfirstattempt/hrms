import { cn } from "@/lib/utils";
import { isEmptyValue } from "./info-card";

export type DetailItem = {
  label: string;
  /** `null`, `undefined`, `false` or blank text shows "—". `0` is a value. */
  value?: React.ReactNode;
  /** Codes, IDs, account numbers: JetBrains Mono. */
  mono?: boolean;
  /** Spans the whole row: addresses, notes, long text. */
  wide?: boolean;
};

/**
 * Label / value pairs in a dialog or card (D-22500): a small muted label above its value, two columns from `sm`
 * (`columns={1}` keeps one), an optional overline `title` over the group. An empty value shows a muted "—". Pass
 * `false` / `null` for an item a role may not see; it is left out.
 */
export function DetailList({
  items,
  title,
  columns = 2,
  className,
}: {
  items: readonly (DetailItem | false | null | undefined)[];
  title?: string;
  columns?: 1 | 2;
  className?: string;
}) {
  const shown = items.filter((item): item is DetailItem => Boolean(item));
  if (shown.length === 0) return null;
  const list = (
    <dl className={cn("grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-4", columns === 2 && "sm:grid-cols-2", !title && className)}>
      {shown.map((item) => {
        const empty = isEmptyValue(item.value);
        return (
          <div key={item.label} className={cn("grid min-w-0 content-start gap-1", item.wide && "sm:col-span-full")}>
            <dt className="text-xs text-muted-foreground">{item.label}</dt>
            <dd className={cn("min-w-0 text-sm font-medium break-words whitespace-pre-line", item.mono && !empty && "font-mono", empty && "font-normal text-muted-foreground")}>
              {empty ? "—" : item.value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
  if (!title) return list;
  return (
    <section aria-label={title} className={cn("grid gap-3", className)}>
      <h3 className="text-overline tracking-wider text-muted-foreground uppercase">{title}</h3>
      {list}
    </section>
  );
}
