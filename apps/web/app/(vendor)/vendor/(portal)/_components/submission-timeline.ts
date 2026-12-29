import { missingVendorGateFields, STAGE_LABEL, VENDOR_CANDIDATE_STATUS_LABEL, VENDOR_SUBMISSION_GATE_LABEL, type ApplicationCallStatus, type Stage, type VendorCandidateStatus, type VendorPayoutWait } from "@fa/shared";
import type { Tone } from "@/components/patterns/status-badge";
import type { TimelineStep } from "@/components/patterns/status-timeline";
import { formatBusinessDate } from "@/lib/datetime";
import type { VendorSubmission } from "./queries";

/** The nine steps a vendor follows a candidate through (T-2375, D-22375, spec V7, PT-13), in order. */
export const TIMELINE_STEPS = [
  { id: "submitted", label: "Submitted" },
  { id: "screening", label: "Under screening" },
  { id: "shortlisted", label: "Shortlisted" },
  { id: "interview", label: "Interview" },
  { id: "selected", label: "Selected" },
  { id: "offer", label: "Offer" },
  { id: "joined", label: "Joined" },
  { id: "payout-eligible", label: "Payout eligible" },
  { id: "paid", label: "Paid" },
] as const;

const INTERVIEW = 3;
const SELECTED = 4;
const JOINED = 6;
const PAYOUT_ELIGIBLE = 7;
const PAID = 8;

/** The step a live pipeline stage proves. Interested and CV submitted prove no more than "Submitted". */
const STAGE_STEP: Record<Exclude<Stage, "DROPPED">, number> = {
  INTERESTED: 0,
  CV_SUBMITTED: 0,
  SCREENING: 1,
  INTERVIEW_SCHEDULED: INTERVIEW,
  INTERVIEW_COMPLETED: INTERVIEW,
  SELECTED,
  JOINED,
};

/** The step a status in the history proves; the ending statuses (Rejected, Not interested, Dropped) prove none. */
const STATUS_STEP: Partial<Record<VendorCandidateStatus, number>> = { SCHEDULED: INTERVIEW, DONE: INTERVIEW, SELECTED, JOINING: JOINED };

/** The pill's colour for each vendor-visible status (also the status pill in the table). */
export const VENDOR_STATUS_TONE: Record<VendorCandidateStatus, Tone> = {
  SCHEDULED: "info",
  DONE: "info",
  SELECTED: "success",
  JOINING: "success",
  REJECTED: "danger",
  NOT_INTERESTED: "warning",
  DROPPED: "danger",
};

/**
 * The pill of a candidate that is in no pipeline (T-2396): saved, but not put forward for a job (no job was chosen, or
 * the put-forward was refused or never sent). Never "Submitted": nothing proves that. One word for the table, the
 * dashboard and the timeline.
 */
export const NOT_PUT_FORWARD_LABEL = "Not put forward";

/**
 * The stage's name as a vendor reads it (T-2528). The first stage's default name, "Interested", is also a call status, so
 * beside "Not interested" or "Not called" it would contradict it: it reads "Submitted" there, the timeline's own word for
 * that stage. A name the agency chose itself is kept.
 */
export function vendorStageLabel(stage: Stage, label: string | null): string {
  const name = label ?? STAGE_LABEL[stage];
  return stage === "INTERESTED" && name === STAGE_LABEL.INTERESTED ? TIMELINE_STEPS[0].label : name;
}

/** The statuses that say the candidate went on, so an older "Not interested" call no longer holds. */
const WENT_ON: readonly VendorCandidateStatus[] = ["SCHEDULED", "DONE", "SELECTED", "JOINING"];

/**
 * What a vendor row says about the call (T-2528, D-22523): the status staff logged, or "NOT_CALLED" while nobody has,
 * on a job or not (T-2561). Null shows nothing: a call answer the row's status has since overtaken (called
 * "Interested", then ended "Not interested", or the reverse), so one row never says both.
 */
