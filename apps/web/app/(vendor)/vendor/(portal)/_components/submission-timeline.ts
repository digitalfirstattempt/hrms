import { VENDOR_CANDIDATE_STATUS_LABEL, type Stage, type VendorCandidateStatus } from "@fa/shared";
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

export type TimelineSubmission = Pick<VendorSubmission, "stage" | "status" | "statusLabel" | "submittedAt" | "payout">;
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
 * - "Payout eligible" needs a payout that is due today or earlier and not on hold, "Paid" a paid one. With no payout in
 *   the data (none raised, or a recruiter seat, which cannot read payouts) both stay upcoming.
 * `today` is the India day (`todayInIndia()`); `history` is empty until it has loaded.
 */
export function submissionTimeline(submission: TimelineSubmission, history: readonly TimelineHistoryStep[], today: string): SubmissionTimeline {
  const ended = submission.stage === "DROPPED";
  let reached = 0;
  if (submission.stage === "DROPPED") reached = Math.max(0, ...history.map((entry) => STATUS_STEP[entry.status] ?? 0));
  else if (submission.stage !== null) reached = STAGE_STEP[submission.stage];

  const payout = submission.payout;
  if (reached === JOINED && payout) {
    if (payout.status === "PAID") reached = PAID;
    else if (!ended && payout.status === "DUE" && !payout.onHold && payout.dueOn <= today) reached = PAYOUT_ELIGIBLE;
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

  return { status, steps, nextSteps: nextStepsText(submission, reached, ended) };
}

function nextStepsText(submission: TimelineSubmission, reached: number, ended: boolean): string {
  const payout = submission.payout;
  if (reached === PAID && payout?.paidOn) return `The payout was paid on ${formatBusinessDate(payout.paidOn)}. The amount is on the Payouts page.`;
  if (reached === PAID) return "The payout was paid. The amount is on the Payouts page.";
  if (ended) return "This submission has ended. Nothing more is needed from you for it.";
  if (reached === PAYOUT_ELIGIBLE && payout) return `The payout has been due since ${formatBusinessDate(payout.dueOn)}. First Attempt pays it after its checks.`;
  if (reached === JOINED) {
    if (!payout) return "The candidate has joined. The payout steps show here once a payout is raised; only your agency's main login sees payouts.";
    if (payout.status === "CANCELLED") return "The candidate has joined. The payout for this placement was cancelled.";
    if (payout.onHold) return "The candidate has joined. The payout is on hold, so it is not payable yet.";
    return `The candidate has joined. The payout becomes due on ${formatBusinessDate(payout.dueOn)}.`;
  }
  if (reached === SELECTED) return "The candidate is selected. First Attempt handles the offer and the joining date.";
  if (submission.stage === "INTERVIEW_COMPLETED") return "The interview is done. First Attempt records the decision.";
  if (reached === INTERVIEW) return "The interview is scheduled. First Attempt records the result after it.";
  if (reached === 1) return "First Attempt is screening the candidate and decides whether to shortlist them.";
  if (submission.stage === null) return "The candidate is saved but not put forward for a job yet. Use Put forward in My submissions.";
  return "First Attempt is reviewing the profile before screening.";
}
