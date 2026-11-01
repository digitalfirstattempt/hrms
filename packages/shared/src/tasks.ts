/** What a task is for (T-403). A follow-up is a call or WhatsApp message due on a date. The API's Prisma enum `TaskKind` uses this list. */
export const TASK_KINDS = ["TASK", "FOLLOW_UP"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  TASK: "Task",
  FOLLOW_UP: "Follow-up",
};

/** Progress of a task (T-403). The API's Prisma enum `TaskStatus` uses this list. */
export const TASK_STATUSES = ["TODO", "IN_PROGRESS", "DONE"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  TODO: "To do",
  IN_PROGRESS: "In progress",
  DONE: "Done",
};

/** One bell kind: the label Settings shows, the page it opens and, for a kind nobody may turn off, why. */
type NotificationKindDef = { label: string; href: string; required?: string };
|||||||
/** Why someone got an in-app notification (T-403, D-019). The API's Prisma enum `NotificationKind` uses this list. */
export const NOTIFICATION_KINDS = ["TASK_ASSIGNED", "FOLLOW_UP_ASSIGNED", "MEETING_INVITED", "MEETING_RESCHEDULED", "MEETING_CANCELLED", "LEAVE_ASKED", "LEAVE_DECIDED", "LEAVE_CANCELLED", "REWARD_GIVEN", "INTERVIEW_REMINDER", "INCENTIVE_APPROVED"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  TASK_ASSIGNED: "Task assigned",
  FOLLOW_UP_ASSIGNED: "Follow-up assigned",
  MEETING_INVITED: "Meeting invite",
  MEETING_RESCHEDULED: "Meeting moved",
  MEETING_CANCELLED: "Meeting cancelled",
  LEAVE_ASKED: "Leave asked",
  LEAVE_DECIDED: "Leave decided",
  LEAVE_CANCELLED: "Leave cancelled",
  REWARD_GIVEN: "Reward",
  INTERVIEW_REMINDER: "Interview reminder",
  INCENTIVE_APPROVED: "Incentive approved",
};
/** Why someone got an in-app notification (T-403, D-019). The API's Prisma enum `NotificationKind` uses this list. */
export const NOTIFICATION_KINDS = ["TASK_ASSIGNED", "FOLLOW_UP_ASSIGNED", "MEETING_INVITED", "MEETING_RESCHEDULED", "MEETING_CANCELLED", "LEAVE_ASKED", "LEAVE_DECIDED", "LEAVE_CANCELLED", "REWARD_GIVEN", "INTERVIEW_REMINDER", "INCENTIVE_APPROVED", "STAGE_CHANGE_ASKED", "STAGE_CHANGE_DECIDED"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  TASK_ASSIGNED: "Task assigned",
  FOLLOW_UP_ASSIGNED: "Follow-up assigned",
  MEETING_INVITED: "Meeting invite",
  MEETING_RESCHEDULED: "Meeting moved",
  MEETING_CANCELLED: "Meeting cancelled",
  LEAVE_ASKED: "Leave asked",
  LEAVE_DECIDED: "Leave decided",
  LEAVE_CANCELLED: "Leave cancelled",
  REWARD_GIVEN: "Reward",
  INTERVIEW_REMINDER: "Interview reminder",
  INCENTIVE_APPROVED: "Incentive approved",
  STAGE_CHANGE_ASKED: "Stage change asked",
  STAGE_CHANGE_DECIDED: "Stage change decided",
};

/**
 * Why someone got an in-app notification (T-403, D-019), the only place a kind is defined (T-804). A new kind is one
 * entry here plus its Prisma enum value (migration, append-only: `src/prisma/enums.spec.ts` fails until they match).
 * `href` is the page it opens (the web adds a reward's month, `notificationHref`). `required` is the short reason
 * shown beside the disabled toggle (T-788, D-124): give it to a kind that asks someone to act or tells them a
 * decision about them, which a person cannot mute and the writer never drops. No `required` = the person may mute it.
 */
