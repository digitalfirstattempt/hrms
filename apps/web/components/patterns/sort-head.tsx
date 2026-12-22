import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { TableHead } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * A column header that sorts the table on the server (T-707, shared since T-2503). `sort` is the list's order as the API
 * reads it: a column key, with a leading `-` for descending. `aria-sort` tells a screen reader the current order; the
 * button names the column. Numbers sit on the right, so their icon does too.
 */
export function SortHead<K extends string>({
  label,
  column,
  sort,
  onSort,
  numeric = false,
}: {
  label: string;
  column: K;
  sort: K | `-${K}`;
  onSort: (column: K) => void;
  numeric?: boolean;
}) {
  const direction = sort === column ? "ascending" : sort === `-${column}` ? "descending" : "none";
  const Icon = direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ArrowUpDown;
  return (
    <TableHead aria-sort={direction} className={cn("text-overline uppercase", numeric && "text-right")}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          "inline-flex items-center gap-1 rounded-sm uppercase outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
          direction !== "none" && "text-foreground",
        )}
      >
        {label}
        <Icon aria-hidden className={cn("size-3.5", direction === "none" && "opacity-50")} />
      </button>
    </TableHead>
  );
}
