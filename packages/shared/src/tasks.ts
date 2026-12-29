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
/**
 * Why someone got an in-app notification (T-403, D-019), the only place a kind is defined (T-804). A new kind is one
 * entry here plus its Prisma enum value (migration, append-only: `src/prisma/enums.spec.ts` fails until they match).
 * `href` is the page it opens (the web adds a reward's month or a client's sheet, `notificationHref`). `required` is the short reason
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
  STAGE_CHANGE_ASKED: { label: "Stage change asked", href: "/candidates/requests", required: "Someone is waiting for your approval of a stage change." },
  STAGE_CHANGE_DECIDED: { label: "Stage change decided", href: "/candidates/requests", required: "It tells you the decision on your request." },
  REWARD_CLAIMED: { label: "Reward claimed", href: "/performance?tab=rewards" },
  CANDIDATE_JOINED: { label: "Candidate joined", href: "/candidates" },
  REQUIREMENT_AUTO_STATUS: { label: "Job closed or reopened", href: "/requirements" },
  COLLECTION_ESCALATED: { label: "Invoice escalated", href: "/invoices/collections?focus=ESCALATED", required: "An overdue invoice was handed to you to follow up." },
  VENDOR_TICKET_RAISED: { label: "Vendor ticket raised", href: "/vendors/tickets?status=OPEN", required: "A vendor raised a submission or payout dispute for you to look at." },

  SLA_BREACHED: { label: "SLA breached", href: "/sla?state=BREACHED" },
  INVOICE_OVERDUE: { label: "Invoice overdue", href: "/invoices/collections" },
  WRITE_OFF_ASKED: { label: "Write-off asked", href: "/invoices/write-offs?status=PENDING", required: "A write-off is waiting for your approval." },
  WRITE_OFF_DECIDED: { label: "Write-off decided", href: "/invoices/write-offs", required: "It tells you the decision on your write-off request." },
  DISPUTE_ASKED: { label: "Dispute resolution asked", href: "/invoices/disputes?status=PENDING_APPROVAL", required: "A billing dispute resolution is waiting for your approval." },
  DISPUTE_DECIDED: { label: "Dispute decided", href: "/invoices/disputes", required: "It tells you the decision on your dispute resolution." },
  REQUIREMENT_APPROVAL_ASKED: { label: "Job approval asked", href: "/requirements?approval=PENDING", required: "A job is waiting for your approval before it is released." },
  REQUIREMENT_APPROVAL_DECIDED: { label: "Job approval decided", href: "/requirements", required: "It tells you the decision on your job." },
  VENDOR_DOCUMENT_DUE: { label: "Vendor document due", href: "/vendors?reviewDue=true" },
  REPLACEMENT_DEADLINE: { label: "Replacement deadline", href: "/joinings?view=replacements" },
  INVOICE_APPROVAL_ASKED: { label: "Invoice approval asked", href: "/invoices/drafts?status=PENDING", required: "An invoice draft is waiting for your approval." },
  INVOICE_APPROVAL_DECIDED: { label: "Invoice approval decided", href: "/invoices/drafts", required: "It tells you the decision on your invoice draft." },
  AUTOMATION_NOTICE: { label: "Automation notice", href: "/settings?section=automation" },
  AUTOMATION_APPROVAL_ASKED: { label: "Automation approval asked", href: "/settings?section=automation-approvals", required: "A rule asked you to approve something." },
  AUTOMATION_APPROVAL_DECIDED: { label: "Automation approval decided", href: "/settings?section=automation", required: "It tells you the decision on an approval your rule asked for." },
  DISBURSEMENT_FAILED: { label: "Salary payment failed", href: "/payroll?tab=disbursement&exceptions=1", required: "A salary payment the bank refused needs to be paid again." },
  DISBURSEMENT_REVERSED: { label: "Salary payment reversed", href: "/payroll?tab=disbursement&exceptions=1", required: "The bank took a salary payment back and it needs to be paid again." },
  FEE_REVISION_ASKED: { label: "Fee revision asked", href: "/clients", required: "A fee revision is waiting for your approval." },
  FEE_REVISION_DECIDED: { label: "Fee revision decided", href: "/clients", required: "It tells you the decision on your fee revision." },
  VENDOR_FILE_SUBMITTED: { label: "Vendor file sent", href: "/vendors?filesWaiting=true" },
  RATE_ESCALATION_DUE: { label: "Rate escalation due", href: "/clients/renewals?tab=escalations&due=1" },
  AGREEMENT_RENEWAL_DUE: { label: "Agreement renewal due", href: "/clients/renewals" },
  PLAN_LIMIT_NOTICE: { label: "Plan limit", href: "/subscription" },
  SUBSCRIPTION_EXPIRY: { label: "Plan expiry", href: "/subscription" },
  SUBSCRIPTION_EXPIRY_INFO: { label: "Plan expiry notice", href: "/dashboard" },
  PLATFORM_INVOICE_ISSUED: { label: "Plan invoice issued", href: "/plan-billing", required: "It tells you a subscription invoice was issued to your agency." },
  AGENCY_REQUEST_PENDING: { label: "Agency request", href: "/agency-registrations?status=PENDING_APPROVAL", required: "A new agency confirmed its email and waits for your approval." },
  PLATFORM_INVOICE_OVERDUE: { label: "Plan invoice overdue", href: "/plan-billing", required: "An unpaid subscription invoice can restrict your workspace." },
  SUPPORT_REQUEST_RAISED: { label: "Support request raised", href: "/support?view=platform", required: "An agency asked the platform for help." },
  SUPPORT_REQUEST_UPDATED: { label: "Support request update", href: "/support", required: "It tells you the platform took or ended your support request." },
  HEADCOUNT_UNDER_COMMITMENT: { label: "Headcount under commitment", href: "/clients", required: "A client contract now has fewer people deployed than the headcount it commits to." },
  CANDIDATE_SELECTED: { label: "Candidate selected", href: "/candidates" },
  INVOICE_EXPECTED_DUE: { label: "Expected invoice due", href: "/invoices/billing-due" },
  INTERVIEW_RESCHEDULE_FOLLOW_UP: { label: "Rescheduled interview", href: "/interviews" },
  INTERVIEW_PENDING_OUTCOME: { label: "Interview result pending", href: "/interviews?result=PENDING" },
  SHORTFALL_RAISED: { label: "Hours shortfall", href: "/attendance?tab=shortfalls", required: "Someone who reports to you finished a day under the active-hours target and waits for your decision." },
  CANDIDATE_REUSED: { label: "Candidate reused on another job", href: "/candidates" },
  SHORTFALL_DECIDED: { label: "Hours shortfall decided", href: "/attendance", required: "It tells you the decision on a day you finished under the active-hours target." },
  JOB_APPLICATION_RECEIVED: { label: "New job application", href: "/candidates/applications" },
  VENDOR_PAYOUT_DUE: { label: "Vendor payout due", href: "/payments?tab=vendors" },
  VENDOR_PAYOUT_APPROVED: { label: "Vendor payout approved", href: "/payments?tab=vendors", required: "A vendor payout was approved and waits for payment." },
  VENDOR_PAYOUT_OVERDUE: { label: "Vendor payout overdue", href: "/payments?tab=vendors" },
  INCENTIVE_DUE: { label: "Incentive due", href: "/incentives" },
  INCENTIVE_OVERDUE: { label: "Incentive overdue", href: "/incentives" },
  REPLACEMENT_OVERDUE: { label: "Replacement deadline missed", href: "/joinings?view=replacements", required: "A replacement deadline passed; decide whether the vendor owes a liability." },
  CLIENT_INQUIRY_ROUTED: { label: "Client inquiry for you", href: "/clients/prospects?tab=inquiries", required: "A client inquiry, or a rule that routes them, was handed to you." },
  REQUIREMENT_COVER: { label: "Job cover started or ended", href: "/requirements", required: "It tells you a job was handed to you or back to you for a cover." },
  CLIENT_COVER: { label: "Client cover started or ended", href: "/clients", required: "It tells you a client was handed to you or back to you for a cover." },
  VENDOR_COVER: { label: "Vendor cover started or ended", href: "/vendors", required: "It tells you a vendor was handed to you or back to you for a cover." },
  VENDOR_REGISTERED: { label: "Vendor registered", href: "/vendors/onboarding?state=NOT_SUBMITTED" },
  VENDOR_APPROVAL_ASKED: { label: "Vendor submitted for approval", href: "/vendors/onboarding?state=SUBMITTED", required: "A vendor is waiting for you to review it." },
  VENDOR_CORRECTION_ASKED: { label: "Vendor correction asked", href: "/vendors/onboarding?state=CORRECTION" },
  VENDOR_APPROVED: { label: "Vendor approved", href: "/vendors/onboarding?state=APPROVED" },
  VENDOR_REJECTED: { label: "Vendor rejected", href: "/vendors/onboarding?state=REJECTED" },
  VENDOR_REPLACEMENT_DEADLINE: { label: "Vendor replacement reminder", href: "/joinings?view=replacements" },
  JOINING_HANDOFF: { label: "Joining handed to you", href: "/joinings?view=pending", required: "You are the onboarding person for a selected candidate: confirm whether they joined." },
  VENDOR_AGREEMENT_PUBLISHED: { label: "New vendor agreement version", href: "/vendors" },
  VENDOR_CLAWBACK_PROPOSED: { label: "Vendor claw-back proposed", href: "/payments?tab=vendors" },
  VENDOR_CLAWBACK_APPROVED: { label: "Vendor claw-back approved", href: "/payments?tab=vendors" },
  RECEIPT_POSTED: { label: "Client receipt posted", href: "/payments?tab=receipts" },
  VENDOR_CANDIDATE_JOINED: { label: "Vendor candidate joined", href: "/payments?tab=vendors" },
  VENDOR_PORTAL_PAYOUT_DUE: { label: "Vendor payout reminder", href: "/payments?tab=vendors" },
  VENDOR_PORTAL_PAYOUT_PAID: { label: "Vendor payout paid", href: "/payments?tab=vendors" },
  CANDIDATE_DROPPED_AFTER_JOINING: { label: "Candidate dropped after joining", href: "/joinings?view=dropped" },
  REPLACEMENT_CASE_OPENED: { label: "Replacement case opened", href: "/joinings?view=replacements", required: "A candidate dropped inside the replacement period and a replacement must be found." },
  CANDIDATE_REASSIGNED: { label: "Candidate reassigned", href: "/candidates" },
  CLIENT_CONTRACT_ENDING: { label: "Client contract ending", href: "/clients" },
  CLIENT_DEPOSIT_EXPIRY: { label: "Client deposit expiring", href: "/invoices/deposits" },
  DEPLOYMENT_ENDING: { label: "Deployment ending", href: "/timesheets" },
  TASK_DUE: { label: "Task or follow-up due", href: "/tasks" },
  TASK_OVERDUE: { label: "Task or follow-up overdue", href: "/tasks" },
  JOINING_UPCOMING: { label: "Joining coming up", href: "/joinings" },
  MEETING_SOON: { label: "Meeting starting soon", href: "/tasks?view=meetings" },
  STAGE_MOVED: { label: "Candidate stage changed", href: "/candidates" },
  INTERVIEW_SCHEDULED: { label: "Interview scheduled", href: "/interviews" },
  INTERVIEW_RESULT: { label: "Interview result", href: "/interviews" },
  CLIENT_CREATED: { label: "Client added", href: "/clients" },
  VENDOR_CREATED: { label: "Vendor added", href: "/vendors" },
  EMPLOYEE_CREATED: { label: "Employee added", href: "/employees" },
  REQUIREMENT_CREATED: { label: "Job added", href: "/requirements" },
  REQUIREMENT_ASSIGNED: { label: "Job assigned", href: "/requirements" },
  REPLACEMENT_PERIOD_ENDED: { label: "Replacement period ended", href: "/payments?tab=vendors" },
} as const satisfies Record<string, NotificationKindDef>;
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
