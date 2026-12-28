/**
 * The client form's known basics, read-only (T-2467): the inputs below ask only for what is still missing. Add to
 * requirement and Fill client form (T-2564) both show it, with the rows of `clientFormSummary`.
 */
export function ClientFormSummary({ rows }: { rows: { label: string; value: string | null }[] }) {
  return (
    <section aria-label="Client form" className="grid gap-2 rounded-lg border bg-muted/40 p-3">
      <h3 className="text-sm font-medium">Client form</h3>
      <p className="text-xs text-muted-foreground">Filled from the candidate. Change these on the candidate&apos;s profile.</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className={row.value === null ? "text-muted-foreground" : "break-words"}>{row.value ?? "Not given"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
