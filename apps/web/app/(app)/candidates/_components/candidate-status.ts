import {
  CLIENT_SUBMISSION_FIELD_LABEL,
  CONTACT_CHANNEL_LABEL,
  CONTACT_OUTCOME_LABEL,
  CONTACT_WIZARD_OUTCOMES,
  PIPELINE_GATE_OUTCOME,
  clientFormDetailList,
  missingSubmissionFields,
  type ClientFormDetail,
  type ClientSubmissionField,
  type ContactChannel,
  type InterviewMode,
} from "@fa/shared";
import type { PickerOption } from "@/components/patterns/option-picker";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import { clientAnswersBody, clientFieldErrors, clientFieldsOf, interviewBookingBody, interviewProblem } from "../pipeline/_components/interested-flow";
import type { CreateSubmissionBody, Submission } from "../pipeline/_components/queries";
import type { CreateCandidateContactBody } from "./queries";

/**
 * The candidate's status on the wizard's "Source and resume" step (T-2442, D-22442, CH-31). `unset` keeps the wizard as
 * it was: only the candidate is added. Any other status is a contact outcome (`CONTACT_WIZARD_OUTCOMES`, T-2458,
 * D-22458) logged as the candidate's first contact, the same row the contact log and the pipeline gate read
 * (`PIPELINE_GATE_OUTCOME`); Interested also puts them forward for the requirement picked there, through `POST /submissions`.
 */
export const CANDIDATE_STATUSES = ["unset", ...CONTACT_WIZARD_OUTCOMES] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

export const CANDIDATE_STATUS_LABEL: Record<CandidateStatus, string> = {
  unset: "Not asked yet",
  ...CONTACT_OUTCOME_LABEL,
};

/** True for a status logged as a contact that is not Interested: it needs a reason (`contactNeedsReason`) and no requirement. */
export function statusNeedsReason(status: CandidateStatus): status is Exclude<CandidateStatus, "unset" | typeof PIPELINE_GATE_OUTCOME> {
  return status !== "unset" && status !== PIPELINE_GATE_OUTCOME;
}

/** What the status part of the step holds. */
export type StatusChoice = {
  status: CandidateStatus;
  channel: ContactChannel;
  /** Required by the API for every outcome but Interested (`contactNeedsReason`); not sent for Interested. */
  reason: string;
  /** The requirement picked with `RequirementPicker`; its `requiredFields` are the client's. */
  requirement: PickerOption | null;
  answers: Record<string, string>;
  /** Answers to the picked requirement's client's own submission fields, by field id (T-2457). */
  clientAnswers: Record<string, string>;
  interviewDay: string;
  interviewTime: string;
  interviewMode: InterviewMode | "";
  /** Who interviews and, in person, where (T-2458); optional, sent only with a date. */
  interviewer: string;
  interviewLocation: string;
};

export const EMPTY_STATUS_CHOICE: StatusChoice = {
  status: "unset",
  channel: "CALL",
  reason: "",
  requirement: null,
  answers: {},
  clientAnswers: {},
  interviewDay: "",
  interviewTime: "",
  interviewMode: "",
  interviewer: "",
  interviewLocation: "",
};

/**
 * The client's required fields the wizard has not filled (in allow-list order), read from the typed text and the chosen
 * resume, the same check `POST /submissions` runs on the saved candidate. A figure the step checks refuse counts as empty.
 */
export function wizardMissingFields(text: (name: string) => string, resumeName: string | null, required: readonly string[]): ClientSubmissionField[] {
  const notice = wholeOrNull(text("noticePeriodDays"));
  return missingSubmissionFields(
    {
      currentCtcPaise: rupeeInputToPaise(text("currentCtc")) ?? null,
      expectedCtcPaise: rupeeInputToPaise(text("expectedCtc")) ?? null,
      noticePeriodDays: notice !== null && Number.isInteger(notice) ? notice : null,
      currentLocation: text("currentLocation") || null,
      dateOfBirth: text("dateOfBirth") || null,
      skills: text("skills") || null,
      resumeKey: resumeName,
    },
    required,
  );
}

