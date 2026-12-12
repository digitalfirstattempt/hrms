"use client";

import { CUSTOM_STAGE_LABEL_MAX, STAGES, type Stage } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useStageName, type CustomStage } from "@/lib/pipeline-config";
import { useCreateCustomStage, useRenameCustomStage } from "./pipeline-config-queries";

/**
 * Add a custom stage inside a fixed stage, or rename one (T-2456a, D-22456). `stage` null with `open` = add, starting on
 * `kind`; the fixed stage cannot change after adding.
 */
export function CustomStageDialog({
  open,
  stage,
  kind,
  onOpenChange,
}: {
  open: boolean;
  stage: CustomStage | null;
  kind: Stage;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <StageForm key={stage?.id ?? `new-${kind}`} stage={stage} kind={kind} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function StageForm({ stage, kind, onDone }: { stage: CustomStage | null; kind: Stage; onDone: () => void }) {
  const stageName = useStageName();
  const create = useCreateCustomStage();
  const rename = useRenameCustomStage();
  const mutation = stage ? rename : create;
  const [label, setLabel] = useState(stage?.label ?? "");
  const [picked, setPicked] = useState<Stage>(stage?.kind ?? kind);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = label.trim();
    if (!name) {
      setError("Enter a name for the stage.");
      return;
    }
    setError(null);
    const done = () => {
      toast.success(stage ? "Stage renamed." : "Stage added.");
      onDone();
    };
    if (stage) rename.mutate({ id: stage.id, label: name }, { onSuccess: done });
    else create.mutate({ kind: picked, label: name }, { onSuccess: done });
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{stage ? "Rename custom stage" : "Add custom stage"}</DialogTitle>
        <DialogDescription>
          A custom stage is one more board column inside a fixed stage. Candidates in it still count as {stageName(picked)} everywhere else, such as reports and invoices.
        </DialogDescription>
      </DialogHeader>
      <Field id="custom-stage-kind" name="kind" label="Inside stage" hint={stage ? "The stage cannot change once added." : undefined}>
        <select
          id="custom-stage-kind"
          value={picked}
          disabled={stage !== null}
          onChange={(e) => setPicked(STAGES.find((s) => s === e.target.value) ?? picked)}
          className="h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
        >
          {STAGES.map((s) => (
            <option key={s} value={s}>
              {stageName(s)}
            </option>
          ))}
        </select>
      </Field>
      <Field id="custom-stage-label" name="label" label="Name" required error={error}>
        <Input
          id="custom-stage-label"
          value={label}
          maxLength={CUSTOM_STAGE_LABEL_MAX}
          onChange={(e) => {
            setLabel(e.target.value);
            if (mutation.error) mutation.reset();
          }}
          placeholder="Client round 2"
        />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : stage ? "Save" : "Add stage"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
