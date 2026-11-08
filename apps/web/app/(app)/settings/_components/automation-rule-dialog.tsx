"use client";

import {
  AUTOMATION_ACTION_LABEL,
  AUTOMATION_ACTION_PERSON_LABEL,
  AUTOMATION_ACTION_TEXT_LABEL,
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_ACTIONS_MAX,
  AUTOMATION_DUE_DAYS_MAX,
  AUTOMATION_EVENT_FIELDS,
  AUTOMATION_EVENT_LABEL,
  AUTOMATION_EVENTS,
  AUTOMATION_NAME_MAX,
  AUTOMATION_OP_LABEL,
  AUTOMATION_OPS,
  AUTOMATION_TEXT_MAX,
  STAGES,
  type AutomationActionType,
  type AutomationEvent,
  type AutomationOp,
  type Stage,
} from "@fa/shared";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ChoiceGroup } from "@/components/patterns/choice-group";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import type { PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { wholeOrNull } from "@/lib/number-input";
import { useStageName } from "@/lib/pipeline-config";
import { AutomationPersonPicker } from "./automation-person-picker";
import { useCreateAutomationRule, useUpdateAutomationRule, type AutomationRule } from "./automation-queries";

type Draft = { key: number; type: AutomationActionType; person: PickerOption | null; text: string; dueInDays: string };

const SELECT = "h-9 w-full rounded-md border bg-background px-2 text-sm";

/** Add or edit a workflow rule (T-871, F-138): one event, optional stage conditions, up to three actions. */
export function AutomationRuleDialog({ open, rule, onOpenChange }: { open: boolean; rule: AutomationRule | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">{open && <RuleForm key={rule?.id ?? "new"} rule={rule} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function RuleForm({ rule, onDone }: { rule: AutomationRule | null; onDone: () => void }) {
  const stageLabel = useStageName();
  const stageLabels = Object.fromEntries(STAGES.map((s) => [s, stageLabel(s)])) as Record<Stage, string>;
  const create = useCreateAutomationRule();
  const update = useUpdateAutomationRule();
  const mutation = rule ? update : create;
  const stageCondition = rule?.conditions.find((c) => c.field === "stage");
  const [name, setName] = useState(rule?.name ?? "");
  const [event, setEvent] = useState<AutomationEvent>(rule?.event ?? AUTOMATION_EVENTS[1]);
  const [op, setOp] = useState<AutomationOp>(stageCondition?.op ?? "IN");
  const [stages, setStages] = useState<Stage[]>(STAGES.filter((s) => stageCondition?.values.includes(s)));
  const [next, setNext] = useState(100);
  const [actions, setActions] = useState<Draft[]>(
    rule?.actions.map((a, i) => ({ key: i, type: a.type, person: { id: a.userId, title: a.userName, detail: "Chosen" }, text: a.text, dueInDays: a.dueInDays === null ? "" : String(a.dueInDays) })) ?? [
      { key: 0, type: "NOTIFY", person: null, text: "", dueInDays: "" },
    ],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const filterable = AUTOMATION_EVENT_FIELDS[event].includes("stage");

  const patch = (key: number, change: Partial<Draft>) => setActions((list) => list.map((a) => (a.key === key ? { ...a, ...change } : a)));

  const onSubmit = (submitted: React.FormEvent<HTMLFormElement>) => {
    submitted.preventDefault();
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = "Enter a name for the rule.";
    actions.forEach((a) => {
      if (!a.person) found[`person-${a.key}`] = "Choose a person.";
      if (!a.text.trim()) found[`text-${a.key}`] = "Enter the text.";
    });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body = {
      name: name.trim(),
      event,
      conditions: filterable && stages.length > 0 ? [{ field: "stage" as const, op, values: stages }] : [],
      actions: actions.flatMap((a) => (a.person ? [{ type: a.type, userId: a.person.id, text: a.text.trim(), ...(a.type === "CREATE_TASK" ? { dueInDays: wholeOrNull(a.dueInDays) } : {}) }] : [])),
    };
    const done = {
      onSuccess: () => {
        toast.success("Rule saved.");
        onDone();
      },
    };
    if (rule) update.mutate({ id: rule.id, body }, done);
    else create.mutate(body, done);
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{rule ? "Edit rule" : "Add rule"}</DialogTitle>
        <DialogDescription>When the event happens and the conditions hold, the actions run as you. Rules run after the change is saved and never stop it.</DialogDescription>
      </DialogHeader>
      <Field id="rule-name" name="name" label="Name" required error={errors.name}>
        <Input id="rule-name" value={name} maxLength={AUTOMATION_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="Ask for approval when someone is selected" />
      </Field>
      <Field id="rule-event" name="event" label="When" required>
        <select
          id="rule-event"
          className={SELECT}
          value={event}
          onChange={(e) => {
            setEvent(e.target.value as AutomationEvent);
            setStages([]);
          }}
        >
          {AUTOMATION_EVENTS.map((e) => (
            <option key={e} value={e}>
              {AUTOMATION_EVENT_LABEL[e]}
            </option>
          ))}
        </select>
      </Field>
      {filterable ? (
        <div className="grid gap-2">
          <Field id="rule-op" label="Only when the new stage" hint="Leave every stage unticked to run for any stage.">
            <select id="rule-op" className={SELECT} value={op} onChange={(e) => setOp(e.target.value as AutomationOp)}>
              {AUTOMATION_OPS.map((o) => (
                <option key={o} value={o}>
                  {AUTOMATION_OP_LABEL[o]}
                </option>
              ))}
            </select>
          </Field>
          <ChoiceGroup legend="Stages" hint="Choose the stages." options={STAGES} labels={stageLabels} chosen={stages} onChange={setStages} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">This event runs the rule every time. It has nothing to filter on.</p>
      )}
      <div className="grid gap-3">
        <p className="text-sm font-medium">Then</p>
        {actions.map((a, index) => (
          <fieldset key={a.key} className="grid gap-3 rounded-lg border p-3">
            <legend className="px-1 text-xs text-muted-foreground">Action {index + 1}</legend>
            <Field id={`action-type-${a.key}`} label="Do this">
              <select id={`action-type-${a.key}`} className={SELECT} value={a.type} onChange={(e) => patch(a.key, { type: e.target.value as AutomationActionType })}>
                {AUTOMATION_ACTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {AUTOMATION_ACTION_LABEL[t]}
                  </option>
                ))}
              </select>
            </Field>
            <AutomationPersonPicker id={`action-person-${a.key}`} label={AUTOMATION_ACTION_PERSON_LABEL[a.type]} selected={a.person} onSelect={(person) => patch(a.key, { person })} error={errors[`person-${a.key}`]} />
            <Field id={`action-text-${a.key}`} label={AUTOMATION_ACTION_TEXT_LABEL[a.type]} required error={errors[`text-${a.key}`]} hint={filterable ? "The new stage is added to it for you." : undefined}>
              <Input id={`action-text-${a.key}`} value={a.text} maxLength={AUTOMATION_TEXT_MAX} onChange={(e) => patch(a.key, { text: e.target.value })} />
            </Field>
            {a.type === "CREATE_TASK" && (
              <Field id={`action-due-${a.key}`} label="Due in days" hint={`Leave empty for no due date. Up to ${AUTOMATION_DUE_DAYS_MAX}.`}>
                <Input id={`action-due-${a.key}`} inputMode="numeric" value={a.dueInDays} onChange={(e) => patch(a.key, { dueInDays: e.target.value })} />
              </Field>
            )}
            {actions.length > 1 && (
              <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setActions((list) => list.filter((x) => x.key !== a.key))} aria-label={`Remove action ${index + 1}`}>
                <Trash2 /> Remove
              </Button>
            )}
          </fieldset>
        ))}
        {actions.length < AUTOMATION_ACTIONS_MAX && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => {
              setActions((list) => [...list, { key: next, type: "NOTIFY", person: null, text: "", dueInDays: "" }]);
              setNext(next + 1);
            }}
          >
            <Plus /> Add action
          </Button>
        )}
      </div>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
