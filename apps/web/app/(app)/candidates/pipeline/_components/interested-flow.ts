import {
  CLIENT_SUBMISSION_FIELD_LABEL,
  PIPELINE_GATE_OUTCOME,
  RECRUITING_ROLES,
  missingSubmissionFields,
  type ClientSubmissionField,
  type ContactOutcome,
  type InterviewMode,
  type Role,
  type SubmissionFieldCandidate,
} from "@fa/shared";
import type { components } from "@/lib/api/schema";
import { interviewTimeValue } from "@/lib/datetime";

type CreateSubmissionDto = components["schemas"]["CreateSubmissionDto"];
import { rupeeInputToPaise } from "@/lib/money";
import { resumeProblem } from "@/lib/resume-file";

/**
 * Add to requirement, step by step (T-2356, D-22356): the candidate (fixed when opened from an Interested contact), the
 * client, then one of its requirements; then the client's missing candidate fields and the optional interview.
 */
export const FLOW_STEPS = ["candidate", "client", "requirement", "details"] as const;
export type FlowStep = (typeof FLOW_STEPS)[number];

/**
 * The first step not done yet: a candidate whose latest contact is Interested, a client, a requirement; then the details.
 * `clientStep: false` leaves the client step out (T-2395): someone who may not read clients (a Recruiter, `clients.view`)
 * picks straight from the requirements the API lists for them, each of which names its client.
 */
export function flowStep(state: { candidateId: string | null; interested: boolean; clientId: string | null; requirementId: string | null; clientStep?: boolean }): FlowStep {
  if (!state.candidateId || !state.interested) return "candidate";
  if (state.clientStep !== false && !state.clientId) return "client";
  if (!state.requirementId) return "requirement";
  return "details";
}

/**
 * Whether the person may put this candidate forward at all (T-2356a): a recruiting role (the API's `POST /submissions`
 * roles) and a candidate that is not archived. Only then is the candidate's pipeline gate asked for.
 */
export function mayAddToRequirement(role: Role, archived: boolean): boolean {
  return !archived && RECRUITING_ROLES.some((r) => r === role);
}

/**
 * Whether the candidate detail offers Add to requirement (T-2356a): the person may add submissions and the candidate's
 * newest contact is Interested (the same gate as the board's Add to pipeline). `undefined` while the gate is loading.
 */
export function addToRequirementShown(state: { role: Role; archived: boolean; lastContactOutcome: ContactOutcome | null | undefined }): boolean {
  return mayAddToRequirement(state.role, state.archived) && state.lastContactOutcome === PIPELINE_GATE_OUTCOME;
}

/** Whether `step` shows while the flow is at `current`: every step up to the current one stays on screen. */
export function stepShown(current: FlowStep, step: FlowStep): boolean {
  return FLOW_STEPS.indexOf(step) <= FLOW_STEPS.indexOf(current);
}

type CandidateFields = Pick<
  components["schemas"]["CandidateResponse"],
  "currentCtcPaise" | "expectedCtcPaise" | "noticePeriodDays" | "currentLocation" | "dateOfBirth" | "skills" | "resume"
>;

/** The candidate response in the shape the shared required-field check reads; the response has the resume, not its key. */
export function toSubmissionFieldCandidate(candidate: CandidateFields): SubmissionFieldCandidate {
  return {
    currentCtcPaise: candidate.currentCtcPaise,
    expectedCtcPaise: candidate.expectedCtcPaise,
    noticePeriodDays: candidate.noticePeriodDays,
    currentLocation: candidate.currentLocation,
    dateOfBirth: candidate.dateOfBirth,
    skills: candidate.skills,
    resumeKey: candidate.resume ? candidate.resume.fileName : null,
  };
}

/** The client's required fields the candidate has not filled, in allow-list order; `null` while the candidate is loading. */
export function missingFieldsOf(candidate: CandidateFields | undefined, required: readonly string[]): ClientSubmissionField[] | null {
  if (!candidate) return null;
  return missingSubmissionFields(toSubmissionFieldCandidate(candidate), required);
}

