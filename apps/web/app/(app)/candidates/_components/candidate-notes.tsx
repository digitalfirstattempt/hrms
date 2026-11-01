"use client";

import { CANDIDATE_NOTE_MAX } from "@fa/shared";
import { Archive } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useAddCandidateNote, useArchiveCandidateNote, useCandidateNotes, type CandidateNote } from "./queries";

/** The candidate's dated notes, newest first, with a form to add one and an archive button on your own notes while the candidate is active (T-793, F-030, T-809). */
export function CandidateNotes({ candidateId, canAdd }: { candidateId: string; canAdd: boolean }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidateNotes(candidateId, page);
  const me = useCurrentUser();
  const archive = useArchiveCandidateNote();
  const [archiving, setArchiving] = useState<CandidateNote | null>(null);

  const onArchive = (note: CandidateNote) => {
    archive.mutate(
      { id: candidateId, noteId: note.id },
      {
        onSuccess: () => {
          setArchiving(null);
          toast.success("Note archived.");
        },
        onError: (e) => {
          setArchiving(null);
          toast.error(errorMessage(e));
        },
      },
    );
  };

  return (
    <section aria-labelledby="candidate-notes-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="candidate-notes-heading" className="sr-only">
        Note log
      </h3>
      {canAdd && <AddNote candidateId={candidateId} onAdded={() => setPage(1)} />}
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No notes yet.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((note) => (
              <li key={note.id} className="flex items-start justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                <div className="grid min-w-0 gap-0.5">
                  <span className="break-words whitespace-pre-line">{note.body}</span>
                  <span className="text-xs text-muted-foreground">
                    {note.author.id === me.id ? "You" : note.author.name} · {formatDateTimeWithYear(note.createdAt)}
                  </span>
                </div>
                {canAdd && note.author.id === me.id && (
                  <Button type="button" variant="ghost" size="icon-sm" aria-label="Archive note" onClick={() => setArchiving(note)}>
                    <Archive />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title="Archive this note?"
        description="It is hidden from everyone who sees this candidate. You cannot bring it back."
        confirmLabel="Archive note"
        pending={archive.isPending}
        onConfirm={() => archiving && onArchive(archiving)}
      />
    </section>
  );
}

function AddNote({ candidateId, onAdded }: { candidateId: string; onAdded: () => void }) {
  const add = useAddCandidateNote();
  const [body, setBody] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    add.mutate(
      { id: candidateId, body },
      {
        onSuccess: () => {
          setBody("");
          onAdded();
          toast.success("Note added.");
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={add.error} className="grid gap-2">
      <Field id="body" label="Add a note">
        <Textarea
          id="body"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={CANDIDATE_NOTE_MAX}
          rows={3}
          placeholder="What you heard on the call, what to do next"
        />
      </Field>
      <FormErrorNote />
      <Button type="submit" size="sm" className="w-fit" disabled={add.isPending || body.trim() === ""}>
        {add.isPending ? "Adding…" : "Add note"}
      </Button>
    </Form>
  );
}