export function vendorCallStatus(submission: Pick<VendorSubmission, "status" | "callStatus">): ApplicationCallStatus | "NOT_CALLED" | null {
  const { status, callStatus } = submission;
  if (!callStatus) return "NOT_CALLED";
  if (callStatus === "INTERESTED" && status === "NOT_INTERESTED") return null;
  if (callStatus === "NOT_INTERESTED" && status !== null && WENT_ON.includes(status)) return null;
  return callStatus;
}

export type TimelineSubmission = Pick<
  VendorSubmission,
  "stage" | "status" | "statusLabel" | "submittedAt" | "payout" | "payoutAwaitsInvoice" | "resume" | "experienceMonths" | "currentLocation" | "currentCtcPaise" | "expectedCtcPaise" | "noticePeriodDays"
>;
/** One step of the API's status history (`GET /vendor-portal/submissions/:id/status-history`), any order. */
export type TimelineHistoryStep = { status: VendorCandidateStatus; at: string };

export type SubmissionTimeline = { status: { label: string; tone: Tone }; steps: TimelineStep[]; nextSteps: string };

/** The earliest instant in the history that proves `step`, or null. */
function provenAt(history: readonly TimelineHistoryStep[], step: number): string | null {
  const times = history.filter((entry) => STATUS_STEP[entry.status] === step).map((entry) => entry.at);
  return times.length === 0 ? null : times.reduce((first, at) => (at < first ? at : first));
}

/**
 * The read-only timeline of one submission (T-2375, D-22375): the furthest step the data proves is the current one,
 * the steps before it are done and the ones after it upcoming. Nothing is guessed:
 * - the stage proves a step (`STAGE_STEP`); a dropped or rejected candidate ends at the furthest step its history proves;
 * - Shortlisted and Offer have no stage of their own, so they are done only once a later step is proven, with no date;
 * - a date shows only where the API sent one: the submission time and the history's interview, selected and joined steps;
 * - "Payout eligible" needs a payout the API calls `eligible`: due or overdue by the Payouts page's own rule (not on
 *   hold, the client paid where the payout waits for that, and the replacement period over), so the two pages agree (T-2396); "Paid" a paid one.
 *   With no payout in the data (none raised, or a recruiter seat, which cannot read payouts) both stay upcoming;
 * - a candidate in no pipeline (`stage` null: saved, not put forward) proves no step at all, not even "Submitted":
 *   every step is upcoming, and the next-steps text says what is missing and who can add it (T-2396).
 * `history` is empty until it has loaded; `agencyName` is the vendor's agency, named in the next step (T-2508).
 */
export function submissionTimeline(submission: TimelineSubmission, history: readonly TimelineHistoryStep[], agencyName: string): SubmissionTimeline {
  if (submission.stage === null) {
    return {
      status: { label: NOT_PUT_FORWARD_LABEL, tone: "warning" },
      steps: TIMELINE_STEPS.map((step) => ({ id: step.id, label: step.label, state: "upcoming", at: null })),
      nextSteps: notPutForwardText(submission, agencyName),
    };
  }
  const ended = submission.stage === "DROPPED";
  let reached = 0;
  if (submission.stage === "DROPPED") reached = Math.max(0, ...history.map((entry) => STATUS_STEP[entry.status] ?? 0));
  else reached = STAGE_STEP[submission.stage];

  const payout = submission.payout;
  if (reached === JOINED && payout) {
    if (payout.status === "PAID") reached = PAID;
    else if (!ended && payout.status === "DUE" && payout.eligible) reached = PAYOUT_ELIGIBLE;
  }

  const at: Record<number, string | null> = {
    0: submission.submittedAt,
    [INTERVIEW]: provenAt(history, INTERVIEW),
    [SELECTED]: provenAt(history, SELECTED),
    [JOINED]: provenAt(history, JOINED),
  };
  const steps: TimelineStep[] = TIMELINE_STEPS.map((step, index) => ({
    id: step.id,
    label: step.label,
    state: index < reached ? "done" : index === reached ? "current" : "upcoming",
    at: index <= reached ? (at[index] ?? null) : null,
  }));

  const liveTone: Tone = reached >= SELECTED ? "success" : "info";
  const status = ended
    ? { label: submission.statusLabel ?? VENDOR_CANDIDATE_STATUS_LABEL[submission.status ?? "DROPPED"], tone: VENDOR_STATUS_TONE[submission.status ?? "DROPPED"] }
    : { label: TIMELINE_STEPS[reached]?.label ?? TIMELINE_STEPS[0].label, tone: liveTone };

  return { status, steps, nextSteps: nextStepsText(submission, reached, ended, agencyName) };
}

