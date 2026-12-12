"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import type { PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveOnEnter } from "./inline-enter";
import { fieldMessage, unplacedMessages } from "@/lib/api/errors";
import { requirementCode } from "@/lib/codes";
import { useCreateRequirement, type CreateRequirementBody } from "@/app/(app)/requirements/_components/queries";
import { ClientQuestionsList } from "@/app/(app)/clients/_components/client-questions-inline";

/** The most openings the API takes (`MAX_OPENINGS` in the requirement DTO). */
const MAX_OPENINGS = 1000;

/** The API properties this form shows next to a field; every other sentence goes in the note under it. */
const SHOWN = new Set(["title", "openings"]);

/**
 * The `POST /requirements` body of the inline form (T-2459): the chosen client, the title and the openings, with one
 * sentence per field that is not right. `body` is null while any field is wrong.
 */
export function inlineRequirementBody(
  clientId: string,
  title: string,
  openings: string,
): { body: CreateRequirementBody | null; errors: { title?: string; openings?: string } } {
  const errors: { title?: string; openings?: string } = {};
  const name = title.trim();
  if (name === "") errors.title = "Enter the job title.";
  const text = openings.trim();
  const count = Number(text);
  if (text === "" || !Number.isInteger(count)) errors.openings = "Openings must be a whole number.";
  else if (count < 1) errors.openings = "Openings must be 1 or more.";
  else if (count > MAX_OPENINGS) errors.openings = `Openings can be at most ${MAX_OPENINGS}.`;
  if (errors.title || errors.openings) return { body: null, errors };
  // The rest are the API's defaults, sent because the contract names them: medium priority, no auto-fill rule, client name hidden from vendors.
  return {
    body: { clientId, title: name, openings: count, priority: "MEDIUM", filledRule: "OFF", autoReopen: true, showClientName: false },
    errors,
  };
}

/**
 * Add requirement inside Add to pipeline's requirement step (T-2459, D-22459): the title and openings for the chosen
 * client, the rest as the API defaults it, with that client's questions read-only and "Add question" for the Owner and
 * Managers (T-2460). On success the new requirement is chosen. A `<div>` with button actions,
 * because it sits inside the sheet's form and forms cannot nest; Enter in an input saves this form, not the sheet (`saveOnEnter`).
 */
export function InlineRequirementForm({
  clientId,
  onCreated,
  onCancel,
}: {
  clientId: string;
  onCreated: (requirement: PickerOption) => void;
  onCancel: () => void;
}) {
  const create = useCreateRequirement();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [openings, setOpenings] = useState("1");
  const [errors, setErrors] = useState<{ title?: string; openings?: string }>({});

  const save = () => {
    const built = inlineRequirementBody(clientId, title, openings);
    setErrors(built.errors);
    if (!built.body) return;
    create.mutate(built.body, {
      onSuccess: (saved) => {
        void queryClient.invalidateQueries({ queryKey: ["requirement-picker"] });
        void queryClient.invalidateQueries({ queryKey: ["client-picker"] });
        onCreated({
          id: saved.id,
          title: saved.title,
          detail: `${requirementCode(saved.code)} · ${saved.client.name}`,
          requiredFields: saved.client.requiredSubmissionFields,
          clientFields: saved.client.submissionCustomFields,
          clientId: saved.client.id,
        });
      },
    });
  };

  const error = create.error;
  const rest = error ? unplacedMessages(error, SHOWN) : [];
  return (
    <div role="group" aria-label="Add requirement" className="grid gap-3 rounded-lg border p-3" onKeyDown={saveOnEnter(save, create.isPending)}>
      <Field id="inline-requirement-title" label="Job title" required error={errors.title ?? fieldMessage(error, "title")}>
        <Input id="inline-requirement-title" value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} autoComplete="off" />
      </Field>
      <Field id="inline-requirement-openings" label="Openings" required error={errors.openings ?? fieldMessage(error, "openings")}>
        <Input
          id="inline-requirement-openings"
          type="number"
          min={1}
          max={MAX_OPENINGS}
          step={1}
          value={openings}
          onChange={(event) => setOpenings(event.target.value)}
          className="tabular"
        />
      </Field>
      <ClientQuestionsList clientId={clientId} />
      {rest.length > 0 && <ErrorNote>{rest.join(" ")}</ErrorNote>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" onClick={save} disabled={create.isPending}>
          {create.isPending ? "Adding…" : "Add requirement"}
        </Button>
      </div>
    </div>
  );
}