/** "The client needs the current CTC and resume. Fill them on Profile or Candidate, or choose the resume above." */
export function missingFieldsSentence(missing: readonly ClientSubmissionField[]): string | null {
  if (missing.length === 0) return null;
  const labels = missing.map((f) => CLIENT_SUBMISSION_FIELD_LABEL[f]);
  const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return `The client needs the candidate's ${list} before they are put forward. Fill ${missing.length === 1 ? "it" : "them"} in the earlier steps or choose the resume above.`;
}

/**
 * What is wrong with the status part, by input id: nothing for `unset`; a reason for Not interested; for Interested a
 * requirement, the client's required fields (`missing`, from `wizardMissingFields`), a whole interview and, with an interview
 * day, the client form's own details (`details`, from `bookingDetails`, T-2540). The API checks all of it again.
 */
export function statusProblems(choice: StatusChoice, missing: readonly ClientSubmissionField[], details: readonly ClientFormDetail[] = []): Record<string, string> {
  const problems: Record<string, string> = {};
  if (statusNeedsReason(choice.status) && choice.reason.trim() === "") problems.statusReason = `Give a reason for ${CANDIDATE_STATUS_LABEL[choice.status]}.`;
  if (choice.status !== "INTERESTED") return problems;
  if (!choice.requirement) {
    problems.requirement = "Choose a requirement.";
    return problems;
  }
  const fields = missingFieldsSentence(missing);
  const form = details.length > 0 ? `The client form needs the candidate's ${clientFormDetailList(details)} before an interview is booked. Fill ${details.length === 1 ? "it" : "them"} in the earlier steps.` : null;
  if (fields || form) problems.requiredFields = [fields, form].filter(Boolean).join(" ");
  // The client's own fields (T-2457): a required one unanswered or an answer of the wrong kind, under `clientFields.<id>`.
  for (const [id, problem] of Object.entries(clientFieldErrors(clientFieldsOf(choice.requirement), choice.clientAnswers, choice.interviewDay !== ""))) {
    problems[`${CLIENT_FIELD_PROBLEM}${id}`] = problem;
  }
  const interview = interviewProblem(choice.interviewDay, choice.interviewTime, choice.interviewMode, {
    interviewer: choice.interviewer,
    location: choice.interviewMode === "IN_PERSON" ? choice.interviewLocation : "",
  });
  if (interview) problems.interview = interview;
  return problems;
}

/** The prefix of a client field's key in `statusProblems` (`clientFields.<field id>`). */
export const CLIENT_FIELD_PROBLEM = "clientFields.";

/** The contact the status is logged as, or `null` for `unset`. */
export function statusContactBody(choice: StatusChoice): CreateCandidateContactBody | null {
  if (choice.status === "unset") return null;
  // The reason input shows only for the other outcomes; text left in it from before a switch to Interested is not sent.
  if (choice.status === PIPELINE_GATE_OUTCOME) return { channel: choice.channel, outcome: PIPELINE_GATE_OUTCOME, note: null };
  return { channel: choice.channel, outcome: choice.status, note: choice.reason.trim() || null };
}

/** The `POST /submissions` body for an Interested candidate with a requirement, or `null`. Answers keep only the filled ones. */
export function statusSubmissionBody(candidateId: string, choice: StatusChoice): CreateSubmissionBody | null {
  if (choice.status !== "INTERESTED" || !choice.requirement) return null;
  return {
    candidateId,
    requirementId: choice.requirement.id,
    answers: Object.entries(choice.answers)
      .filter(([, answer]) => answer.trim())
      .map(([questionId, answer]) => ({ questionId, answer })),
    clientFieldAnswers: clientAnswersBody(clientFieldsOf(choice.requirement), choice.clientAnswers),
    ...interviewBookingBody({
      day: choice.interviewDay,
      time: choice.interviewTime,
      mode: choice.interviewMode,
      interviewer: choice.interviewer,
      location: choice.interviewLocation,
    }),
  };
}