const NOTIFICATION_KIND_DEFS = {
  TASK_ASSIGNED: { label: "Task assigned", href: "/tasks" },
  FOLLOW_UP_ASSIGNED: { label: "Follow-up assigned", href: "/follow-ups" },
  MEETING_INVITED: { label: "Meeting invite", href: "/tasks?view=meetings" },
  MEETING_RESCHEDULED: { label: "Meeting moved", href: "/tasks?view=meetings" },
  MEETING_CANCELLED: { label: "Meeting cancelled", href: "/tasks?view=meetings" },
  LEAVE_ASKED: { label: "Leave asked", href: "/attendance?tab=leave&view=decide", required: "Someone is waiting for your approval." },
  LEAVE_DECIDED: { label: "Leave decided", href: "/attendance?tab=leave", required: "It tells you the decision on your leave." },
  LEAVE_CANCELLED: { label: "Leave cancelled", href: "/attendance?tab=leave" },
  REWARD_GIVEN: { label: "Reward", href: "/performance?tab=rewards", required: "It tells you a reward was given to you." },
  INTERVIEW_REMINDER: { label: "Interview reminder", href: "/interviews" },
  INCENTIVE_APPROVED: { label: "Incentive approved", href: "/incentives", required: "It tells you a decision about your pay." },
  PAYSLIP_READY: { label: "Payslip ready", href: "/my-payslips" },
  EXPENSE_ASKED: { label: "Expense asked", href: "/expenses?status=PENDING", required: "An expense is waiting for your approval." },
  EXPENSE_DECIDED: { label: "Expense decided", href: "/expenses", required: "It tells you the decision on your expense." },
  POLICY_PUBLISHED: { label: "Policy to read", href: "/policies", required: "It asks you to read and confirm a policy." },
  ANNOUNCEMENT_POSTED: { label: "Announcement", href: "/announcements" },
} as const satisfies Record<string, NotificationKindDef>;
|||||||
const REQUIRED_NOTIFICATION_REASON: Partial<Record<NotificationKind, string>> = {
  LEAVE_ASKED: "Someone is waiting for your approval.",
  LEAVE_DECIDED: "It tells you the decision on your leave.",
  INCENTIVE_APPROVED: "It tells you a decision about your pay.",
  REWARD_GIVEN: "It tells you a reward was given to you.",
};
const REQUIRED_NOTIFICATION_REASON: Partial<Record<NotificationKind, string>> = {
  LEAVE_ASKED: "Someone is waiting for your approval.",
  LEAVE_DECIDED: "It tells you the decision on your leave.",
  INCENTIVE_APPROVED: "It tells you a decision about your pay.",
  REWARD_GIVEN: "It tells you a reward was given to you.",
  STAGE_CHANGE_ASKED: "A Recruiter is waiting for your approval of a stage change.",
  STAGE_CHANGE_DECIDED: "It tells you the decision on your request.",
};

export type NotificationKind = keyof typeof NOTIFICATION_KIND_DEFS;

/** Every kind, in the order above. The API's Prisma enum `NotificationKind` uses this list. */
export const NOTIFICATION_KINDS = Object.keys(NOTIFICATION_KIND_DEFS) as readonly NotificationKind[];

const KIND_DEFS: Record<NotificationKind, NotificationKindDef> = NOTIFICATION_KIND_DEFS;

export const NOTIFICATION_KIND_LABEL = Object.fromEntries(NOTIFICATION_KINDS.map((kind) => [kind, KIND_DEFS[kind].label])) as Record<NotificationKind, string>;

/** The page a kind's notification opens. */
export function notificationKindHref(kind: NotificationKind): string {
  return KIND_DEFS[kind].href;
}

/** Why a kind cannot be turned off in Settings, or null when it can (T-788, D-124). */
export function requiredNotificationReason(kind: NotificationKind): string | null {
  return KIND_DEFS[kind].required ?? null;
}

export function isRequiredNotificationKind(kind: NotificationKind): boolean {
  return requiredNotificationReason(kind) !== null;
}

/** The kinds a person may mute, in `NOTIFICATION_KINDS` order. */
export const MUTABLE_NOTIFICATION_KINDS: readonly NotificationKind[] = NOTIFICATION_KINDS.filter((kind) => !isRequiredNotificationKind(kind));
