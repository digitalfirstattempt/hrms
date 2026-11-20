import {
  AUTOMATION_ACTION_LABEL,
  AUTOMATION_EVENT_LABEL,
  AUTOMATION_FIELD_LABEL,
  AUTOMATION_OP_LABEL,
  STAGE_LABEL,
  STAGES,
  type AutomationActionType,
  type AutomationCondition,
  type AutomationEvent,
  type Stage,
} from "@fa/shared";

type StageLabel = (stage: Stage) => string;

function nameOf(value: string, stageLabel: StageLabel): string {
  const stage = STAGES.find((s): s is Stage => s === value);
  return stage ? stageLabel(stage) : value;
}

/** A condition as one phrase: "New stage is one of Selected, Joined". */
export function describeCondition(condition: AutomationCondition, stageLabel: StageLabel = (stage) => STAGE_LABEL[stage]): string {
  const values = condition.values.map((value) => nameOf(value, stageLabel)).join(", ");
  return `${AUTOMATION_FIELD_LABEL[condition.field]} ${AUTOMATION_OP_LABEL[condition.op]} ${values}`;
}

/** An action as one phrase: "Create a task for Deepa: Call them (due in 2 days)". */
export function describeAction(action: { type: AutomationActionType; userName: string; text: string; dueInDays: number | null }): string {
  const due = action.type === "CREATE_TASK" && action.dueInDays !== null ? ` (due in ${action.dueInDays} ${action.dueInDays === 1 ? "day" : "days"})` : "";
  return `${AUTOMATION_ACTION_LABEL[action.type]}, ${action.userName}: ${action.text}${due}`;
}

/** A rule as a change row keeps it before or after one step (T-2154, D-22154c): actions name the person by id only. */
export type RuleSnapshot = {
  name: string;
  event: AutomationEvent;
  conditions: AutomationCondition[];
  actions: { type: AutomationActionType; userId: string; text: string; dueInDays: number | null }[];
  active: boolean;
  archived: boolean;
};

/** One field of a rule that a step changed, in words, before and after; `before` null = the rule did not exist yet. */
export type RuleChangeLine = { label: string; before: string[] | null; after: string[] };

function snapshotParts(rule: RuleSnapshot, stageLabel: StageLabel, personName: (userId: string) => string): [string, string[]][] {
  return [
    ["Name", [rule.name]],
    ["When", [AUTOMATION_EVENT_LABEL[rule.event]]],
    ["Conditions", rule.conditions.length > 0 ? rule.conditions.map((c) => describeCondition(c, stageLabel)) : ["None"]],
    ["Actions", rule.actions.map((a) => describeAction({ ...a, userName: personName(a.userId) }))],
    ["Status", [rule.archived ? "Archived" : rule.active ? "Active" : "Paused"]],
  ];
}

/**
 * What one step changed (T-2212): each field whose words differ before and after, in a fixed order. A created rule
 * has no "before", so every field is listed. No "after" (a step logged before previous values were kept) gives none.
 * The snapshot names people by id; `personName` turns an id into a name the screen knows.
 */
export function ruleChangeLines(
  before: RuleSnapshot | null,
  after: RuleSnapshot | null,
  personName: (userId: string) => string,
  stageLabel: StageLabel = (stage) => STAGE_LABEL[stage],
): RuleChangeLine[] {
  if (!after) return [];
  const afterParts = snapshotParts(after, stageLabel, personName);
  if (!before) return afterParts.map(([label, value]) => ({ label, before: null, after: value }));
  const beforeParts = snapshotParts(before, stageLabel, personName);
  return afterParts.flatMap(([label, value], i) => {
    const old = beforeParts[i][1];
    return old.join("\n") === value.join("\n") ? [] : [{ label, before: old, after: value }];
  });
}