/** The review's status rows on the "Source and resume" card: the status, and for Interested the requirement and interview. */
export function statusReviewRows(choice: StatusChoice): { label: string; value: string | null }[] {
  if (choice.status === "unset") return [{ label: "Status", value: null }];
  const rows = [{ label: "Status", value: `${CANDIDATE_STATUS_LABEL[choice.status]} (${CONTACT_CHANNEL_LABEL[choice.channel]})` }];
  if (statusNeedsReason(choice.status)) return [...rows, { label: "Reason", value: choice.reason.trim() || null }];
  const place = choice.interviewMode === "IN_PERSON" ? choice.interviewLocation.trim() : "";
  const when = choice.interviewDay
    ? [`${formatBusinessDate(choice.interviewDay)}, ${choice.interviewTime || "time not set"}`, choice.interviewer.trim() && `with ${choice.interviewer.trim()}`, place && `at ${place}`].filter(Boolean).join(" ")
    : null;
  return [
    ...rows,
    { label: "Requirement", value: choice.requirement ? [choice.requirement.title, choice.requirement.detail].filter(Boolean).join(" · ") : null },
    { label: "Interview", value: when },
  ];
}

/** The review's "what happens next" line for the status. */
export function statusNextText(choice: StatusChoice): string {
  if (choice.status === "INTERESTED" && choice.requirement) return `The candidate is added as Interested and put forward for ${choice.requirement.title}. They open in the list.`;
  if (choice.status === "NOT_INTERESTED") return "The candidate is added as Not interested and opens in the list. They wait out the contact cool-down before a new contact.";
  if (statusNeedsReason(choice.status)) return `The candidate is added with the outcome ${CANDIDATE_STATUS_LABEL[choice.status]} and opens in the list. Log the next call from there.`;
  return "The candidate is added and opens in the list. From there, add them to a requirement to start their pipeline.";
}

/** The success toast once everything is saved. */
export function statusDoneMessage(name: string, choice: StatusChoice, submission: Submission | null): string {
  if (submission) return choice.interviewDay ? `${name} added for ${submission.requirement.title}, interview scheduled.` : `${name} added to the pipeline for ${submission.requirement.title}.`;
  if (statusNeedsReason(choice.status)) return `${name} added as ${CANDIDATE_STATUS_LABEL[choice.status]}.`;
  return `${name} added.`;
}

/** The inline sentence when the candidate is saved but the status step was refused. */
export function statusFailedMessage(name: string, choice: StatusChoice, message: string): string {
  const what = choice.status === "INTERESTED" ? "not put forward" : "saved without the status";
  return `${name} is added, but ${what}: ${message} Fix it and press Try again, or open the candidate.`;
}

/** How far the status steps got for a saved candidate: the outcome already logged as a contact, if any. */
export type StatusProgress = { logged: CreateCandidateContactBody["outcome"] | null };

export type StatusResult =
  | { ok: true; submission: Submission | null }
  | { ok: false; message: string; progress: StatusProgress };

/**
 * After the candidate is saved: logs the status contact (skipped when `progress.logged` is that outcome, so Try again does not log
 * the same outcome twice), then for Interested creates the submission. A failure never undoes the candidate; it returns the API's
 * sentence and how far it got, for the wizard to show inline and retry from there.
 */
export async function saveStatus(
  deps: {
    logContact: (body: CreateCandidateContactBody & { id: string }) => Promise<unknown>;
    createSubmission: (body: CreateSubmissionBody) => Promise<Submission>;
  },
  candidateId: string,
  choice: StatusChoice,
  progress: StatusProgress = { logged: null },
): Promise<StatusResult> {
  const contact = statusContactBody(choice);
  let logged = progress.logged;
  if (contact && logged !== contact.outcome) {
    try {
      await deps.logContact({ id: candidateId, ...contact });
      logged = contact.outcome;
    } catch (e) {
      return { ok: false, message: errorMessage(e), progress: { logged } };
    }
  }
  const body = statusSubmissionBody(candidateId, choice);
  if (!body) return { ok: true, submission: null };
  // A required client field left blank or a wrong answer (T-2457) is refused before the request; the API checks it again.
  const clientProblem = Object.values(clientFieldErrors(clientFieldsOf(choice.requirement), choice.clientAnswers, choice.interviewDay !== ""))[0];
  if (clientProblem) return { ok: false, message: clientProblem, progress: { logged } };
  try {
    return { ok: true, submission: await deps.createSubmission(body) };
  } catch (e) {
    return { ok: false, message: errorMessage(e), progress: { logged } };
  }
}
