"use client";

import { OFFER_LETTER_BODY_MAX, OFFER_LETTER_DEFAULT_BODY, OFFER_LETTER_DESIGNATION_MAX, OFFER_LETTER_PLACEHOLDERS, OFFER_LETTER_STAGE, STAGE_LABEL } from "@fa/shared";
import { Download, Eye, EyeOff, FilePlus, Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTime, todayInIndia } from "@/lib/datetime";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useCreateOfferLetter, useDownloadOfferLetter, useOfferLetters, type OfferLetter, type Submission } from "./queries";

const PLACEHOLDER_HINT = OFFER_LETTER_PLACEHOLDERS.map((p) => `{{${p.key}}}`).join(", ");

/**
 * The offer letter of one candidate (T-785, D-114): prepare it once the candidate is Selected, edit it
 * (each save is a new version and the earlier ones stay), preview a version and download it as a PDF.
 * Nothing is emailed (D-019). The API checks the role, the scope and the stage; this only hides.
 */
export function OfferLetterSection({ submission }: { submission: Submission }) {
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const { data, error, isPending } = useOfferLetters(submission.id, page);
  const canPrepare = submission.stage === OFFER_LETTER_STAGE;
  // The first row of the first page is the current letter.
  const current = page === 1 ? data?.items[0] : undefined;

  return (
    <section aria-labelledby="offer-letter-heading" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="offer-letter-heading" className="text-sm font-semibold">
          Offer letter
        </h3>
        {canPrepare && !editing && data && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            {data.total > 0 ? <Pencil /> : <FilePlus />} {data.total > 0 ? "Edit letter" : "Prepare offer letter"}
          </Button>
        )}
      </div>
      {editing && (
        <OfferLetterForm
          submission={submission}
          from={current}
          onDone={() => {
            setEditing(false);
            setPage(1);
          }}
        />
      )}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.total === 0 ? (
        <p className="text-sm text-muted-foreground">
          {canPrepare ? "No offer letter yet." : `An offer letter can be prepared when the candidate is at ${STAGE_LABEL[OFFER_LETTER_STAGE]}.`}
        </p>
      ) : (
        <>
          <ul className="grid gap-3">
            {data.items.map((letter) => (
              <OfferLetterVersion key={letter.id} letter={letter} isCurrent={page === 1 && letter.id === data.items[0]?.id} />
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

/** One saved version: its values, who prepared it and when, a preview of the text and the PDF. */
function OfferLetterVersion({ letter, isCurrent }: { letter: OfferLetter; isCurrent: boolean }) {
  const [previewing, setPreviewing] = useState(false);
  const download = useDownloadOfferLetter();
  const previewId = `offer-letter-preview-${letter.id}`;

  return (
    <li className="grid gap-2 rounded-md border px-3 py-2 text-sm">
      <p className="font-medium">
        Version {letter.version}
        {isCurrent && <span className="ml-2 text-xs font-normal text-muted-foreground">Current</span>}
      </p>
      <p className="break-words">
        {letter.designation} · joins {formatBusinessDate(letter.joiningDate)} · <span className="tabular">{formatPaise(letter.annualCtcPaise)}</span> a year
      </p>
      <p className="text-xs text-muted-foreground">
        {letter.createdBy.name} · {formatDateTime(letter.createdAt)}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" aria-expanded={previewing} aria-controls={previewId} onClick={() => setPreviewing(!previewing)}>
          {previewing ? <EyeOff /> : <Eye />} {previewing ? "Hide preview" : "Preview"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={download.isPending}
          onClick={() => download.mutate(letter, { onError: (err) => toast.error(errorMessage(err)) })}
        >
          <Download /> {download.isPending ? "Preparing…" : "Download PDF"}
        </Button>
      </div>
      {previewing && (
        <div id={previewId} className="rounded-md bg-muted px-3 py-2 text-sm break-words whitespace-pre-line">
          {letter.renderedBody}
        </div>
      )}
    </li>
  );
}

/** The letter's values and text, inline in the sheet. Starts from the current version, or the standard text. */
function OfferLetterForm({ submission, from, onDone }: { submission: Submission; from: OfferLetter | undefined; onDone: () => void }) {
  const create = useCreateOfferLetter();
  const [ctcError, setCtcError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const annualCtcPaise = rupeeInputToPaise(text("annualCtc"));
    if (annualCtcPaise === null || annualCtcPaise === undefined) {
      setCtcError("Enter the CTC in rupees, such as 6,00,000.");
      return;
    }
    setCtcError(null);
    create.mutate(
      { submissionId: submission.id, joiningDate: text("joiningDate"), designation: text("designation"), annualCtcPaise, body: text("body") || null },
      {
        onSuccess: (letter) => {
          toast.success(`Offer letter version ${letter.version} saved.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={create.error} onSubmit={onSubmit} className="grid gap-4 rounded-md border p-3" aria-label="Offer letter">
      <Field id="offer-joining-date" name="joiningDate" label="Joining date" required>
        <Input id="offer-joining-date" name="joiningDate" type="date" required min={todayInIndia()} defaultValue={from?.joiningDate ?? todayInIndia()} />
      </Field>
      <Field id="offer-designation" name="designation" label="Designation" required>
        <Input
          id="offer-designation"
          name="designation"
          required
          maxLength={OFFER_LETTER_DESIGNATION_MAX}
          autoComplete="off"
          defaultValue={from?.designation ?? submission.requirement.title}
        />
      </Field>
      <Field id="offer-ctc" name="annualCtcPaise" label="Annual CTC (₹ a year)" required error={ctcError}>
        <Input
          id="offer-ctc"
          name="annualCtc"
          inputMode="decimal"
          autoComplete="off"
          className="tabular"
          placeholder="600000"
          defaultValue={from ? paiseToRupeeInput(from.annualCtcPaise) : ""}
        />
      </Field>
      <Field id="offer-body" name="body" label="Letter text" hint={`Plain text. These are filled in when the letter is shown or printed: ${PLACEHOLDER_HINT}.`}>
        <Textarea id="offer-body" name="body" maxLength={OFFER_LETTER_BODY_MAX} rows={12} defaultValue={from?.body ?? OFFER_LETTER_DEFAULT_BODY} />
      </Field>
      <FormErrorNote />
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Saving…" : from ? `Save version ${from.version + 1}` : "Save offer letter"}
        </Button>
      </div>
    </Form>
  );
}
