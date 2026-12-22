import { ErrorNote } from "@/components/patterns/error-note";

/**
 * The confirmation a raise or a draft issue needs when a candidate replaces a placement already billed (T-2506, D-22506).
 * `lines` say who, one sentence each; the API refuses without the confirmation and keeps it on the invoice.
 */
export function ConfirmReplacementBilling({ lines, confirmed, onConfirmed }: { lines: string[]; confirmed: boolean; onConfirmed: (confirmed: boolean) => void }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      {lines.length > 0 && (
        <ErrorNote tone="warning">
          {lines.map((line) => (
            <span key={line} className="block break-words">
              {line}
            </span>
          ))}
        </ErrorNote>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={confirmed} onChange={(event) => onConfirmed(event.target.checked)} />
        Bill the full fee for the replacement too. This is recorded on the invoice.
      </label>
    </div>
  );
}
