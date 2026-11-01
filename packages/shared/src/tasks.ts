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
 * Kinds a person cannot turn off in Settings (T-788, D-124), each with the reason shown beside its disabled toggle.
 * They are the ones that ask someone to act or tell them a decision about them. Every other kind can be muted.
 * The only list of which kinds are required: the API refuses to store a mute for one and the notification writer
 * ignores a stored one.
 */
const REQUIRED_NOTIFICATION_REASON: Partial<Record<NotificationKind, string>> = {
  LEAVE_ASKED: "Someone is waiting for your approval.",
  LEAVE_DECIDED: "It tells you the decision on your leave.",
  INCENTIVE_APPROVED: "It tells you a decision about your pay.",
  REWARD_GIVEN: "It tells you a reward was given to you.",
  STAGE_CHANGE_ASKED: "A Recruiter is waiting for your approval of a stage change.",
  STAGE_CHANGE_DECIDED: "It tells you the decision on your request.",
};

/** Why a kind cannot be turned off, or null when it can. */
export function requiredNotificationReason(kind: NotificationKind): string | null {
  return REQUIRED_NOTIFICATION_REASON[kind] ?? null;
}

export function isRequiredNotificationKind(kind: NotificationKind): boolean {
  return requiredNotificationReason(kind) !== null;
}

/** The kinds a person may mute, in `NOTIFICATION_KINDS` order. */
export const MUTABLE_NOTIFICATION_KINDS: readonly NotificationKind[] = NOTIFICATION_KINDS.filter((kind) => !isRequiredNotificationKind(kind));
