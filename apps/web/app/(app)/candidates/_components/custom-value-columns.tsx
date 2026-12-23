import { TableCell, TableHead } from "@/components/ui/table";
import type { CustomFieldDef, CustomValues } from "@/lib/custom-fields";
import { customColumnText } from "./custom-columns";

const NONE = <span className="text-muted-foreground">—</span>;

/**
 * The agency's custom columns on Candidates, Applications and Partner applications (T-2485, T-2511, D-22511). `columns` is
 * always `listCustomColumns(fields)`, the one rule for which fields show; the cells hide below `xl`, where
 * `CustomColumnLines` prints them under the name.
 */
export function CustomColumnHeads({ columns }: { columns: readonly CustomFieldDef[] }) {
  return columns.map((f) => (
    <TableHead key={f.id} className="text-overline hidden uppercase xl:table-cell">
      {f.label}
    </TableHead>
  ));
}

export function CustomColumnCells({ columns, values }: { columns: readonly CustomFieldDef[]; values: CustomValues | undefined }) {
  return columns.map((f) => (
    <TableCell key={f.id} className="hidden max-w-48 truncate xl:table-cell">
      {customColumnText(f, values) ?? NONE}
    </TableCell>
  ));
}

/** The same values as "Product: Home loans" lines for narrow screens; only the ones that have a value. */
export function CustomColumnLines({ columns, values }: { columns: readonly CustomFieldDef[]; values: CustomValues | undefined }) {
  return columns.map((f) => {
    const text = customColumnText(f, values);
    return text === null ? null : (
      <span key={f.id} className="block text-xs break-words text-muted-foreground xl:hidden">
        {f.label}: {text}
      </span>
    );
  });
}

/** Every live custom field in an opened row's list of details, like the candidate's own sheet: a dash for none. */
export function CustomValueDetails({ fields, values }: { fields: readonly CustomFieldDef[]; values: CustomValues | undefined }) {
  return fields.map((f) => (
    <div key={f.id} className="contents">
      <dt className="text-muted-foreground">{f.label}</dt>
      <dd className="break-words whitespace-pre-line">{customColumnText(f, values) ?? "—"}</dd>
    </div>
  ));
}
