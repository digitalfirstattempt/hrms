"use client";

import { isSystemEnteredStage, PIPELINE_CHECKS, PIPELINE_CHECK_LABEL, PIPELINE_STAGE_LABEL_MAX, STAGES, STAGE_LABEL, stageName, type PipelineCheck, type Stage } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { PipelineStageRule } from "@/lib/pipeline-config";
import { useUpdatePipelineStage } from "./pipeline-config-queries";

function toggle<T>(list: T[], item: T, on: boolean): T[] {
  return on ? [...list, item] : list.filter((x) => x !== item);
}

/** Edit one stage's rule (T-836, F-103): its name, whether it is on, where candidates may come from and what must be filled in. */
export function PipelineStageDialog({ rule, rules, onOpenChange }: { rule: PipelineStageRule | null; rules: PipelineStageRule[]; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={rule !== null} onOpenChange={onOpenChange}>
      <DialogContent>{rule && <StageForm key={rule.stage} rule={rule} rules={rules} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function StageForm({ rule, rules, onDone }: { rule: PipelineStageRule; rules: PipelineStageRule[]; onDone: () => void }) {
  const update = useUpdatePipelineStage();
  const [label, setLabel] = useState(rule.label ?? "");
  const [enabled, setEnabled] = useState(rule.enabled);
  const [allowedFrom, setAllowedFrom] = useState<Stage[]>(rule.allowedFrom);
  const bySystem = isSystemEnteredStage(rule.stage);
  const [checks, setChecks] = useState<PipelineCheck[]>(rule.requiredChecks);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    update.mutate(
      { stage: rule.stage, body: { label: label.trim() || null, enabled, allowedFrom: bySystem ? [] : allowedFrom, requiredChecks: bySystem ? [] : checks } },
      {
        onSuccess: () => {
          toast.success(`${STAGE_LABEL[rule.stage]} saved.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={update.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Edit {stageName(rules, rule.stage)}</DialogTitle>
        <DialogDescription>The rules apply when a person moves a candidate into this stage. Moves the system makes, such as scheduling an interview, are not held to them.</DialogDescription>
      </DialogHeader>
      <Field id="stage-label" label="Name" hint={`Leave empty to keep "${STAGE_LABEL[rule.stage]}".`}>
        <Input id="stage-label" value={label} maxLength={PIPELINE_STAGE_LABEL_MAX} onChange={(event) => setLabel(event.target.value)} placeholder={STAGE_LABEL[rule.stage]} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={enabled} disabled={!rule.canSwitchOff} onChange={(event) => setEnabled(event.target.checked)} />
        <span>Candidates can be moved into this stage{!rule.canSwitchOff && " (always on: the system uses it)"}</span>
      </label>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Candidates may come from</legend>
        <p className="text-xs text-muted-foreground">{bySystem ? "The system moves candidates into this stage, so this cannot be set." : "Tick none to allow every stage."}</p>
        <div className="grid gap-1 sm:grid-cols-2">
          {STAGES.filter((s) => s !== rule.stage).map((s) => (
            <label key={s} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={!bySystem && allowedFrom.includes(s)} disabled={bySystem} onChange={(event) => setAllowedFrom(toggle(allowedFrom, s, event.target.checked))} />
              <span>{stageName(rules, s)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Must be filled in first</legend>
        {bySystem && <p className="text-xs text-muted-foreground">The system moves candidates into this stage, so this cannot be set.</p>}
        <div className="grid gap-1">
          {PIPELINE_CHECKS.map((check) => (
            <label key={check} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={!bySystem && checks.includes(check)} disabled={bySystem} onChange={(event) => setChecks(toggle(checks, check, event.target.checked))} />
              <span>{PIPELINE_CHECK_LABEL[check]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
