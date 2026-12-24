import { clientFieldAnswer, clientFieldAnswerProblems, clientFieldInvalidSentence, clientFormGaps, type ClientCustomFieldRule } from "@fa/shared";

/**
 * One sentence per client field that blocks the put-forward (T-2457, D-22457): a required field with no answer, or an
 * answer that does not fit its type (the shared check the API runs). Staff put-forward and the vendor portal (T-2457a) share it.
 * With an interview booked in the same request (`booking`), a form of optional questions needs one answer too (T-2519): the first question says so.
 * Empty when nothing blocks.
 */
export function clientFieldErrors(fields: readonly ClientCustomFieldRule[], answers: Readonly<Record<string, string>>, booking = false): Record<string, string> {
  const { missing, invalid } = clientFieldAnswerProblems(fields, answers);
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (missing.includes(field.id)) errors[field.id] = `Answer "${field.label}".`;
    else if (invalid.includes(field.id)) errors[field.id] = clientFieldInvalidSentence(fields, [field.id]) ?? "";
  }
  const first = fields[0];
  if (booking && first && Object.keys(errors).length === 0) {
    const stored = fields.map((f) => ({ fieldId: f.id, value: clientFieldAnswer(answers, f.id) ?? "" }));
    if (clientFormGaps(fields, stored).length > 0) errors[first.id] = "Answer at least one question to book the interview.";
  }
  return errors;
}

/**
 * The `clientFieldAnswers` of `POST /submissions` and of the vendor portal's put-forward: the trimmed answers to this client's fields only (a field of a requirement
 * picked earlier is dropped), or `undefined` when nothing is answered.
 */
export function clientAnswersBody(fields: readonly ClientCustomFieldRule[], answers: Readonly<Record<string, string>>): Record<string, string> | undefined {
  const body: Record<string, string> = {};
  for (const field of fields) {
    const value = clientFieldAnswer(answers, field.id);
    if (value !== null) body[field.id] = value;
  }
  return Object.keys(body).length > 0 ? body : undefined;
}