/**
 * The optional round 1 (T-2157): a time or mode without a date is the only wrong shape; `undefined` when it is fine.
 * Add to pipeline and the add-candidate wizard (T-2442) share it.
 */
export function interviewProblem(day: string, time: string, mode: string, details: { interviewer?: string; location?: string } = {}): string | undefined {
  if (day) return undefined;
  if (details.interviewer?.trim() || details.location?.trim()) return "Give the interview date, or clear the other interview details.";
  return time || mode ? "Give the interview date, or clear the time and mode." : undefined;
}

/** The optional round 1 as the add form holds it (T-2157, T-2458): the interviewer and the place are optional too. */
export type InterviewBooking = { day: string; time: string; mode: InterviewMode | ""; interviewer: string; location: string };

/**
 * The interview part of a `POST /submissions` body (T-2458): nothing without a date; otherwise the time in India, the mode,
 * the interviewer's name and, for an in-person round only (the place input shows only then), the place. Blank is `null`.
 */
export function interviewBookingBody(
  booking: InterviewBooking,
): Pick<CreateSubmissionDto, "interviewAt" | "interviewMode" | "interviewerName" | "interviewLocation"> {
  if (booking.day === "") return {};
  return {
    interviewAt: interviewTimeValue(booking.day, booking.time),
    interviewMode: booking.mode || null,
    interviewerName: booking.interviewer.trim() || null,
    interviewLocation: booking.mode === "IN_PERSON" ? booking.location.trim() || null : null,
  };
}

/** What was typed for each missing field (text inputs), and the chosen resume file. */
export type FieldInputs = Partial<Record<Exclude<ClientSubmissionField, "resume">, string>> & { resume?: File | null };

/** The most notice the API takes, in days (`MAX_NOTICE_PERIOD_DAYS` in the candidate DTO). */
const MAX_NOTICE_DAYS = 365;

type CandidatePatch = Pick<
  components["schemas"]["UpdateCandidateDto"],
  "currentCtcPaise" | "expectedCtcPaise" | "noticePeriodDays" | "currentLocation" | "dateOfBirth" | "skills"
>;

/**
 * The candidate PATCH body from the inputs of the missing fields, with one sentence per field that is empty or invalid.
 * Every missing field is required: the client will not take the candidate without it. Rupees become paise; the resume is
 * uploaded on its own, so it is only checked here. `body` is null when nothing but the resume is missing.
 */
export function fieldInputsBody(
  missing: readonly ClientSubmissionField[],
  inputs: FieldInputs,
): { body: CandidatePatch | null; errors: Partial<Record<ClientSubmissionField, string>> } {
  const body: CandidatePatch = {};
  const errors: Partial<Record<ClientSubmissionField, string>> = {};
  const enter = (field: ClientSubmissionField) => `Enter the ${CLIENT_SUBMISSION_FIELD_LABEL[field]}.`;
  for (const field of missing) {
    if (field === "resume") {
      const file = inputs.resume ?? null;
      const problem = file ? resumeProblem(file) : "Choose the resume file.";
      if (problem) errors.resume = problem;
      continue;
    }
    const text = (inputs[field] ?? "").trim();
    if (text === "") {
      errors[field] = enter(field);
      continue;
    }
    switch (field) {
      case "currentCtc":
      case "expectedCtc": {
        const paise = rupeeInputToPaise(text);
        if (paise === undefined || paise === null) errors[field] = "Enter the amount in rupees, like 450000 or 450000.50.";
        else body[field === "currentCtc" ? "currentCtcPaise" : "expectedCtcPaise"] = paise;
        break;
      }
      case "noticePeriod": {
        const days = Number(text);
        if (!Number.isInteger(days) || days < 0 || days > MAX_NOTICE_DAYS) errors.noticePeriod = `Enter the notice period in whole days, 0 to ${MAX_NOTICE_DAYS}.`;
        else body.noticePeriodDays = days;
        break;
      }
      case "currentLocation":
        body.currentLocation = text;
        break;
      case "dateOfBirth":
        body.dateOfBirth = text;
        break;
      case "skills":
        body.skills = text;
        break;
    }
  }
  return { body: Object.keys(body).length > 0 ? body : null, errors };
}
