import {
  CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
  CLIENT_SUBMISSION_FIELD_LABEL,
  clientFieldAnswerProblems,
  clientFormDetailList,
  clientFormGaps,
  missingClientFormDetails,
  type ClientCustomFieldRule,
  type ClientFormDetail,
  PIPELINE_GATE_OUTCOME,
  RECRUITING_ROLES,
  missingSubmissionFields,
  type ClientSubmissionField,
  type ContactOutcome,
  type InterviewMode,
  type Role,
  type SubmissionFieldCandidate,
} from "@fa/shared";
import type { PickerOption } from "@/components/patterns/option-picker";
import { ApiError } from "@/lib/api/errors";
export { clientAnswersBody, clientFieldErrors } from "@/lib/client-field-answers";
import type { components } from "@/lib/api/schema";
import { formatBusinessDate } from "@/lib/datetime";
import { interviewTimeValue } from "@/lib/datetime";

type CreateSubmissionDto = components["schemas"]["CreateSubmissionDto"];
import { formatExperience } from "@/lib/experience";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { resumeProblem } from "@/lib/resume-file";

/**
 * Add to requirement, step by step (T-2356, D-22356): the candidate (fixed when opened from an Interested contact), the
 * client, then one of its requirements; then the client's missing candidate fields and the optional interview.
 */
export const FLOW_STEPS = ["candidate", "client", "requirement", "details"] as const;
export type FlowStep = (typeof FLOW_STEPS)[number];

/**
 * The first step not done yet: a candidate whose latest contact is Interested, a client, a requirement; then the details.
 * Every role gets the client step (T-2459, D-22459): someone who may not read clients picks from the clients of their open
 * requirements (`clientSource`).
 */
export function flowStep(state: { candidateId: string | null; interested: boolean; clientId: string | null; requirementId: string | null }): FlowStep {
  if (!state.candidateId || !state.interested) return "candidate";
  if (!state.clientId) return "client";
  if (!state.requirementId) return "requirement";
  return "details";
}

/**
 * Where the client step lists clients from (T-2459, D-22459): `GET /clients` for someone with `clients.view`, else
 * `GET /requirements/client-options` (the clients of their open requirements, id and name only).
 */
export function clientSource(canViewClients: boolean): "clients" | "requirements" {
  return canViewClients ? "clients" : "requirements";
}

/** Whether the client step offers Add client (T-2459): only with `clients.create`; the API answers 403 to the rest. */
export function showAddClient(canCreateClients: boolean): boolean {
  return canCreateClients;
}

/**
 * Whether the requirement step offers Add requirement (T-2459): with `requirements.create` and once a client is chosen
 * (the new requirement is that client's). A client still waiting for approval gets the approval sentence instead.
 */
export function showAddRequirement(canCreateRequirements: boolean, clientChosen: boolean): boolean {
  return canCreateRequirements && clientChosen;
}

/**
 * Whether the person may put this candidate forward at all (T-2356a): a recruiting role (the API's `POST /submissions`
 * roles) and a candidate that is not archived. Only then is the candidate's pipeline gate asked for.
 */
export function mayAddToRequirement(role: Role, archived: boolean): boolean {
  return !archived && RECRUITING_ROLES.some((r) => r === role);
}

/** The part of the duplicate check that says whether the candidate can be put forward; `undefined` while it loads. */
export type PipelineGate = { lastContactOutcome: ContactOutcome | null; needsInterested: boolean } | undefined;

/**
 * Whether the pipeline gate is open: the newest contact is Interested, or the candidate came from a vendor, who spoke to
 * them (`needsInterested` is false, T-2538, D-22533).
 */
export function gateOpen(gate: PipelineGate): boolean {
  return gate !== undefined && (!gate.needsInterested || gate.lastContactOutcome === PIPELINE_GATE_OUTCOME);
}

/**
 * Whether the candidate detail offers Add to requirement (T-2356a): the person may add submissions and the pipeline gate
 * is open (the same gate as the board's Add to pipeline).
 */
