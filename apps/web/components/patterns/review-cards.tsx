import { CircleCheck, Clock, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "./error-note";

/** One step read back on the review step: its title, the step it edits and its label / value rows. */
export type ReviewSection = {
  key: string;
  title: string;
  /** The wizard step "Edit" opens. */
  step: number;
  rows: readonly { label: string; value: string | null }[];
};

/** The sentence under the cards: everything is in, or what is still missing. */
export function reviewNote(missing: readonly string[]): { complete: boolean; text: string } {
  if (missing.length === 0) return { complete: true, text: "All required information has been completed." };
  return { complete: false, text: `Still missing: ${missing.join("; ")}` };
}

/**
 * The review step of a create wizard (T-2386, D-22386, spec PT-8): a card per step with its rows and an "Edit" link that
 * opens that step (`onEdit(step)`), a green "all complete" note or what is missing, and a "Next step" box saying what
 * happens after submit and how long it takes. An empty value reads "Not stated".
 */
export function ReviewCards({
  sections,
  onEdit,
  missing,
  next,
}: {
  sections: readonly ReviewSection[];
  onEdit: (step: number) => void;
  /** One line per problem still on a step; empty = all complete. */
  missing: readonly string[];
  next?: { text: string; time?: string };
}) {
  const note = reviewNote(missing);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {sections.map((section) => (
        <section key={section.key} aria-label={section.title} className="grid gap-3 rounded-lg border p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{section.title}</h3>
            <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => onEdit(section.step)} aria-label={`Edit ${section.title}`}>
              <Pencil aria-hidden /> Edit
            </Button>
          </div>
          <dl className="grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-2 text-sm sm:grid-cols-[minmax(8rem,auto)_minmax(0,1fr)]">
            {section.rows.map((row, index) => (
              // A custom field may carry the label of a built-in row (T-2426).
              <div key={`${index}-${row.label}`} className="contents">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="min-w-0 break-words">{row.value === null || row.value === "" ? "Not stated" : row.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {note.complete ? (
        <p className="flex items-center gap-2 rounded-lg bg-success-soft p-3 text-sm text-success">
          <CircleCheck className="size-4 shrink-0" aria-hidden /> {note.text}
        </p>
      ) : (
        <ErrorNote tone="warning">{note.text}</ErrorNote>
      )}
      {next && (
        <div className="grid gap-1 rounded-lg border bg-muted/40 p-3 text-sm">
          <p className="font-medium">Next step</p>
          <p className="text-muted-foreground">{next.text}</p>
          {next.time && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Clock className="size-3.5" aria-hidden /> {next.time}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
