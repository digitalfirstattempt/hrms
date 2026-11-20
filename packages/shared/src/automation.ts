import type { Role } from "./roles.js";
import { STAGES, type Stage } from "./stages.js";

/**
 * Workflow automation (T-871, F-138, D-318 to D-321). A rule is one event, a few conditions and a few actions. The events are the ones
 * the webhooks announce (a subset of `WEBHOOK_EVENTS`, T-872; T-1002 takes joining scheduled and invoice issued, T-989; bulk import stays out): a rule runs from the same
 * emission point, after the business action has committed, and never inside it. The Owner defines the rules; an approval is decided by the person the rule names.
 */
export const AUTOMATION_EVENTS = ["candidate.created", "submission.stage_changed", "joining.scheduled", "invoice.issued"] as const;
export type AutomationEvent = (typeof AUTOMATION_EVENTS)[number];

export const AUTOMATION_EVENT_LABEL: Record<AutomationEvent, string> = {
  "candidate.created": "A candidate is added",
  "submission.stage_changed": "A submission moves to another stage",
  "joining.scheduled": "A joining date is scheduled",
  "invoice.issued": "An invoice is issued",
};

/** What a condition may look at. Only facts the event itself carries: `stage` is the stage a submission moved to. */
export const AUTOMATION_FIELDS = ["stage"] as const;
export type AutomationField = (typeof AUTOMATION_FIELDS)[number];

export const AUTOMATION_FIELD_LABEL: Record<AutomationField, string> = { stage: "New stage" };

/** The fields each event can be filtered on. An event with none (a candidate added) runs its rule every time. */
export const AUTOMATION_EVENT_FIELDS: Record<AutomationEvent, readonly AutomationField[]> = {
  "candidate.created": [],
  "submission.stage_changed": ["stage"],
  "joining.scheduled": [],
  "invoice.issued": [],
};

/** A condition is stored in the rule's JSON and checked by the API, so these are not Prisma enums. */
export const AUTOMATION_OPS = ["IN", "NOT_IN"] as const;
export type AutomationOp = (typeof AUTOMATION_OPS)[number];

export const AUTOMATION_OP_LABEL: Record<AutomationOp, string> = { IN: "is one of", NOT_IN: "is none of" };

/** The values a field offers. */
export const AUTOMATION_FIELD_VALUES: Record<AutomationField, readonly Stage[]> = { stage: STAGES };

export type AutomationCondition = { field: AutomationField; op: AutomationOp; values: string[] };

/** What a rule can do, limited to what the app already has: tell someone, give someone a task, ask someone to approve. */
export const AUTOMATION_ACTION_TYPES = ["NOTIFY", "CREATE_TASK", "REQUEST_APPROVAL"] as const;
export type AutomationActionType = (typeof AUTOMATION_ACTION_TYPES)[number];

export const AUTOMATION_ACTION_LABEL: Record<AutomationActionType, string> = {
  NOTIFY: "Notify a person",
  CREATE_TASK: "Create a task",
  REQUEST_APPROVAL: "Request an approval",
};

/** What the action's `userId` is: who is told, who gets the task, who decides. */
export const AUTOMATION_ACTION_PERSON_LABEL: Record<AutomationActionType, string> = {
  NOTIFY: "Person to notify",
  CREATE_TASK: "Person who does the task",
  REQUEST_APPROVAL: "Person who approves",
};

/** What the action's `text` is: the sentence, the task title, the approval's question. */
export const AUTOMATION_ACTION_TEXT_LABEL: Record<AutomationActionType, string> = {
  NOTIFY: "Message",
  CREATE_TASK: "Task title",
  REQUEST_APPROVAL: "What is to be approved",
};

export type AutomationAction = { type: AutomationActionType; userId: string; text: string; dueInDays: number | null };

/** Prisma enum `AutomationRuleChangeKind`: one row per step of a rule's life, with who and when. */
export const AUTOMATION_RULE_CHANGE_KINDS = ["CREATED", "UPDATED", "PAUSED", "RESUMED", "ARCHIVED"] as const;
export type AutomationRuleChangeKind = (typeof AUTOMATION_RULE_CHANGE_KINDS)[number];

/** A rule change step as the Owner reads it in the rule's "Changes" list (T-2212). */
export const AUTOMATION_RULE_CHANGE_KIND_LABEL: Record<AutomationRuleChangeKind, string> = {
  CREATED: "Created",
  UPDATED: "Edited",
  PAUSED: "Paused",
  RESUMED: "Resumed",
  ARCHIVED: "Archived",
};

/**
 * Prisma enum `AutomationRunStatus`: how one run of a matching rule ended. SUCCEEDED every action worked, PARTIAL some did,
 * FAILED none did, BLOCKED the loop guard or the rate cap stopped it before any action.
 */
export const AUTOMATION_RUN_STATUSES = ["SUCCEEDED", "PARTIAL", "FAILED", "BLOCKED"] as const;
export type AutomationRunStatus = (typeof AUTOMATION_RUN_STATUSES)[number];

export const AUTOMATION_RUN_STATUS_LABEL: Record<AutomationRunStatus, string> = {
  SUCCEEDED: "Succeeded",
  PARTIAL: "Partly done",
  FAILED: "Failed",
  BLOCKED: "Stopped",
};

/** Prisma enum `AutomationApprovalStatus`. */
export const AUTOMATION_APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type AutomationApprovalStatus = (typeof AUTOMATION_APPROVAL_STATUSES)[number];

export const AUTOMATION_APPROVAL_STATUS_LABEL: Record<AutomationApprovalStatus, string> = {
  PENDING: "Waiting",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

/** Who defines, pauses and reads the log of rules: the Owner only. Deciding an approval is the named person's, whatever the role. */
export const AUTOMATION_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageAutomation(role: Role): boolean {
  return AUTOMATION_ROLES.some((r) => r === role);
}

export const AUTOMATION_NAME_MAX = 100;
export const AUTOMATION_TEXT_MAX = 200;
export const AUTOMATION_NOTE_MAX = 500;
/** A task made by a rule is due this many days after the event at most. */
export const AUTOMATION_DUE_DAYS_MAX = 60;
export const AUTOMATION_CONDITIONS_MAX = 3;
export const AUTOMATION_ACTIONS_MAX = 3;
/** Live (not archived) rules at most: every event reads them all. */
export const AUTOMATION_RULES_MAX = 50;
/** One rule runs at most this many times in a minute; more are stopped and one BLOCKED row says so (the loop guard's second layer). */
export const AUTOMATION_RUNS_PER_MINUTE = 30;

/** True when `value` is one of `AUTOMATION_EVENTS`. */
export function isAutomationEvent(value: unknown): value is AutomationEvent {
  return AUTOMATION_EVENTS.some((e) => e === value);
}

/** Whether every condition holds for the event's facts. A condition on a fact the event lacks does not hold. No conditions = always. */
export function conditionsHold(conditions: readonly AutomationCondition[], facts: Readonly<Record<string, string>>): boolean {
  return conditions.every((c) => {
    const fact = facts[c.field];
    if (fact === undefined) return false;
    const listed = c.values.includes(fact);
    return c.op === "IN" ? listed : !listed;
  });
}
