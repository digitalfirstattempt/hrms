import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_EVENT_FIELDS,
  AUTOMATION_FIELD_LABEL,
  AUTOMATION_FIELD_VALUES,
  AUTOMATION_FIELDS,
  AUTOMATION_OPS,
  AUTOMATION_TEXT_MAX,
  STAGE_LABEL,
  STAGES,
  type AutomationAction,
  type AutomationCondition,
  type AutomationEvent,
  type Stage,
} from '@fa/shared';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads a stored `conditions` column back. A malformed entry (the API never writes one) is dropped, so a bad row cannot throw into an event. */
export function parseConditions(value: unknown): AutomationCondition[] {
  if (!Array.isArray(value)) return [];
  const found: AutomationCondition[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const { field, op, values } = item;
    if (
      AUTOMATION_FIELDS.some((f) => f === field) &&
      AUTOMATION_OPS.some((o) => o === op) &&
      Array.isArray(values) &&
      values.every((v) => typeof v === 'string')
    ) {
      found.push({
        field: field as AutomationCondition['field'],
        op: op as AutomationCondition['op'],
        values: values as string[],
      });
    }
  }
  return found;
}

/** Reads a stored `actions` column back, as `parseConditions` does. */
export function parseActions(value: unknown): AutomationAction[] {
  if (!Array.isArray(value)) return [];
  const found: AutomationAction[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const { type, userId, text, dueInDays } = item;
    if (
      AUTOMATION_ACTION_TYPES.some((t) => t === type) &&
      typeof userId === 'string' &&
      typeof text === 'string'
    ) {
      found.push({
        type: type as AutomationAction['type'],
        userId,
        text,
        dueInDays: typeof dueInDays === 'number' ? dueInDays : null,
      });
    }
  }
  return found;
}

/** The sentence a rule's conditions are refused with, or null when they suit the event. */
export function conditionProblem(
  event: AutomationEvent,
  conditions: readonly AutomationCondition[],
): string | null {
  const allowed = AUTOMATION_EVENT_FIELDS[event];
  const seen = new Set<string>();
  for (const c of conditions) {
    if (!allowed.includes(c.field)) {
      return allowed.length === 0
        ? 'This event cannot be filtered. Remove the conditions.'
        : `This event cannot be filtered on ${AUTOMATION_FIELD_LABEL[c.field].toLowerCase()}.`;
    }
    if (seen.has(c.field)) {
      return `Use ${AUTOMATION_FIELD_LABEL[c.field].toLowerCase()} once.`;
    }
    seen.add(c.field);
    const offered = AUTOMATION_FIELD_VALUES[c.field];
    if (c.values.some((v) => !offered.some((o) => o === v))) {
      return 'Choose values from the list.';
    }
  }
  return null;
}

/** The sentence an action list is refused with, or null. A due date belongs to a task only. */
export function actionProblem(
  actions: readonly AutomationAction[],
): string | null {
  for (const a of actions) {
    if (a.type !== 'CREATE_TASK' && a.dueInDays != null) {
      return 'Only a task has a due date.';
    }
  }
  return null;
}

/** What the run adds to a message so it says which event it was: the new stage for a move, nothing for the rest. Never a name. */
export function contextOf(facts: Readonly<Record<string, string>>): string {
  const stage = facts.stage;
  return stage !== undefined && STAGES.some((s) => s === stage)
    ? ` (new stage: ${STAGE_LABEL[stage as Stage]})`
    : '';
}

/** The action's text with the event's context, kept within the text limit. */
export function withContext(text: string, context: string): string {
  const full = `${text}${context}`;
  return full.length <= AUTOMATION_TEXT_MAX
    ? full
    : `${full.slice(0, AUTOMATION_TEXT_MAX - 1)}…`;
}
