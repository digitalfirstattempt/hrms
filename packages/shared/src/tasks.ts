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
