import { notificationKindHref, type NotificationKind } from "@fa/shared";

type Notice = { kind: NotificationKind; month: string | null };

/** Where a notification opens: the kind's page from `@fa/shared`; a reward notice opens its own month so the reward is on screen (T-436). */
|||||||
/** The page a notification opens (`notificationHref` adds the reward's month). */
const NOTIFICATION_HREF: Record<NotificationKind, string> = {
  TASK_ASSIGNED: "/tasks",
  FOLLOW_UP_ASSIGNED: "/follow-ups",
  MEETING_INVITED: "/tasks?view=meetings",
  MEETING_RESCHEDULED: "/tasks?view=meetings",
  MEETING_CANCELLED: "/tasks?view=meetings",
  LEAVE_ASKED: "/attendance?tab=leave&view=decide",
  LEAVE_DECIDED: "/attendance?tab=leave",
  LEAVE_CANCELLED: "/attendance?tab=leave",
  REWARD_GIVEN: "/performance?tab=rewards",
  INTERVIEW_REMINDER: "/interviews",
  INCENTIVE_APPROVED: "/incentives",
};

/** Where a notification opens; a reward notice opens its own month so the reward is on screen (T-436). */
/** The page a notification opens (`notificationHref` adds the reward's month). */
const NOTIFICATION_HREF: Record<NotificationKind, string> = {
  TASK_ASSIGNED: "/tasks",
  FOLLOW_UP_ASSIGNED: "/follow-ups",
  MEETING_INVITED: "/tasks?view=meetings",
  MEETING_RESCHEDULED: "/tasks?view=meetings",
  MEETING_CANCELLED: "/tasks?view=meetings",
  LEAVE_ASKED: "/attendance?tab=leave&view=decide",
  LEAVE_DECIDED: "/attendance?tab=leave",
  LEAVE_CANCELLED: "/attendance?tab=leave",
  REWARD_GIVEN: "/performance?tab=rewards",
  INTERVIEW_REMINDER: "/interviews",
  INCENTIVE_APPROVED: "/incentives",
  STAGE_CHANGE_ASKED: "/candidates/requests",
  STAGE_CHANGE_DECIDED: "/candidates/requests",
};

/** Where a notification opens; a reward notice opens its own month so the reward is on screen (T-436). */
export function notificationHref(n: Notice): string {
  const href = notificationKindHref(n.kind);
  return n.kind === "REWARD_GIVEN" && n.month ? `${href}&month=${n.month}` : href;
}
