"use client";

import { JOB_DESCRIPTION_INPUT_MAX, aiOffReason } from "@fa/shared";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { useDraftJobDescription, useJobDescriptionStatus } from "./queries";

/**
 * "Write with AI" for the job description (T-801, F-025). Opens a small panel for skills, experience and
 * client notes; with the job title from the form it asks the API for a draft and hands the text to
 * `onDraft`. The API gets only these four typed values, never a record, and saves nothing: the person
 * edits the text and saves the requirement. With AI off for the agency (the default) or no key on the server
 * the same panel fills a template instead, and nothing goes to an AI service (T-1910, D-1910).
 */
/** Who wrote a draft: the AI service, or the template used when AI is off (`RULES`). */
export type JobDescriptionSource = components["schemas"]["JobDescriptionDraftResponse"]["source"];

export function JobDescriptionWriter({ getTitle, onDraft }: { getTitle: () => string; onDraft: (text: string, source: JobDescriptionSource) => void }) {
  const status = useJobDescriptionStatus(true);
  const draft = useDraftJobDescription();
  const [open, setOpen] = useState(false);
  const [skills, setSkills] = useState("");
  const [experience, setExperience] = useState("");
  const [notes, setNotes] = useState("");
  const [titleError, setTitleError] = useState<string | null>(null);

  const enabled = status.data?.enabled === true;
  const ready = status.data !== undefined;
  const off = status.data && aiOffReason(status.data);

  const write = () => {
    const title = getTitle();
    if (title === "") {
      setTitleError("Enter the job title first.");
      return;
    }
    setTitleError(null);
    draft.mutate(
      { title, skills: skills.trim() || null, experience: experience.trim() || null, notes: notes.trim() || null },
      {
        onSuccess: ({ description, source }) => {
          onDraft(description, source);
          setOpen(false);
        },
      },
    );
  };
  // Enter in a small input would submit the whole requirement form.
  const onEnter = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (!draft.isPending) write();
  };

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!ready} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Sparkles aria-hidden />
          {enabled ? "Write with AI" : "Fill from template"}
        </Button>
        {off && <p className="text-xs text-muted-foreground">{off.title}. A template fills the description; you edit it.</p>}
      </div>
      {open && ready && (
        <div className="grid min-w-0 gap-3 rounded-lg border bg-muted/30 p-3" role="group" aria-label={enabled ? "Write with AI" : "Fill from template"}>
          <p className="text-xs text-muted-foreground">
            {enabled
              ? "The job title above and what you type here go to the AI service. Nothing else is sent, and nothing is saved until you save the requirement."
              : "The job title above and what you type here fill a template. Nothing goes to an AI service, and nothing is saved until you save the requirement."}
          </p>
          <Field id="ai-skills" label="Skills">
            <Input
              id="ai-skills"
              value={skills}
              maxLength={JOB_DESCRIPTION_INPUT_MAX.skills}
              onChange={(e) => setSkills(e.target.value)}
              onKeyDown={onEnter}
              placeholder="Hindi, English, typing"
              autoComplete="off"
            />
          </Field>
          <Field id="ai-experience" label="Experience">
            <Input
              id="ai-experience"
              value={experience}
              maxLength={JOB_DESCRIPTION_INPUT_MAX.experience}
              onChange={(e) => setExperience(e.target.value)}
              onKeyDown={onEnter}
              placeholder="1 to 3 years"
              autoComplete="off"
            />
          </Field>
          <Field id="ai-notes" label="Client notes">
            <Textarea
              id="ai-notes"
              value={notes}
              maxLength={JOB_DESCRIPTION_INPUT_MAX.notes}
              rows={3}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Shift, salary range, anything the client asked for"
            />
          </Field>
          {titleError && <ErrorNote size="xs">{titleError}</ErrorNote>}
          {draft.error && <ErrorNote size="xs">{errorMessage(draft.error)}</ErrorNote>}
          <div className="flex justify-end">
            <Button type="button" size="sm" disabled={draft.isPending} onClick={write}>
              {draft.isPending ? "Writing…" : enabled ? "Write draft" : "Fill template"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
