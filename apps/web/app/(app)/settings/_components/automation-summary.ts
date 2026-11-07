import { AUTOMATION_ACTION_LABEL, AUTOMATION_FIELD_LABEL, AUTOMATION_OP_LABEL, STAGE_LABEL, STAGES, type AutomationActionType, type AutomationCondition, type Stage } from "@fa/shared";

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