/** When an Expected payout becomes due (T-2508), by what it waits for. */
const EXPECTED_UNTIL: Record<VendorPayoutWait, string> = {
  CLIENT: "it becomes due after the client pays for this placement.",
  REPLACEMENT_PERIOD: "it becomes due once the replacement period is over. The day is on the Payouts page.",
  REVIEW: "it is under review, and becomes due once that is done.",
};

/** Worded as the vendor's joined notice (T-2341); no percent and no fee. */
const AWAITS_INVOICE = "The payout amount is set once the client is invoiced. It then shows on the Payouts page.";

function nextStepsText(submission: TimelineSubmission, reached: number, ended: boolean, agencyName: string): string {
  const payout = submission.payout;
  if (reached === PAID && payout?.paidOn) return `The payout was paid on ${formatBusinessDate(payout.paidOn)}. The amount is on the Payouts page.`;
  if (reached === PAID) return "The payout was paid. The amount is on the Payouts page.";
  // Dropped, but the client still pays for the placement, so the vendor's share is still to come (T-2561).
  if (ended && !payout && submission.payoutAwaitsInvoice) return `This submission has ended. ${AWAITS_INVOICE}`;
  if (ended) return "This submission has ended. Nothing more is needed from you for it.";
  // No day here: the due day of a payout that waits for the client follows the client's payment, not `dueOn`.
  if (reached === PAYOUT_ELIGIBLE) return `The payout is due: it is under Due on the Payouts page. ${agencyName} pays it after its checks.`;
  if (reached === JOINED) {
    if (!payout && submission.payoutAwaitsInvoice) return `The candidate has joined. ${AWAITS_INVOICE}`;
    if (!payout) return "The candidate has joined. The payout steps show here once a payout is raised; only your agency's main login sees payouts.";
    if (payout.status === "CANCELLED") return "The candidate has joined. The payout for this placement was cancelled.";
    if (payout.onHold) return "The candidate has joined. The payout is on hold, so it is not payable yet.";
    return `The candidate has joined. The payout is under Expected on the Payouts page: ${EXPECTED_UNTIL[payout.waitsFor ?? "CLIENT"]}`;
  }
  if (reached === SELECTED) return `The candidate is selected. ${agencyName} handles the offer and the joining date.`;
  if (submission.stage === "INTERVIEW_COMPLETED") return `The interview is done. ${agencyName} records the decision.`;
  if (reached === INTERVIEW) return `The interview is scheduled. ${agencyName} records the result after it.`;
  if (reached === 1) return `${agencyName} is screening the candidate and decides whether to shortlist them.`;
  return `${agencyName} is reviewing the profile before screening.`;
}

/**
 * What a vendor does about a candidate that is saved but not put forward (T-2396): the gate's gaps
 * (`missingVendorGateFields`, the list the API refuses on) and who can close each. The vendor can add the resume in My
 * submissions; no portal route changes a saved candidate's other details, so those are for the agency (T-2396a).
 */
function notPutForwardText(submission: TimelineSubmission, agencyName: string): string {
  const saved = "This candidate is saved, but not put forward for a job yet.";
  const missing = missingVendorGateFields(submission);
  const details = missing.filter((field) => field !== "resume").map((field) => VENDOR_SUBMISSION_GATE_LABEL[field]);
  const noResume = missing.length > details.length;
  if (details.length === 0) {
    return noResume ? `${saved} Add the resume in My submissions, then use Put forward.` : `${saved} Use Put forward in My submissions to send them for one of your jobs.`;
  }
  return [
    saved,
    `It cannot be put forward until these details are filled in: ${details.join(", ")}.`,
    `You cannot change a saved candidate's details here, so ask ${agencyName} to complete them.`,
    noResume ? "Add the resume in My submissions." : null,
    "Then use Put forward in My submissions.",
  ]
    .filter(Boolean)
    .join(" ");
}
