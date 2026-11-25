import { CLIENT_SUBMISSION_FIELD_LABEL, missingSubmissionFields, type ClientSubmissionField, type SubmissionFieldCandidate } from "@fa/shared";
import type { components } from "@/lib/api/schema";
import { rupeeInputToPaise } from "@/lib/money";
import { resumeProblem } from "@/lib/resume-file";

/**
 * Add to requirement, step by step (T-2356, D-22356): the candidate (fixed when opened from an Interested contact), the
 * client, then one of its requirements; then the client's missing candidate fields and the optional interview.
 */
export const FLOW_STEPS = ["candidate", "client", "requirement", "details"] as const;
export type FlowStep = (typeof FLOW_STEPS)[number];

/** The first step not done yet: a candidate whose latest contact is Interested, a client, a requirement; then the details. */
export function flowStep(state: { candidateId: string | null; interested: boolean; clientId: string | null; requirementId: string | null }): FlowStep {
  if (!state.candidateId || !state.interested) return "candidate";
  if (!state.clientId) return "client";
  if (!state.requirementId) return "requirement";
  return "details";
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