export function addToRequirementShown(state: { role: Role; archived: boolean; gate: PipelineGate }): boolean {
  return mayAddToRequirement(state.role, state.archived) && gateOpen(state.gate);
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

type SummaryCandidate = Pick<
  components["schemas"]["CandidateResponse"],
  "name" | "phone" | "email" | "education" | "dateOfBirth" | "currentLocation" | "experienceMonths" | "currentCompany" | "sector" | "currentCtcPaise" | "expectedCtcPaise" | "noticePeriodDays" | "owner" | "vendor" | "vendorSeat"
>;

/**
 * The client form's basics already known about the candidate (T-2467, D-22467; work and pay since T-2510): shown read-only above the inputs for what is
 * still missing, so the recruiter fills only those. `null` is a value the candidate does not have yet ("Not given").
 * Reference is the owning recruiter, or the vendor (and its seat) for a vendor's candidate.
 */
export function clientFormSummary(candidate: SummaryCandidate, requirementTitle: string): { label: string; value: string | null }[] {
  const yearly = (paise: number | null) => (paise === null ? null : `${formatPaise(paise)} a year`);
  const notice = candidate.noticePeriodDays;
  const vendor = candidate.vendor ? `${candidate.vendor.name}${candidate.vendorSeat ? ` (${candidate.vendorSeat.name})` : ""}` : null;
  return [
    { label: "Name", value: candidate.name },
    { label: "Phone", value: candidate.phone },
    { label: "Email", value: candidate.email },
    { label: "Qualification", value: candidate.education },
    { label: "Date of birth", value: candidate.dateOfBirth ? formatBusinessDate(candidate.dateOfBirth) : null },
    { label: "Location", value: candidate.currentLocation },
    { label: "Experience", value: formatExperience(candidate.experienceMonths) },
    { label: "Current company", value: candidate.currentCompany },
    { label: "Industry", value: candidate.sector },
    { label: "Current CTC", value: yearly(candidate.currentCtcPaise) },
    { label: "Expected CTC", value: yearly(candidate.expectedCtcPaise) },
    { label: "Notice period", value: notice === null ? null : notice === 0 ? "Immediate" : `${notice} ${notice === 1 ? "day" : "days"}` },
    { label: "Reference", value: vendor ? `Vendor: ${vendor}` : `Recruiter: ${candidate.owner.name}` },
    { label: "Requirement", value: requirementTitle },
  ];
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

/** The picked requirement's client's own submission fields (T-2457), in form order; none before a pick. */
export function clientFieldsOf(requirement: PickerOption | null | undefined): ClientCustomFieldRule[] {
  return requirement?.clientFields ?? [];
}

/**
 * The picked requirement with a client field added inline (T-2460) put into its `clientFields`: a new id goes last (the
 * API adds it at the end of the form), a known id is replaced in place. Only the rule's own keys are kept. Null stays null.
 */
export function withClientField(requirement: PickerOption | null, field: ClientCustomFieldRule): PickerOption | null {
  if (!requirement) return null;
  const rule: ClientCustomFieldRule = { id: field.id, label: field.label, type: field.type, options: field.options, required: field.required };
  const fields = requirement.clientFields ?? [];
  const known = fields.some((f) => f.id === rule.id);
  return { ...requirement, clientFields: known ? fields.map((f) => (f.id === rule.id ? rule : f)) : [...fields, rule] };
}

/** Whether every required client field has an answer, so the put-forward may be sent. */
export function clientFieldsAnswered(fields: readonly ClientCustomFieldRule[], answers: Readonly<Record<string, string>>): boolean {
  return clientFieldAnswerProblems(fields, answers).missing.length === 0;
}

/** The stored answers as label and text rows for the submission sheet (T-2457): a date as "9 Oct 2026", the rest as given. */
export function clientAnswerRows(answers: readonly components["schemas"]["SubmissionClientFieldAnswer"][]): { label: string; value: string }[] {
  return answers.map((a) => ({ label: a.label, value: a.type === "DATE" ? formatBusinessDate(a.value) : a.value }));
}

/**
 * The client fields that keep an interview from being booked (T-2465, T-2519), in form order: the required ones with no
 * stored answer, or all of them while nobody filled the form (`clientFormGaps`, the API's own rule).
 */
export function missingClientFields(
  fields: readonly ClientCustomFieldRule[],
  answers: readonly components["schemas"]["SubmissionClientFieldAnswer"][],
): ClientCustomFieldRule[] {
  const gaps = clientFormGaps(fields, answers);
  return fields.filter((f) => gaps.includes(f.id));
}

/**
 * Why the client form is not filled, or null when it is: the required questions with no answer by name, or a form of
 * optional ones nobody filled, where one answer is enough; then the details the candidate lacks (T-2540, D-22533).
 */
export function clientFormGapText(
  submission: Pick<components["schemas"]["SubmissionResponse"], "clientFields" | "clientFieldAnswers" | "missingCandidateDetails">,
): string | null {
  const gaps = missingClientFields(submission.clientFields, submission.clientFieldAnswers);
  const details = submission.missingCandidateDetails;
  const sentences: string[] = [];
  if (gaps.length > 0) sentences.push(gaps.some((f) => f.required) ? `The client form is missing ${gaps.map((f) => f.label).join(", ")}.` : "The client form has no answers yet.");
  if (details.length > 0) sentences.push(`The client form needs the candidate's ${clientFormDetailList(details)}.`);
  return sentences.join(" ") || null;
}

/**
 * The details to ask for when an interview is booked with the put-forward (T-2540): what the candidate lacks, less a date of
 * birth the client's own required fields ask for already. None without a booking.
 */
export function bookingDetails(
  candidate: Parameters<typeof missingClientFormDetails>[0] | undefined,
  missing: readonly ClientSubmissionField[] | null,
  booking: boolean,
): ClientFormDetail[] {
  if (!booking || !candidate) return [];
  return missingClientFormDetails(candidate).filter((d) => d !== "dateOfBirth" || !missing?.includes("dateOfBirth"));
}

/**
 * The API refused an interview booking because the client form is not filled (T-2479, T-2519, D-22519):
 * the booking shows the API's sentence and opens the client form.
 */
export function isClientFormRequired(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 409 && error.code === CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW;
}

/** The Fill client form's starting answers: the stored ones by field id (T-2465). */
export function storedAnswerMap(answers: readonly components["schemas"]["SubmissionClientFieldAnswer"][]): Record<string, string> {
  return Object.fromEntries(answers.map((a) => [a.fieldId, a.value]));
}

/** Fill client form is offered while the client asks something or the candidate lacks a detail of the form (T-2540), and the candidate is not dropped (the API refuses a drop, T-2465). */
export function mayFillClientForm(submission: Pick<components["schemas"]["SubmissionResponse"], "stage" | "clientFields" | "missingCandidateDetails">): boolean {
  return (submission.clientFields.length > 0 || submission.missingCandidateDetails.length > 0) && submission.stage !== "DROPPED";
}
